// ============================================================
//  IMPORT BATCH SERVICE  —  IC_Task-18: Import Batch Recording
//  Every import operation generates a single Import Batch record.
//  Products reference the batch via importBatchId.
// ============================================================

const ImportBatchService = (function () {
  'use strict';

  const STORAGE_KEY = 'rackfinder_import_batches';

  // ── Import Status Constants ─────────────────────────────
  const IMPORT_STATUS = {
    RUNNING:              'Running',
    COMPLETED:            'Completed',
    COMPLETED_WITH_WARNINGS: 'Completed With Warnings',
    FAILED:               'Failed'
  };

  // ── Import Mode Constants ───────────────────────────────
  const IMPORT_MODE = {
    STANDARD_IMPORT:      'Standard Import',
    INITIAL_STORE_SETUP:  'Initial Store Setup'
  };

  // ── Internal State ──────────────────────────────────────
  let _batches = [];
  let _nextId = 1;

  // ── Persistence ─────────────────────────────────────────
  function _load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(b => ({
        ...b,
        startedAt: b.startedAt ? new Date(b.startedAt) : null,
        completedAt: b.completedAt ? new Date(b.completedAt) : null,
        createdAt: b.createdAt ? new Date(b.createdAt) : null,
        updatedAt: b.updatedAt ? new Date(b.updatedAt) : null
      }));
    } catch (e) {
      return [];
    }
  }

  function _save() {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(_batches));
    } catch (e) {
      // Silent fail — storage may be full
    }
  }

  function _generateId() {
    return 'imp_batch_' + _nextId++;
  }

  // ── Import Batch Factory ────────────────────────────────
  function _createBatchRecord(opts) {
    const now = new Date();
    return {
      id: opts.id || _generateId(),
      // Import metadata
      importTimestamp: now,
      importMode: opts.importMode || IMPORT_MODE.STANDARD_IMPORT,
      worksheetName: opts.worksheetName || '',
      sourceFileName: opts.sourceFileName || '',
      // Timing
      startedAt: opts.startedAt || now,
      completedAt: opts.completedAt || null,
      duration: null, // computed on finalize
      // Status
      importStatus: opts.importStatus || IMPORT_STATUS.RUNNING,
      // Statistics
      statistics: {
        totalSpreadsheetRows: opts.totalSpreadsheetRows || 0,
        totalParsedProducts: opts.totalParsedProducts || 0,
        readyProducts: opts.readyProducts || 0,
        incompleteProducts: opts.incompleteProducts || 0,
        productsImported: opts.productsImported || 0,
        productsSkipped: opts.productsSkipped || 0,
        failedImports: opts.failedImports || 0,
        duplicateGroups: opts.duplicateGroups || 0,
        existingProductConflicts: opts.existingProductConflicts || 0,
        similarProductGroups: opts.similarProductGroups || 0
      },
      // User information
      importedBy: opts.importedBy || 'System',
      importSource: 'Import Center',
      // Product references (populated after commit)
      productReferences: [],
      // Metadata
      metadata: opts.metadata || {},
      createdAt: now,
      updatedAt: now
    };
  }

  // ── Public API ──────────────────────────────────────────

  /**
   * Initialize the service — load existing batches from storage.
   */
  function init() {
    _batches = _load();
    if (_batches.length > 0) {
      const maxId = _batches.reduce((max, b) => {
        const num = parseInt(b.id.replace('imp_batch_', ''), 10);
        return !isNaN(num) && num > max ? num : max;
      }, 0);
      _nextId = maxId + 1;
    }
  }

  /**
   * Create a new Import Batch.
   * Returns the batch object with a generated ID.
   *
   * @param {Object} opts
   * @param {string} opts.importMode
   * @param {string} opts.worksheetName
   * @param {string} opts.sourceFileName
   * @param {Object} opts.statistics
   * @returns {Object} The created batch record
   */
  function createImportBatch(opts) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    const batch = _createBatchRecord(opts);
    _batches.push(batch);
    _save();
    return { ...batch };
  }

  /**
   * Update an existing Import Batch.
   * Merges provided fields into the batch record.
   *
   * @param {string} batchId
   * @param {Object} updates — Fields to merge
   * @returns {Object|null} Updated batch or null if not found
   */
  function updateImportBatch(batchId, updates) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    const batch = _batches.find(b => b.id === batchId);
    if (!batch) return null;

    const allowedTopLevel = [
      'importMode', 'worksheetName', 'sourceFileName',
      'importStatus', 'importedBy', 'completedAt', 'duration'
    ];

    for (const key of Object.keys(updates)) {
      if (allowedTopLevel.includes(key)) {
        batch[key] = updates[key];
      } else if (key === 'statistics' && typeof updates.statistics === 'object') {
        Object.assign(batch.statistics, updates.statistics);
      } else if (key === 'productReferences' && Array.isArray(updates.productReferences)) {
        batch.productReferences = updates.productReferences;
      } else if (key === 'metadata' && typeof updates.metadata === 'object') {
        Object.assign(batch.metadata, updates.metadata);
      }
    }

    batch.updatedAt = new Date();
    _save();
    return { ...batch };
  }

  /**
   * Finalize an Import Batch — compute duration and set status.
   * If no status provided, determines status from statistics.
   *
   * @param {string} batchId
   * @param {string} [finalStatus] — Override status
   * @returns {Object|null} Finalized batch or null if not found
   */
  function finalizeImportBatch(batchId, finalStatus) {
    const batch = _batches.find(b => b.id === batchId);
    if (!batch) return null;

    batch.completedAt = new Date();

    // Compute duration in milliseconds
    if (batch.startedAt) {
      batch.duration = batch.completedAt.getTime() - batch.startedAt.getTime();
    }

    // Determine status if not explicitly provided
    if (finalStatus) {
      batch.importStatus = finalStatus;
    } else {
      batch.importStatus = _determineStatus(batch.statistics);
    }

    batch.updatedAt = new Date();
    _save();
    return { ...batch };
  }

  /**
   * Add product references to a batch.
   *
   * @param {string} batchId
   * @param {Array<string>} productIds
   */
  function addProductReferences(batchId, productIds) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    const batch = _batches.find(b => b.id === batchId);
    if (!batch) return null;

    const existing = new Set(batch.productReferences);
    for (const id of productIds) {
      if (id && !existing.has(id)) {
        batch.productReferences.push(id);
        existing.add(id);
      }
    }

    batch.updatedAt = new Date();
    _save();
    return { ...batch };
  }

  /**
   * Get a batch by ID.
   *
   * @param {string} batchId
   * @returns {Object|null}
   */
  function getImportBatch(batchId) {
    const batch = _batches.find(b => b.id === batchId);
    return batch ? { ...batch } : null;
  }

  /**
   * Get all batches, sorted by creation date (newest first).
   *
   * @returns {Array<Object>}
   */
  function getAllImportBatches() {
    return _batches
      .slice()
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map(b => ({ ...b }));
  }

  /**
   * Get batches filtered by status.
   *
   * @param {string} status
   * @returns {Array<Object>}
   */
  function getBatchesByStatus(status) {
    return _batches
      .filter(b => b.importStatus === status)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map(b => ({ ...b }));
  }

  /**
   * Determine import status from statistics.
   * Centralized logic — never scattered.
   *
   * @param {Object} stats
   * @returns {string}
   */
  function _determineStatus(stats) {
    if (stats.failedImports > 0 && stats.productsImported === 0) {
      return IMPORT_STATUS.FAILED;
    }
    if (stats.failedImports > 0 || stats.productsSkipped > 0) {
      return IMPORT_STATUS.COMPLETED_WITH_WARNINGS;
    }
    return IMPORT_STATUS.COMPLETED;
  }

  /**
   * Delete a batch by ID (for cleanup/testing).
   *
   * @param {string} batchId
   * @returns {boolean}
   */
  function deleteImportBatch(batchId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return false;
    const idx = _batches.findIndex(b => b.id === batchId);
    if (idx === -1) return false;
    _batches.splice(idx, 1);
    _save();
    return true;
  }

  /**
   * Clear all batches (for testing).
   */
  function clearAll() {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return;
    _batches = [];
    _nextId = 1;
    _save();
  }

  // Initialize on load
  init();

  return {
    // Constants
    IMPORT_STATUS,
    IMPORT_MODE,
    // APIs
    createImportBatch,
    updateImportBatch,
    finalizeImportBatch,
    addProductReferences,
    getImportBatch,
    getAllImportBatches,
    getBatchesByStatus,
    deleteImportBatch,
    clearAll,
    init
  };
})();
