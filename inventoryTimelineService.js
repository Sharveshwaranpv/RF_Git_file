// ============================================================
//  INVENTORYTIMELINESERVICE.JS  —  Inventory Timeline Service
//  PUR_Task-12: Inventory Timeline Integration
//
//  Responsible for recording a permanent, immutable entry every
//  time inventory changes as a result of a Goods Receipt.
//
//  Design:
//    - Entries are append-only. There are NO update/delete APIs
//      (immutability requirement).
//    - Each entry is deduplicated by a unique `sourceKey`
//      (e.g. `{receiptId}:{purchaseItemId}`) so re-processing a
//      receipt can never create a duplicate timeline entry.
//    - The service is fed by GoodsReceiptService.receiveGoods at
//      the exact moment stock changes, so it consumes the real
//      inventory adjustment (InventoryAdjustmentService) instead
//      of recalculating history.
//
//  Entry fields:
//    productId            — Product whose stock changed
//    productName          — Product display name (resolved)
//    createdAt            — Date & time of the receipt (ISO)
//    movementType         — e.g. 'Goods Receipt'
//    quantityChange       — Signed quantity delta (+58)
//    previousStock        — Stock before the receipt
//    newStock             — Stock after the receipt
//    referenceType        — e.g. 'Purchase Order'
//    referenceNumber      — Primary document reference
//    purchaseOrderNumber  — PO number
//    goodsReceiptNumber   — GR number
//    supplier             — Supplier display name
//    performedBy          — User who received the goods
//
//  Public API:
//    recordEntry(data)
//    getEntry(entryId)
//    getEntriesByProduct(productId)
//    getAllEntries()
// ============================================================

var InventoryTimelineService = (function () {
  'use strict';

  var COLLECTION = 'inventory_timeline';

  // ── Helpers ─────────────────────────────────────────────

  function _generateId() {
    return 'tl_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
  }

  function _timestamp() {
    return new Date().toISOString();
  }

  /**
   * Check whether an entry already exists for a source key.
   *
   * @param {string} sourceKey — Unique business key for an entry
   * @returns {boolean} True if a duplicate already exists
   */
  function _entryExistsBySourceKey(sourceKey) {
    if (!sourceKey) return false;
    var results = DBAdapter.query(COLLECTION, {
      where: [['sourceKey', '==', sourceKey]]
    });
    return results.length > 0;
  }

  // ── Record ──────────────────────────────────────────────

  /**
   * Record a new immutable inventory timeline entry.
   *
   * Deduplication: if `sourceKey` already exists the entry is NOT
   * written again — the existing entry is returned instead.
   *
   * @param {Object} data — Timeline entry data
   * @param {string} data.productId — Product ID (required)
   * @param {string} data.movementType — Movement type label (required)
   * @param {string} data.referenceType — Reference type label (required)
   * @param {string} data.referenceNumber — Primary reference number (required)
   * @param {number} data.quantityChange — Signed quantity delta (required)
   * @param {number} data.previousStock — Stock before (required)
   * @param {number} data.newStock — Stock after (required)
   * @param {string} [data.sourceKey] — Unique key used for dedup
   * @returns {Object} {success, entry, duplicate, error}
   */
  function recordEntry(data) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    if (!data || !data.productId) {
      return { success: false, error: 'productId is required' };
    }
    if (!data.movementType) {
      return { success: false, error: 'movementType is required' };
    }
    if (!data.referenceType) {
      return { success: false, error: 'referenceType is required' };
    }
    if (!data.referenceNumber) {
      return { success: false, error: 'referenceNumber is required' };
    }
    if (typeof data.quantityChange !== 'number' || !isFinite(data.quantityChange)) {
      return { success: false, error: 'quantityChange must be a finite number' };
    }
    if (typeof data.previousStock !== 'number' || !isFinite(data.previousStock)) {
      return { success: false, error: 'previousStock must be a finite number' };
    }
    if (typeof data.newStock !== 'number' || !isFinite(data.newStock)) {
      return { success: false, error: 'newStock must be a finite number' };
    }

    if (data.sourceKey && _entryExistsBySourceKey(data.sourceKey)) {
      var existing = DBAdapter.query(COLLECTION, {
        where: [['sourceKey', '==', data.sourceKey]]
      })[0];
      return { success: false, duplicate: true, entry: existing || null };
    }

    var entry = {
      id: data.id || _generateId(),
      sourceKey: data.sourceKey || null,
      productId: data.productId,
      productName: data.productName || null,
      createdAt: data.createdAt || _timestamp(),
      movementType: data.movementType,
      quantityChange: data.quantityChange,
      previousStock: data.previousStock,
      newStock: data.newStock,
      referenceType: data.referenceType,
      referenceNumber: data.referenceNumber,
      purchaseOrderNumber: data.purchaseOrderNumber || null,
      goodsReceiptNumber: data.goodsReceiptNumber || null,
      supplier: data.supplier || null,
      performedBy: data.performedBy || 'System'
    };

    var written = DBAdapter.write(COLLECTION, entry.id, entry);
    return { success: true, entry: written, duplicate: false };
  }

  // ── Read APIs ───────────────────────────────────────────

  /**
   * Get a single timeline entry by ID.
   *
   * @param {string} entryId — Timeline entry ID
   * @returns {Object|null} Entry or null
   */
  function getEntry(entryId) {
    if (!entryId) return null;
    var results = DBAdapter.query(COLLECTION, {
      where: [['id', '==', entryId]]
    });
    return results[0] || null;
  }

  /**
   * Get all timeline entries for a product, newest first.
   *
   * @param {string} productId — Product ID
   * @returns {Array<Object>} Entries sorted by createdAt desc
   */
  function getEntriesByProduct(productId) {
    if (!productId) return [];
    var results = DBAdapter.query(COLLECTION, {
      where: [['productId', '==', productId]]
    });
    results.sort(function (a, b) {
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
    return results;
  }

  /**
   * Get all timeline entries, newest first.
   *
   * @returns {Array<Object>} Entries sorted by createdAt desc
   */
  function getAllEntries() {
    var results = DBAdapter.query(COLLECTION, {});
    results.sort(function (a, b) {
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
    return results;
  }

  // ── Public API ──────────────────────────────────────────

  return {
    recordEntry: recordEntry,
    getEntry: getEntry,
    getEntriesByProduct: getEntriesByProduct,
    getAllEntries: getAllEntries
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = InventoryTimelineService;
}
