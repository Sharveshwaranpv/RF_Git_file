/**
 * Duplicate Resolution Service
 * IC_Task-21: Duplicate Resolution
 *
 * Allows users to resolve duplicate groups detected by Internal Duplicate Detection Engine.
 * Every duplicate group should already exist in the Review Queue.
 * This task implements the resolution process.
 *
 * Supported Actions:
 *   - MERGE_DUPLICATES: Merge all selected duplicate records into a single Product
 *   - KEEP_SEPARATE: Treat every duplicate record as an independent product
 *   - IGNORE_GROUP: Do not import any products belonging to the duplicate group
 *
 * Usage:
 *   var result = DuplicateResolutionService.resolveDuplicateGroup({
 *     reviewItemId: 'review_1',
 *     action: 'MERGE_DUPLICATES',
 *     primaryProductId: 'row_2',
 *     importBatchId: 'imp_batch_1'
 *   });
 */
var DuplicateResolutionService = (function () {
  'use strict';

  // ── Resolution Action Constants ────────────────────────
  var RESOLUTION_ACTIONS = {
    MERGE_DUPLICATES: 'MERGE_DUPLICATES',
    KEEP_SEPARATE: 'KEEP_SEPARATE',
    IGNORE_GROUP: 'IGNORE_GROUP'
  };

  // ── Resolution Status Constants ────────────────────────
  var RESOLUTION_STATUS = {
    PENDING: 'Pending',
    COMPLETED: 'Completed',
    FAILED: 'Failed'
  };

  /**
   * Safely extract a numeric value, defaulting to 0.
   */
  function num(val) {
    if (val === null || val === undefined) return 0;
    return typeof val === 'number' ? val : 0;
  }

  /**
   * Safely extract a string, defaulting to empty.
   */
  function str(val) {
    if (val === null || val === undefined) return '';
    return String(val);
  }

  // ── Review Queue Integration ───────────────────────────

  /**
   * Get a review item by ID from the ReviewQueueService.
   */
  function _getReviewItem(reviewItemId) {
    if (typeof ReviewQueueService === 'undefined') return null;
    return ReviewQueueService.getReviewItem(reviewItemId);
  }

  /**
   * Update the status of a review item.
   */
  function _updateReviewItemStatus(reviewItemId, status, opts) {
    if (typeof ReviewQueueService === 'undefined') return null;
    return ReviewQueueService.updateReviewStatus(reviewItemId, status, opts);
  }

  // ── Database Commit Engine Integration ──────────────────

  /**
   * Commit a product through the Database Commit Engine.
   * This is the single centralized path for product creation.
   *
   * @param {Object} product — Normalized product from DatasetAnalysisEngine
   * @param {string} batchId — Import Batch ID
   * @returns {Object|null} Commit result or null on failure
   */
  function _commitProduct(product, batchId) {
    if (typeof DatabaseCommitEngine === 'undefined' || !DatabaseCommitEngine.commitReadyProducts) {
      return null;
    }

    // Build a dataset record in the format DatabaseCommitEngine expects
    var datasetRecord = {
      rowNum: product.rowNum || product.rowNumber || 0,
      classification: 'READY_TO_IMPORT',
      product: product
    };

    var result = DatabaseCommitEngine.commitReadyProducts({
      dataset: [datasetRecord],
      batchId: batchId || 'unknown',
      duplicateGroups: [],
      conflictRecords: []
    });

    return {
      committed: result.committed,
      failed: result.failed,
      importedProductIds: result.importedProductIds,
      failures: result.failures
    };
  }

  /**
   * Commit multiple products through the Database Commit Engine.
   *
   * @param {Array} products — Array of normalized products
   * @param {string} batchId — Import Batch ID
   * @returns {Object} Commit result
   */
  function _commitProducts(products, batchId) {
    if (typeof DatabaseCommitEngine === 'undefined' || !DatabaseCommitEngine.commitReadyProducts) {
      return { committed: 0, failed: products.length, importedProductIds: [], failures: [] };
    }

    // Build dataset records in the format DatabaseCommitEngine expects
    var dataset = products.map(function (product, index) {
      return {
        rowNum: product.rowNum || product.rowNumber || index + 1,
        classification: 'READY_TO_IMPORT',
        product: product
      };
    });

    var result = DatabaseCommitEngine.commitReadyProducts({
      dataset: dataset,
      batchId: batchId || 'unknown',
      duplicateGroups: [],
      conflictRecords: []
    });

    return {
      committed: result.committed,
      failed: result.failed,
      importedProductIds: result.importedProductIds,
      failures: result.failures
    };
  }

  // ── Merge Logic ────────────────────────────────────────

  /**
   * Merge multiple product records into a single product.
   * Uses the primary product as the base.
   * Fills missing values from secondary products only when appropriate.
   * Never overwrites an existing populated value unless explicitly selected by the user.
   *
   * @param {Object} primaryProduct — The primary product record
   * @param {Array} secondaryProducts — Array of secondary product records
   * @returns {Object} Merged product payload
   */
  function _mergeProductRecords(primaryProduct, secondaryProducts) {
    // Start with primary product
    var merged = { ...primaryProduct };

    // Fill missing values from secondary products
    for (var i = 0; i < secondaryProducts.length; i++) {
      var secondary = secondaryProducts[i];

      // Only fill fields that are empty/null/undefined in merged
      for (var key in secondary) {
        if (secondary.hasOwnProperty(key)) {
          var mergedValue = merged[key];
          var secondaryValue = secondary[key];

          // Check if merged value is empty/null/undefined
          if (mergedValue === null || mergedValue === undefined || mergedValue === '') {
            // Fill from secondary only if secondary has a value
            if (secondaryValue !== null && secondaryValue !== undefined && secondaryValue !== '') {
              merged[key] = secondaryValue;
            }
          }
        }
      }
    }

    return merged;
  }

  // ── Resolution Actions ─────────────────────────────────

  /**
   * Merge all selected duplicate records into a single Product.
   * The user selects the Primary Product.
   * All remaining duplicate records become Secondary Products.
   * The Primary Product is created or updated using the merged data.
   * Secondary products should not become separate Product records.
   *
   * @param {Object} opts
   * @param {string} opts.reviewItemId     — Review Queue Item ID
   * @param {string} opts.primaryProductId — Row number or ID of the primary product
   * @param {string} opts.importBatchId    — Import Batch ID
   * @param {Array}  [opts.records]        — Array of dataset records in the group
   * @returns {Object} Resolution result
   */
  function mergeDuplicateGroup(opts) {
    var reviewItemId = opts.reviewItemId;
    var primaryProductId = opts.primaryProductId;
    var importBatchId = opts.importBatchId || 'unknown';
    var now = new Date();

    // Get review item
    var reviewItem = _getReviewItem(reviewItemId);
    if (!reviewItem) {
      return _buildResult({
        reviewItemId: reviewItemId,
        action: RESOLUTION_ACTIONS.MERGE_DUPLICATES,
        status: RESOLUTION_STATUS.FAILED,
        error: 'Review item not found'
      });
    }

    // Extract records from reference data
    var referenceData = reviewItem.referenceData || {};
    var rowNumbers = referenceData.rowNumbers || [];
    var records = opts.records || [];

    // If no records provided, create synthetic records from row numbers
    if (records.length === 0 && rowNumbers.length > 0) {
      for (var r = 0; r < rowNumbers.length; r++) {
        records.push({
          rowNum: rowNumbers[r],
          product: {
            productName: referenceData.productName || ''
          }
        });
      }
    }

    // Find primary and secondary products
    var primaryRecord = null;
    var secondaryProducts = [];

    for (var i = 0; i < records.length; i++) {
      var record = records[i];
      var rowNum = record.rowNum || record.rowNumber;

      if (String(rowNum) === String(primaryProductId)) {
        primaryRecord = record;
      } else {
        secondaryProducts.push(record.product || {});
      }
    }

    // If primary not found, use first record
    if (!primaryRecord && records.length > 0) {
      primaryRecord = records[0];
      secondaryProducts = records.slice(1).map(function (r) { return r.product || {}; });
    }

    if (!primaryRecord) {
      return _buildResult({
        reviewItemId: reviewItemId,
        action: RESOLUTION_ACTIONS.MERGE_DUPLICATES,
        status: RESOLUTION_STATUS.FAILED,
        error: 'Primary product not found in group'
      });
    }

    // Merge products
    var primaryProduct = primaryRecord.product || {};
    var mergedProduct = _mergeProductRecords(primaryProduct, secondaryProducts);

    // Add batch ID and row number for tracking
    mergedProduct.importBatchId = importBatchId;
    mergedProduct.rowNum = primaryRecord.rowNum || primaryRecord.rowNumber || 0;

    // Commit through Database Commit Engine (single centralized path)
    var commitResult = _commitProduct(mergedProduct, importBatchId);

    if (commitResult && commitResult.committed > 0) {
      // Update review item status
      _updateReviewItemStatus(reviewItemId, 'Resolved', {
        resolutionNotes: 'Merged into product: ' + (commitResult.importedProductIds[0] || 'unknown')
      });

      return _buildResult({
        reviewItemId: reviewItemId,
        action: RESOLUTION_ACTIONS.MERGE_DUPLICATES,
        status: RESOLUTION_STATUS.COMPLETED,
        productsImported: commitResult.committed,
        productsSkipped: secondaryProducts.length,
        importedProductIds: commitResult.importedProductIds
      });
    }

    return _buildResult({
      reviewItemId: reviewItemId,
      action: RESOLUTION_ACTIONS.MERGE_DUPLICATES,
      status: RESOLUTION_STATUS.FAILED,
      error: commitResult ? 'Product creation failed' : 'Database Commit Engine unavailable'
    });
  }

  /**
   * Treat every duplicate record as an independent product.
   * Each product should be imported normally.
   * The duplicate group is marked as resolved.
   *
   * @param {Object} opts
   * @param {string} opts.reviewItemId  — Review Queue Item ID
   * @param {Array}  opts.records       — Array of dataset records in the group
   * @param {string} opts.importBatchId — Import Batch ID
   * @returns {Object} Resolution result
   */
  function keepDuplicatesSeparate(opts) {
    var reviewItemId = opts.reviewItemId;
    var importBatchId = opts.importBatchId || 'unknown';
    var records = opts.records || [];
    var now = new Date();

    // Get review item
    var reviewItem = _getReviewItem(reviewItemId);
    if (!reviewItem) {
      return _buildResult({
        reviewItemId: reviewItemId,
        action: RESOLUTION_ACTIONS.KEEP_SEPARATE,
        status: RESOLUTION_STATUS.FAILED,
        error: 'Review item not found'
      });
    }

    // Extract records from reference data if not provided
    if (records.length === 0) {
      var referenceData = reviewItem.referenceData || {};
      var rowNumbers = referenceData.rowNumbers || [];

      for (var r = 0; r < rowNumbers.length; r++) {
        records.push({
          rowNum: rowNumbers[r],
          product: {
            productName: referenceData.productName || ''
          }
        });
      }
    }

    // Extract products from records and add batch ID
    var products = records.map(function (record) {
      var product = record.product || {};
      product.importBatchId = importBatchId;
      product.rowNum = record.rowNum || record.rowNumber || 0;
      return product;
    });

    // Commit all products through Database Commit Engine (single centralized path)
    var commitResult = _commitProducts(products, importBatchId);

    // Update review item status
    if (commitResult.committed > 0) {
      _updateReviewItemStatus(reviewItemId, 'Resolved', {
        resolutionNotes: 'Kept as ' + commitResult.committed + ' separate products'
      });
    }

    return _buildResult({
      reviewItemId: reviewItemId,
      action: RESOLUTION_ACTIONS.KEEP_SEPARATE,
      status: commitResult.committed > 0 ? RESOLUTION_STATUS.COMPLETED : RESOLUTION_STATUS.FAILED,
      productsImported: commitResult.committed,
      productsSkipped: commitResult.failed,
      importedProductIds: commitResult.importedProductIds
    });
  }

  /**
   * Do not import any products belonging to the duplicate group.
   * Mark the Review Queue item as Ignored.
   *
   * @param {Object} opts
   * @param {string} opts.reviewItemId — Review Queue Item ID
   * @returns {Object} Resolution result
   */
  function ignoreDuplicateGroup(opts) {
    var reviewItemId = opts.reviewItemId;

    // Get review item
    var reviewItem = _getReviewItem(reviewItemId);
    if (!reviewItem) {
      return _buildResult({
        reviewItemId: reviewItemId,
        action: RESOLUTION_ACTIONS.IGNORE_GROUP,
        status: RESOLUTION_STATUS.FAILED,
        error: 'Review item not found'
      });
    }

    // Get product count from reference data
    var referenceData = reviewItem.referenceData || {};
    var productCount = referenceData.occurrences || referenceData.rowNumbers?.length || 0;

    // Update review item status to Ignored
    _updateReviewItemStatus(reviewItemId, 'Ignored', {
      resolutionNotes: 'Ignored duplicate group with ' + productCount + ' products'
    });

    return _buildResult({
      reviewItemId: reviewItemId,
      action: RESOLUTION_ACTIONS.IGNORE_GROUP,
      status: RESOLUTION_STATUS.COMPLETED,
      productsImported: 0,
      productsSkipped: productCount
    });
  }

  // ── Resolution Result Builder ──────────────────────────

  /**
   * Build a structured resolution result.
   */
  function _buildResult(opts) {
    return {
      reviewItemId: opts.reviewItemId || 'unknown',
      resolutionAction: opts.action || 'UNKNOWN',
      resolutionStatus: opts.status || RESOLUTION_STATUS.FAILED,
      productsImported: num(opts.productsImported),
      productsSkipped: num(opts.productsSkipped),
      importedProductIds: opts.importedProductIds || [],
      resolutionTimestamp: new Date().toISOString(),
      error: opts.error || null
    };
  }

  // ── Main Resolution API ────────────────────────────────

  /**
   * Resolve a duplicate group with the specified action.
   * This is the main entry point for duplicate resolution.
   *
   * @param {Object} opts
   * @param {string} opts.reviewItemId     — Review Queue Item ID
   * @param {string} opts.action           — Resolution action from RESOLUTION_ACTIONS
   * @param {string} [opts.primaryProductId] — Required for MERGE_DUPLICATES
   * @param {Array}  [opts.records]        — Dataset records in the group
   * @param {string} opts.importBatchId    — Import Batch ID
   * @returns {Object} Resolution result
   */
  function resolveDuplicateGroup(opts) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    opts = opts || {};
    var action = opts.action;

    switch (action) {
      case RESOLUTION_ACTIONS.MERGE_DUPLICATES:
        return mergeDuplicateGroup(opts);

      case RESOLUTION_ACTIONS.KEEP_SEPARATE:
        return keepDuplicatesSeparate(opts);

      case RESOLUTION_ACTIONS.IGNORE_GROUP:
        return ignoreDuplicateGroup(opts);

      default:
        return _buildResult({
          reviewItemId: opts.reviewItemId,
          action: action,
          status: RESOLUTION_STATUS.FAILED,
          error: 'Unknown resolution action: ' + action
        });
    }
  }

  return {
    // Constants
    RESOLUTION_ACTIONS: RESOLUTION_ACTIONS,
    RESOLUTION_STATUS: RESOLUTION_STATUS,
    // APIs
    resolveDuplicateGroup: resolveDuplicateGroup,
    mergeDuplicateGroup: mergeDuplicateGroup,
    keepDuplicatesSeparate: keepDuplicatesSeparate,
    ignoreDuplicateGroup: ignoreDuplicateGroup
  };
})();
