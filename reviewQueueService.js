/**
 * Review Queue Service
 * IC_Task-20: Review Queue Engine
 *
 * Centralized Review Queue that collects every issue requiring user attention
 * after an import has completed. Does NOT resolve any issues.
 * Only organizes and manages pending review items.
 *
 * Review Sources:
 *   - Internal Duplicate Detection
 *   - Existing Product Conflict Detection
 *   - Similar Product Detection
 *   - Future extensible modules
 *
 * Usage:
 *   var queue = ReviewQueueService.createReviewQueue({
 *     importBatchId: 'imp_batch_1',
 *     duplicateResult: { ... },
 *     conflictResult: { ... },
 *     similarityResult: { ... }
 *   });
 *
 *   var items = ReviewQueueService.getPendingItems();
 *   var stats = ReviewQueueService.getQueueStatistics();
 */
var ReviewQueueService = (function () {
  'use strict';

  // ── Review Type Constants ──────────────────────────────
  var REVIEW_TYPES = {
    DUPLICATE: 'Duplicate',
    EXISTING_PRODUCT_CONFLICT: 'Existing Product Conflict',
    SIMILAR_PRODUCT: 'Similar Product',
    INCOMPLETE_PRODUCT: 'Incomplete Product',
    CUSTOM: 'Custom'
  };

  // ── Review Status Constants ────────────────────────────
  var REVIEW_STATUS = {
    PENDING: 'Pending',
    RESOLVED: 'Resolved',
    IGNORED: 'Ignored'
  };

  // ── Storage ────────────────────────────────────────────
  var STORAGE_KEY = 'rackfinder_review_queue';
  var _items = [];
  var _nextId = 1;

  /**
   * Load queue items from localStorage.
   */
  function _load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(function (item) {
        return {
          ...item,
          createdAt: item.createdAt ? new Date(item.createdAt) : null,
          updatedAt: item.updatedAt ? new Date(item.updatedAt) : null,
          resolvedAt: item.resolvedAt ? new Date(item.resolvedAt) : null
        };
      });
    } catch (e) {
      return [];
    }
  }

  /**
   * Save queue items to localStorage.
   */
  function _save() {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(_items));
    } catch (e) {
      // Silent fail — storage may be full
    }
  }

  /**
   * Generate a unique review item ID.
   */
  function _generateId() {
    return 'review_' + _nextId++;
  }

  /**
   * Initialize the service — load existing items from storage.
   */
  function init() {
    _items = _load();
    if (_items.length > 0) {
      var maxId = _items.reduce(function (max, item) {
        var num = parseInt(item.id.replace('review_', ''), 10);
        return !isNaN(num) && num > max ? num : max;
      }, 0);
      _nextId = maxId + 1;
    }
  }

  // ── Queue Item Factory ─────────────────────────────────

  /**
   * Create a review queue item.
   *
   * @param {Object} opts
   * @param {string} opts.reviewType     — Review Type from REVIEW_TYPES
   * @param {string} opts.sourceModule   — Source module name
   * @param {string} opts.importBatchId  — Import Batch ID
   * @param {Object} opts.referenceData  — Reference data for future resolution
   * @returns {Object} Review queue item
   */
  function _createReviewItem(opts) {
    var now = new Date();
    return {
      id: _generateId(),
      reviewType: opts.reviewType || REVIEW_TYPES.CUSTOM,
      sourceModule: opts.sourceModule || 'Unknown',
      importBatchId: opts.importBatchId || 'unknown',
      createdAt: now,
      updatedAt: now,
      status: REVIEW_STATUS.PENDING,
      referenceData: opts.referenceData || {},
      resolvedAt: null,
      resolvedBy: null,
      resolutionNotes: null,
      metadata: opts.metadata || {}
    };
  }

  // ── Queue Operations ───────────────────────────────────

  /**
   * Create a new Review Queue for an import batch.
   * Populates queue from analysis results.
   *
   * @param {Object} opts
   * @param {string} opts.importBatchId     — Import Batch ID
   * @param {Object} opts.duplicateResult   — InternalDuplicateDetector result
   * @param {Object} opts.conflictResult    — ExistingProductConflictDetector result
   * @param {Object} opts.similarityResult  — TypoDetectionEngine result
   * @returns {Object} Queue summary
   */
  function createReviewQueue(opts) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    opts = opts || {};
    var batchId = opts.importBatchId || 'unknown';
    var addedCount = 0;

    // Process duplicate groups
    if (opts.duplicateResult && opts.duplicateResult.groups) {
      var groups = opts.duplicateResult.groups;
      for (var d = 0; d < groups.length; d++) {
        var dupGroup = groups[d];
        addReviewItem({
          reviewType: REVIEW_TYPES.DUPLICATE,
          sourceModule: 'InternalDuplicateDetector',
          importBatchId: batchId,
          referenceData: {
            groupId: dupGroup.groupId,
            productName: dupGroup.productName,
            normalized: dupGroup.normalized,
            rowNumbers: dupGroup.rowNumbers,
            occurrences: dupGroup.occurrences
          }
        });
        addedCount++;
      }
    }

    // Process conflicts
    if (opts.conflictResult && opts.conflictResult.conflicts) {
      var conflicts = opts.conflictResult.conflicts;
      for (var c = 0; c < conflicts.length; c++) {
        var conflict = conflicts[c];
        addReviewItem({
          reviewType: REVIEW_TYPES.EXISTING_PRODUCT_CONFLICT,
          sourceModule: 'ExistingProductConflictDetector',
          importBatchId: batchId,
          referenceData: {
            conflictId: conflict.conflictId,
            existingProductId: conflict.existingProductId,
            existingProductName: conflict.existingProductName,
            importedRowNumber: conflict.importedRowNumber,
            matchingField: conflict.matchingField,
            detectionReason: conflict.detectionReason
          }
        });
        addedCount++;
      }
    }

    // Process similar products
    if (opts.similarityResult && opts.similarityResult.groups) {
      var simGroups = opts.similarityResult.groups;
      for (var s = 0; s < simGroups.length; s++) {
        var simGroup = simGroups[s];
        addReviewItem({
          reviewType: REVIEW_TYPES.SIMILAR_PRODUCT,
          sourceModule: 'TypoDetectionEngine',
          importBatchId: batchId,
          referenceData: {
            groupId: simGroup.groupId,
            productA: simGroup.productA,
            productB: simGroup.productB,
            rowNumberA: simGroup.rowNumberA,
            rowNumberB: simGroup.rowNumberB,
            similarityScore: simGroup.similarityScore,
            confidence: simGroup.confidence,
            detectionReason: simGroup.detectionReason
          }
        });
        addedCount++;
      }
    }

    return {
      importBatchId: batchId,
      itemsAdded: addedCount,
      createdAt: new Date().toISOString()
    };
  }

  /**
   * Add a single review item to the queue.
   *
   * @param {Object} opts — See _createReviewItem for options
   * @returns {Object} Created review item
   */
  function addReviewItem(opts) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    var item = _createReviewItem(opts);
    _items.push(item);
    _save();
    return { ...item };
  }

  /**
   * Get all pending review items.
   *
   * @returns {Array<Object>}
   */
  function getPendingItems() {
    return _items
      .filter(function (item) { return item.status === REVIEW_STATUS.PENDING; })
      .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); })
      .map(function (item) { return { ...item }; });
  }

  /**
   * Get all review items.
   *
   * @returns {Array<Object>}
   */
  function getAllItems() {
    return _items
      .slice()
      .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); })
      .map(function (item) { return { ...item }; });
  }

  /**
   * Get items filtered by type.
   *
   * @param {string} reviewType — Review type from REVIEW_TYPES
   * @returns {Array<Object>}
   */
  function getItemsByType(reviewType) {
    return _items
      .filter(function (item) { return item.reviewType === reviewType; })
      .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); })
      .map(function (item) { return { ...item }; });
  }

  /**
   * Get items filtered by import batch.
   *
   * @param {string} batchId — Import Batch ID
   * @returns {Array<Object>}
   */
  function getItemsByBatch(batchId) {
    return _items
      .filter(function (item) { return item.importBatchId === batchId; })
      .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); })
      .map(function (item) { return { ...item }; });
  }

  /**
   * Get items filtered by status.
   *
   * @param {string} status — Review status from REVIEW_STATUS
   * @returns {Array<Object>}
   */
  function getItemsByStatus(status) {
    return _items
      .filter(function (item) { return item.status === status; })
      .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); })
      .map(function (item) { return { ...item }; });
  }

  /**
   * Get items filtered by date range.
   *
   * @param {Date|string} startDate — Start date (inclusive)
   * @param {Date|string} endDate   — End date (inclusive)
   * @returns {Array<Object>}
   */
  function getItemsByDateRange(startDate, endDate) {
    var start = startDate ? new Date(startDate).getTime() : 0;
    var end = endDate ? new Date(endDate).getTime() : Date.now();

    return _items
      .filter(function (item) {
        var itemTime = item.createdAt ? item.createdAt.getTime() : 0;
        return itemTime >= start && itemTime <= end;
      })
      .sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); })
      .map(function (item) { return { ...item }; });
  }

  /**
   * Get a single review item by ID.
   *
   * @param {string} itemId — Review item ID
   * @returns {Object|null}
   */
  function getReviewItem(itemId) {
    var item = _items.find(function (i) { return i.id === itemId; });
    return item ? { ...item } : null;
  }

  /**
   * Update the status of a review item.
   *
   * @param {string} itemId       — Review item ID
   * @param {string} newStatus    — New status from REVIEW_STATUS
   * @param {Object} [opts]       — Optional: { resolvedBy, resolutionNotes }
   * @returns {Object|null} Updated item or null if not found
   */
  function updateReviewStatus(itemId, newStatus, opts) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    var item = _items.find(function (i) { return i.id === itemId; });
    if (!item) return null;

    item.status = newStatus;
    item.updatedAt = new Date();

    if (newStatus === REVIEW_STATUS.RESOLVED || newStatus === REVIEW_STATUS.IGNORED) {
      item.resolvedAt = new Date();
      if (opts) {
        item.resolvedBy = opts.resolvedBy || null;
        item.resolutionNotes = opts.resolutionNotes || null;
      }
    }

    _save();
    return { ...item };
  }

  /**
   * Bulk update status for multiple items.
   *
   * @param {Array<string>} itemIds — Array of review item IDs
   * @param {string} newStatus      — New status from REVIEW_STATUS
   * @param {Object} [opts]         — Optional: { resolvedBy, resolutionNotes }
   * @returns {{ updated: number, notFound: number }}
   */
  function bulkUpdateStatus(itemIds, newStatus, opts) {
    var updated = 0;
    var notFound = 0;

    for (var i = 0; i < itemIds.length; i++) {
      var result = updateReviewStatus(itemIds[i], newStatus, opts);
      if (result) {
        updated++;
      } else {
        notFound++;
      }
    }

    return { updated: updated, notFound: notFound };
  }

  /**
   * Get queue statistics.
   *
   * @returns {Object} Queue statistics
   */
  function getQueueStatistics() {
    var pending = 0;
    var resolved = 0;
    var ignored = 0;
    var byType = {};

    // Initialize counts
    for (var type in REVIEW_TYPES) {
      if (REVIEW_TYPES.hasOwnProperty(type)) {
        byType[REVIEW_TYPES[type]] = { pending: 0, resolved: 0, ignored: 0, total: 0 };
      }
    }

    for (var i = 0; i < _items.length; i++) {
      var item = _items[i];

      // Count by status
      if (item.status === REVIEW_STATUS.PENDING) {
        pending++;
      } else if (item.status === REVIEW_STATUS.RESOLVED) {
        resolved++;
      } else if (item.status === REVIEW_STATUS.IGNORED) {
        ignored++;
      }

      // Count by type
      if (byType[item.reviewType]) {
        byType[item.reviewType].total++;
        if (item.status === REVIEW_STATUS.PENDING) {
          byType[item.reviewType].pending++;
        } else if (item.status === REVIEW_STATUS.RESOLVED) {
          byType[item.reviewType].resolved++;
        } else if (item.status === REVIEW_STATUS.IGNORED) {
          byType[item.reviewType].ignored++;
        }
      }
    }

    return {
      totalItems: _items.length,
      pending: pending,
      resolved: resolved,
      ignored: ignored,
      byType: byType
    };
  }

  /**
   * Clear all review items (for testing).
   */
  function clearAll() {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return;
    _items = [];
    _nextId = 1;
    _save();
  }

  /**
   * Delete a specific review item.
   *
   * @param {string} itemId — Review item ID
   * @returns {boolean}
   */
  function deleteReviewItem(itemId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return false;
    var idx = _items.findIndex(function (i) { return i.id === itemId; });
    if (idx === -1) return false;
    _items.splice(idx, 1);
    _save();
    return true;
  }

  /**
   * Clear all items for a specific batch.
   *
   * @param {string} batchId — Import Batch ID
   * @returns {number} Number of items removed
   */
  function clearBatchItems(batchId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return;
    var initialLength = _items.length;
    _items = _items.filter(function (item) { return item.importBatchId !== batchId; });
    _save();
    return initialLength - _items.length;
  }

  /**
   * Generate temporary, read-only review items directly from analysis results.
   * Does NOT write to storage.
   */
  function generateReviewItemsFromAnalysis(analysis) {
    var items = [];
    if (!analysis) return items;

    // 1. Duplicates
    if (analysis.duplicateResult && analysis.duplicateResult.groups) {
      analysis.duplicateResult.groups.forEach(function(group) {
        var records = group.records || [];
        var firstProduct = (records[0] && records[0].product) || {};
        var duplicateRows = records.slice(1).map(function(r) {
          var p = r.product || {};
          return {
            rowNum: r.rowNum,
            productName: p.productName || '',
            sku: p.sku || '',
            category: p.category || '',
            brand: p.brand || '',
            barcode: p.barcode || ''
          };
        });

        // Determine which fields matched across duplicates
        var matchedFields = ['productName'];
        if (firstProduct.sku && duplicateRows.length > 0 && duplicateRows.some(function(d) { return d.sku === firstProduct.sku; })) {
          matchedFields.push('sku');
        }
        if (firstProduct.barcode && duplicateRows.length > 0 && duplicateRows.some(function(d) { return d.barcode === firstProduct.barcode; })) {
          matchedFields.push('barcode');
        }

        items.push({
          reviewType: REVIEW_TYPES.DUPLICATE,
          productName: group.productName,
          importedValue: group.productName,
          issue: 'Duplicate Product (Row ' + group.rowNumbers.join(', ') + ')',
          suggestion: 'Resolve duplicates in the sheet before import',
          // Enriched fields for comparison display
          sku: firstProduct.sku || '',
          category: firstProduct.category || '',
          brand: firstProduct.brand || '',
          barcode: firstProduct.barcode || '',
          rowNumbers: group.rowNumbers,
          occurrences: group.occurrences,
          matchedFields: matchedFields,
          duplicateRows: duplicateRows
        });
      });
    }

    // 2. Existing Product Conflict
    if (analysis.conflictResult && analysis.conflictResult.conflicts) {
      analysis.conflictResult.conflicts.forEach(function(conflict) {
        items.push({
          reviewType: REVIEW_TYPES.EXISTING_PRODUCT_CONFLICT,
          productName: conflict.existingProductName,
          importedValue: conflict.existingProductName,
          issue: conflict.detectionReason || 'Name conflict with existing active product',
          suggestion: 'Use existing product or rename imported product'
        });
      });
    }

    // 3. Similar Product
    if (analysis.similarityResult && analysis.similarityResult.groups) {
      analysis.similarityResult.groups.forEach(function(group) {
        items.push({
          reviewType: REVIEW_TYPES.SIMILAR_PRODUCT,
          productName: group.productA,
          importedValue: group.productA,
          issue: 'Similar name to "' + group.productB + '" (Similarity: ' + Math.round(group.similarityScore * 100) + '%)',
          suggestion: 'Merge with "' + group.productB + '" or import as new'
        });
      });
    }

    // 4. Incomplete Product (Missing Required Fields)
    var dataset = analysis.dataset || [];
    dataset.forEach(function(row) {
      if (row.classification === 'INCOMPLETE_PRODUCT') {
        var missing = [];
        if (!row.product || !row.product.productName) {
          missing.push('Product Name');
        }
        if (!row.product || !row.product.category) {
          missing.push('Category');
        }
        items.push({
          reviewType: REVIEW_TYPES.INCOMPLETE_PRODUCT,
          productName: (row.product && row.product.productName) || ('Row ' + row.rowNum),
          importedValue: (row.product && row.product.productName) || '(Empty)',
          issue: 'Missing required field(s): ' + (missing.length > 0 ? missing.join(', ') : 'Required metadata'),
          suggestion: 'Add missing fields in sheet'
        });
      }
    });

    // 5. Data Type Error
    if (analysis.validationErrors) {
      analysis.validationErrors.forEach(function(err) {
        items.push({
          reviewType: 'Data Type Error',
          productName: 'Row ' + err.row + ', Col ' + err.column,
          importedValue: err.value !== null && err.value !== undefined ? err.value : '(Empty)',
          issue: err.message || ('Invalid data type (expected ' + err.expected + ')'),
          suggestion: 'Check format in cell'
        });
      });
    }

    return items;
  }

  // Initialize on load
  init();

  return {
    // Constants
    REVIEW_TYPES: REVIEW_TYPES,
    REVIEW_STATUS: REVIEW_STATUS,
    // APIs
    createReviewQueue: createReviewQueue,
    generateReviewItemsFromAnalysis: generateReviewItemsFromAnalysis,
    addReviewItem: addReviewItem,
    getReviewItem: getReviewItem,
    getPendingItems: getPendingItems,
    getAllItems: getAllItems,
    getItemsByType: getItemsByType,
    getItemsByBatch: getItemsByBatch,
    getItemsByStatus: getItemsByStatus,
    getItemsByDateRange: getItemsByDateRange,
    updateReviewStatus: updateReviewStatus,
    bulkUpdateStatus: bulkUpdateStatus,
    getQueueStatistics: getQueueStatistics,
    deleteReviewItem: deleteReviewItem,
    clearBatchItems: clearBatchItems,
    clearAll: clearAll,
    init: init
  };
})();
