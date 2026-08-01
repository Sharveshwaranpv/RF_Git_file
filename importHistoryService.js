/**
 * Import History Service
 * IC_Task-24: Import History
 *
 * Maintains a lightweight history of completed import sessions.
 * Import History is for user reference only.
 * It is NOT an audit trail, does NOT support rollback, does NOT store imported products,
 * and does NOT duplicate Product database information.
 *
 * Usage:
 *   var record = ImportHistoryService.createHistoryRecord({
 *     importBatchId: 'imp_batch_1',
 *     fileName: 'products.xlsx',
 *     importMode: 'Standard Import',
 *     totalRows: 150,
 *     productsImported: 145,
 *     status: 'Completed Successfully'
 *   });
 *
 *   var history = ImportHistoryService.getHistory();
 *   var record = ImportHistoryService.getHistoryById('history_1');
 */
var ImportHistoryService = (function () {
  'use strict';

  // ── Storage ────────────────────────────────────────────
  var STORAGE_KEY = 'rackfinder_import_history';
  var _records = [];
  var _nextId = 1;

  /**
   * Load history records from localStorage.
   */
  function _load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(function (record) {
        return {
          ...record,
          importedAt: record.importedAt ? new Date(record.importedAt) : null
        };
      });
    } catch (e) {
      return [];
    }
  }

  /**
   * Save history records to localStorage.
   */
  function _save() {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(_records));
    } catch (e) {
      // Silent fail — storage may be full
    }
  }

  /**
   * Generate a unique history record ID.
   */
  function _generateId() {
    return 'history_' + _nextId++;
  }

  /**
   * Initialize the service — load existing records from storage.
   */
  function init() {
    _records = _load();
    if (_records.length > 0) {
      var maxId = _records.reduce(function (max, record) {
        var num = parseInt(record.id.replace('history_', ''), 10);
        return !isNaN(num) && num > max ? num : max;
      }, 0);
      _nextId = maxId + 1;
    }
  }

  // ── History Record Factory ─────────────────────────────

  /**
   * Create a history record.
   *
   * @param {Object} opts
   * @param {string} opts.importBatchId       — Import Batch ID
   * @param {string} opts.fileName            — Source file name
   * @param {string} opts.importMode          — Import mode (Standard Import / Initial Store Setup)
   * @param {number} opts.totalRows           — Total rows in spreadsheet
   * @param {number} opts.productsImported    — Successfully imported products
   * @param {number} [opts.incompleteProducts] — Incomplete products
   * @param {number} [opts.duplicateGroups]   — Duplicate groups found
   * @param {number} [opts.existingConflicts] — Existing product conflicts
   * @param {number} [opts.similarProducts]   — Similar product groups
   * @param {number} [opts.ignoredProducts]   — Ignored products
   * @param {number} [opts.importDuration]    — Import duration in milliseconds
   * @param {string} opts.status              — Import status
   * @param {string} [opts.completedBy]       — User who completed the import
   * @param {Object} [opts.summary]           — Additional summary data
   * @returns {Object} Created history record
   */
  function createHistoryRecord(opts) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    opts = opts || {};
    var now = new Date();

    var record = {
      id: _generateId(),
      importBatchId: opts.importBatchId || 'unknown',
      fileName: opts.fileName || '',
      importedAt: now,
      completedBy: opts.completedBy || 'System',
      importMode: opts.importMode || 'Unknown',
      totalRows: num(opts.totalRows),
      productsImported: num(opts.productsImported),
      incompleteProducts: num(opts.incompleteProducts),
      duplicateGroups: num(opts.duplicateGroups),
      existingConflicts: num(opts.existingConflicts),
      similarProducts: num(opts.similarProducts),
      ignoredProducts: num(opts.ignoredProducts),
      importDuration: num(opts.importDuration),
      status: opts.status || 'Unknown',
      summary: opts.summary || {}
    };

    _records.push(record);
    _save();

    return { ...record };
  }

  // ── Query APIs ─────────────────────────────────────────

  /**
   * Get all history records, sorted by importedAt (newest first).
   *
   * @returns {Array<Object>}
   */
  function getHistory() {
    return _records
      .slice()
      .sort(function (a, b) {
        return new Date(b.importedAt) - new Date(a.importedAt);
      })
      .map(function (record) { return { ...record }; });
  }

  /**
   * Get a single history record by ID.
   *
   * @param {string} historyId — History record ID
   * @returns {Object|null}
   */
  function getHistoryById(historyId) {
    var record = _records.find(function (r) { return r.id === historyId; });
    return record ? { ...record } : null;
  }

  /**
   * Get history records filtered by import batch ID.
   *
   * @param {string} batchId — Import Batch ID
   * @returns {Array<Object>}
   */
  function getHistoryByBatch(batchId) {
    return _records
      .filter(function (record) { return record.importBatchId === batchId; })
      .sort(function (a, b) {
        return new Date(b.importedAt) - new Date(a.importedAt);
      })
      .map(function (record) { return { ...record }; });
  }

  /**
   * Get history records filtered by status.
   *
   * @param {string} status — Import status
   * @returns {Array<Object>}
   */
  function getHistoryByStatus(status) {
    return _records
      .filter(function (record) { return record.status === status; })
      .sort(function (a, b) {
        return new Date(b.importedAt) - new Date(a.importedAt);
      })
      .map(function (record) { return { ...record }; });
  }

  /**
   * Get history records filtered by date range.
   *
   * @param {Date|string} startDate — Start date (inclusive)
   * @param {Date|string} endDate   — End date (inclusive)
   * @returns {Array<Object>}
   */
  function getHistoryByDateRange(startDate, endDate) {
    var start = startDate ? new Date(startDate).getTime() : 0;
    var end = endDate ? new Date(endDate).getTime() : Date.now();

    return _records
      .filter(function (record) {
        var recordTime = record.importedAt ? record.importedAt.getTime() : 0;
        return recordTime >= start && recordTime <= end;
      })
      .sort(function (a, b) {
        return new Date(b.importedAt) - new Date(a.importedAt);
      })
      .map(function (record) { return { ...record }; });
  }

  // ── Delete APIs ────────────────────────────────────────

  /**
   * Delete a single history record.
   * Deleting history must NEVER delete products, inventory, review queue items,
   * or modify import batches.
   *
   * @param {string} historyId — History record ID
   * @returns {boolean} True if deleted, false if not found
   */
  function deleteHistoryRecord(historyId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return false;
    var idx = _records.findIndex(function (r) { return r.id === historyId; });
    if (idx === -1) return false;

    _records.splice(idx, 1);
    _save();
    return true;
  }

  /**
   * Clear all history records.
   * This only removes history records — no other data is affected.
   *
   * @returns {number} Number of records removed
   */
  function clearHistory() {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return;
    var count = _records.length;
    _records = [];
    _nextId = 1;
    _save();
    return count;
  }

  // ── Statistics ─────────────────────────────────────────

  /**
   * Get history statistics.
   *
   * @returns {Object} History statistics
   */
  function getHistoryStatistics() {
    var totalImports = _records.length;
    var successfulImports = 0;
    var failedImports = 0;
    var totalProductsImported = 0;
    var totalRowsProcessed = 0;

    for (var i = 0; i < _records.length; i++) {
      var record = _records[i];

      if (record.status === 'Completed Successfully') {
        successfulImports++;
      } else if (record.status === 'Failed') {
        failedImports++;
      }

      totalProductsImported += record.productsImported || 0;
      totalRowsProcessed += record.totalRows || 0;
    }

    return {
      totalImports: totalImports,
      successfulImports: successfulImports,
      failedImports: failedImports,
      totalProductsImported: totalProductsImported,
      totalRowsProcessed: totalRowsProcessed
    };
  }

  // ── Helper Functions ───────────────────────────────────

  /**
   * Safely extract a numeric value, defaulting to 0.
   */
  function num(val) {
    if (val === null || val === undefined) return 0;
    return typeof val === 'number' ? val : 0;
  }

  // Initialize on load
  init();

  return {
    // APIs
    createHistoryRecord: createHistoryRecord,
    getHistory: getHistory,
    getHistoryById: getHistoryById,
    getHistoryByBatch: getHistoryByBatch,
    getHistoryByStatus: getHistoryByStatus,
    getHistoryByDateRange: getHistoryByDateRange,
    deleteHistoryRecord: deleteHistoryRecord,
    clearHistory: clearHistory,
    getHistoryStatistics: getHistoryStatistics,
    init: init
  };
})();
