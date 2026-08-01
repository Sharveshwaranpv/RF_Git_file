/**
 * Existing Product Conflict Resolution Service
 * IC_Task-22: Existing Product Conflict Resolution
 *
 * Allows users to resolve products identified as existing product conflicts.
 * Every conflict should already exist in the Review Queue.
 * This task executes the user's decision.
 *
 * Supported Actions:
 *   - MERGE_WITH_EXISTING: Merge imported product into existing Product
 *   - IMPORT_AS_NEW: Treat imported product as a completely new Product
 *   - IGNORE_IMPORTED: Ignore the imported product
 *
 * Usage:
 *   var result = ExistingProductConflictResolutionService.resolveExistingConflict({
 *     reviewItemId: 'review_1',
 *     action: 'MERGE_WITH_EXISTING',
 *     existingProductId: 'prod_123',
 *     importBatchId: 'imp_batch_1'
 *   });
 */
var ExistingProductConflictResolutionService = (function () {
  'use strict';

  // ── Resolution Action Constants ────────────────────────
  var RESOLUTION_ACTIONS = {
    MERGE_WITH_EXISTING: 'MERGE_WITH_EXISTING',
    IMPORT_AS_NEW: 'IMPORT_AS_NEW',
    IGNORE_IMPORTED: 'IGNORE_IMPORTED'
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
   * Commit an imported product through the Database Commit Engine.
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

  // ── Product Service Integration ────────────────────────

  /**
   * Get an existing product by ID from ProductService.
   */
  function _getExistingProduct(productId) {
    if (typeof ProductService === 'undefined' || !ProductService.getProduct) {
      return null;
    }
    return ProductService.getProduct(productId);
  }

  /**
   * Update an existing product using ProductService.
   */
  function _updateExistingProduct(productId, updates) {
    if (typeof ProductService === 'undefined' || !ProductService.updateProduct) {
      return null;
    }
    return ProductService.updateProduct(productId, updates);
  }

  // ── Merge Logic ────────────────────────────────────────

  /**
   * Merge imported product data into existing product.
   * The existing product is always the primary record.
   * Only populate missing values on the existing product.
   * Never overwrite populated fields automatically.
   *
   * @param {Object} existingProduct — The existing product record
   * @param {Object} importedProduct — The imported product data
   * @returns {Object} Updates to apply to existing product
   */
  function _calculateMergeUpdates(existingProduct, importedProduct) {
    var updates = {};

    // Map imported product fields to existing product format
    var fieldMap = {
      'productName': 'name',
      'category': 'cat',
      'subCategory': 'sub',
      'brand': 'brand',
      'description': 'description',
      'sku': 'sku',
      'barcode': 'barcode',
      'purchasePrice': 'purchasePrice',
      'sellingPrice': 'sellingPrice',
      'gst': 'gst',
      'currentStock': 'currentStock',
      'minimumStock': 'minStock',
      'sellingUnit': 'defaultSellingUnit',
      'rack': 'rack',
      'row': 'row',
      'column': 'col',
      'supplier': 'supplier',
      'notes': 'notes'
    };

    // Only update fields that are currently empty on existing product
    for (var importedField in fieldMap) {
      if (fieldMap.hasOwnProperty(importedField)) {
        var existingField = fieldMap[importedField];
        var importedValue = importedProduct[importedField];
        var existingValue = existingProduct[existingField];

        // Check if existing value is empty/null/undefined
        if (existingValue === null || existingValue === undefined || existingValue === '') {
          // Only populate if imported has a value
          if (importedValue !== null && importedValue !== undefined && importedValue !== '') {
            updates[existingField] = importedValue;
          }
        }
      }
    }

    return updates;
  }

  // ── Resolution Actions ─────────────────────────────────

  /**
   * Merge the imported product into the existing Product.
   * The existing Product remains the primary record.
   * The imported product should not become a new Product.
   *
   * @param {Object} opts
   * @param {string} opts.reviewItemId     — Review Queue Item ID
   * @param {string} opts.existingProductId — Existing Product ID
   * @param {Object} opts.importedProduct  — Imported product data
   * @param {string} opts.importBatchId    — Import Batch ID
   * @returns {Object} Resolution result
   */
  function mergeWithExisting(opts) {
    var reviewItemId = opts.reviewItemId;
    var existingProductId = opts.existingProductId;
    var importedProduct = opts.importedProduct || {};
    var importBatchId = opts.importBatchId || 'unknown';

    // Get review item
    var reviewItem = _getReviewItem(reviewItemId);
    if (!reviewItem) {
      return _buildResult({
        reviewItemId: reviewItemId,
        existingProductId: existingProductId,
        action: RESOLUTION_ACTIONS.MERGE_WITH_EXISTING,
        status: RESOLUTION_STATUS.FAILED,
        error: 'Review item not found'
      });
    }

    // Get existing product
    var existingProduct = _getExistingProduct(existingProductId);
    if (!existingProduct) {
      return _buildResult({
        reviewItemId: reviewItemId,
        existingProductId: existingProductId,
        action: RESOLUTION_ACTIONS.MERGE_WITH_EXISTING,
        status: RESOLUTION_STATUS.FAILED,
        error: 'Existing product not found'
      });
    }

    // Calculate merge updates
    var updates = _calculateMergeUpdates(existingProduct, importedProduct);

    // Only update if there are changes
    if (Object.keys(updates).length > 0) {
      var result = _updateExistingProduct(existingProductId, updates);

      if (result) {
        // Update review item status
        _updateReviewItemStatus(reviewItemId, 'Resolved', {
          resolutionNotes: 'Merged into existing product: ' + existingProductId
        });

        return _buildResult({
          reviewItemId: reviewItemId,
          existingProductId: existingProductId,
          action: RESOLUTION_ACTIONS.MERGE_WITH_EXISTING,
          status: RESOLUTION_STATUS.COMPLETED,
          productUpdated: true,
          productId: existingProductId
        });
      }

      return _buildResult({
        reviewItemId: reviewItemId,
        existingProductId: existingProductId,
        action: RESOLUTION_ACTIONS.MERGE_WITH_EXISTING,
        status: RESOLUTION_STATUS.FAILED,
        error: 'Product update failed'
      });
    }

    // No changes needed
    _updateReviewItemStatus(reviewItemId, 'Resolved', {
      resolutionNotes: 'No changes needed for existing product: ' + existingProductId
    });

    return _buildResult({
      reviewItemId: reviewItemId,
      existingProductId: existingProductId,
      action: RESOLUTION_ACTIONS.MERGE_WITH_EXISTING,
      status: RESOLUTION_STATUS.COMPLETED,
      productUpdated: false,
      productId: existingProductId
    });
  }

  /**
   * Treat the imported product as a completely new Product.
   * Create a new Product using the existing Database Commit Engine.
   * No changes are made to the existing Product.
   *
   * @param {Object} opts
   * @param {string} opts.reviewItemId     — Review Queue Item ID
   * @param {string} opts.existingProductId — Existing Product ID (for reference)
   * @param {Object} opts.importedProduct  — Imported product data
   * @param {string} opts.importBatchId    — Import Batch ID
   * @returns {Object} Resolution result
   */
  function importAsNew(opts) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    var reviewItemId = opts.reviewItemId;
    var existingProductId = opts.existingProductId;
    var importedProduct = opts.importedProduct || {};
    var importBatchId = opts.importBatchId || 'unknown';

    // Get review item
    var reviewItem = _getReviewItem(reviewItemId);
    if (!reviewItem) {
      return _buildResult({
        reviewItemId: reviewItemId,
        existingProductId: existingProductId,
        action: RESOLUTION_ACTIONS.IMPORT_AS_NEW,
        status: RESOLUTION_STATUS.FAILED,
        error: 'Review item not found'
      });
    }

    // Add batch ID and row number for tracking
    importedProduct.importBatchId = importBatchId;
    importedProduct.rowNum = importedProduct.rowNum || importedProduct.rowNumber || 0;

    // Commit through Database Commit Engine (single centralized path)
    var commitResult = _commitProduct(importedProduct, importBatchId);

    if (commitResult && commitResult.committed > 0) {
      // Update review item status
      _updateReviewItemStatus(reviewItemId, 'Resolved', {
        resolutionNotes: 'Imported as new product: ' + (commitResult.importedProductIds[0] || 'unknown')
      });

      return _buildResult({
        reviewItemId: reviewItemId,
        existingProductId: existingProductId,
        action: RESOLUTION_ACTIONS.IMPORT_AS_NEW,
        status: RESOLUTION_STATUS.COMPLETED,
        productCreated: true,
        productId: commitResult.importedProductIds[0] || null
      });
    }

    return _buildResult({
      reviewItemId: reviewItemId,
      existingProductId: existingProductId,
      action: RESOLUTION_ACTIONS.IMPORT_AS_NEW,
      status: RESOLUTION_STATUS.FAILED,
      error: commitResult ? 'Product creation failed' : 'Database Commit Engine unavailable'
    });
  }

  /**
   * Ignore the imported product.
   * The existing Product remains unchanged.
   * No new Product is created.
   *
   * @param {Object} opts
   * @param {string} opts.reviewItemId     — Review Queue Item ID
   * @param {string} opts.existingProductId — Existing Product ID
   * @returns {Object} Resolution result
   */
  function ignoreImported(opts) {
    var reviewItemId = opts.reviewItemId;
    var existingProductId = opts.existingProductId;

    // Get review item
    var reviewItem = _getReviewItem(reviewItemId);
    if (!reviewItem) {
      return _buildResult({
        reviewItemId: reviewItemId,
        existingProductId: existingProductId,
        action: RESOLUTION_ACTIONS.IGNORE_IMPORTED,
        status: RESOLUTION_STATUS.FAILED,
        error: 'Review item not found'
      });
    }

    // Update review item status to Ignored
    _updateReviewItemStatus(reviewItemId, 'Ignored', {
      resolutionNotes: 'Ignored imported product, existing product unchanged: ' + existingProductId
    });

    return _buildResult({
      reviewItemId: reviewItemId,
      existingProductId: existingProductId,
      action: RESOLUTION_ACTIONS.IGNORE_IMPORTED,
      status: RESOLUTION_STATUS.COMPLETED,
      productCreated: false,
      productUpdated: false
    });
  }

  // ── Resolution Result Builder ──────────────────────────

  /**
   * Build a structured resolution result.
   */
  function _buildResult(opts) {
    return {
      reviewItemId: opts.reviewItemId || 'unknown',
      existingProductId: opts.existingProductId || 'unknown',
      resolutionAction: opts.action || 'UNKNOWN',
      resolutionStatus: opts.status || RESOLUTION_STATUS.FAILED,
      productCreated: opts.productCreated || false,
      productUpdated: opts.productUpdated || false,
      productId: opts.productId || null,
      resolutionTimestamp: new Date().toISOString(),
      error: opts.error || null
    };
  }

  // ── Main Resolution API ────────────────────────────────

  /**
   * Resolve an existing product conflict with the specified action.
   * This is the main entry point for conflict resolution.
   *
   * @param {Object} opts
   * @param {string} opts.reviewItemId      — Review Queue Item ID
   * @param {string} opts.action            — Resolution action from RESOLUTION_ACTIONS
   * @param {string} opts.existingProductId — Existing Product ID
   * @param {Object} [opts.importedProduct] — Imported product data (for MERGE/IMPORT_AS_NEW)
   * @param {string} opts.importBatchId     — Import Batch ID
   * @returns {Object} Resolution result
   */
  function resolveExistingConflict(opts) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    opts = opts || {};
    var action = opts.action;

    switch (action) {
      case RESOLUTION_ACTIONS.MERGE_WITH_EXISTING:
        return mergeWithExisting(opts);

      case RESOLUTION_ACTIONS.IMPORT_AS_NEW:
        return importAsNew(opts);

      case RESOLUTION_ACTIONS.IGNORE_IMPORTED:
        return ignoreImported(opts);

      default:
        return _buildResult({
          reviewItemId: opts.reviewItemId,
          existingProductId: opts.existingProductId,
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
    resolveExistingConflict: resolveExistingConflict,
    mergeWithExisting: mergeWithExisting,
    importAsNew: importAsNew,
    ignoreImported: ignoreImported
  };
})();
