// ============================================================
//  GOODSRECEIPTSERVICE.JS  —  Goods Receipt Service
//  PUR_Task-11: Goods Receipt Foundation
//
//  Responsible for recording physical receipts of purchased goods.
//  A Goods Receipt is created when a Purchase Order's items are
//  physically received and inventory stock is increased.
//
//  Architecture: Supplier → Purchase → PurchaseItem → GoodsReceipt → InventoryBatch → Product
//
//  Business Rules:
//    - Only POs with status 'ordered' or 'partially_received' allow receiving goods.
//    - 'draft', 'cancelled', and 'received' (fully received) POs block receiving.
//    - Per item: received quantity must be 0 ≤ qty ≤ remaining quantity.
//    - Inventory increases only by the quantity actually received.
//    - A receipt record is always persisted before status transitions.
//
//  Receipt Number format: GR-YYYY-000001 (sequence restarts each year).
//
//  Public API:
//    generateReceiptNumber()
//    peekNextReceiptNumber()
//    createReceipt(data)
//    getReceipt(receiptId)
//    getReceiptsByPurchase(purchaseId)
//    getAllReceipts()
//    receiveGoods(purchaseId, quantities)
//    computeNextStatus(purchaseId)
// ============================================================

const GoodsReceiptService = (function () {
  'use strict';

  // ── Constants ─────────────────────────────────────────

  var COLLECTION = 'goods_receipts';
  var GR_PREFIX = 'GR';
  var SEPARATOR = '-';
  var NUMBER_LENGTH = 6;

  var RECEIVABLE_STATUSES = ['ordered', 'partially_received'];

  // ── Service Access ─────────────────────────────────────

  function _getPurchaseService() {
    return typeof PurchaseService !== 'undefined' ? PurchaseService : null;
  }

  function _getProductService() {
    return typeof ProductService !== 'undefined' ? ProductService : null;
  }

  function _getInventoryService() {
    return typeof InventoryService !== 'undefined' ? InventoryService : null;
  }

  function _getInventoryAdjustmentService() {
    return typeof InventoryAdjustmentService !== 'undefined' ? InventoryAdjustmentService : null;
  }

  function _getInventoryBatchService() {
    return typeof InventoryBatchService !== 'undefined' ? InventoryBatchService : null;
  }

  function _getInventoryTimelineService() {
    return typeof InventoryTimelineService !== 'undefined' ? InventoryTimelineService : null;
  }

  function _getSupplierService() {
    return typeof SupplierService !== 'undefined' ? SupplierService : null;
  }

  function _getAuditService() {
    return typeof AuditService !== 'undefined' ? AuditService : null;
  }

  function _getAuthService() {
    return typeof AuthService !== 'undefined' ? AuthService : null;
  }

  function _getErrorLogger() {
    return typeof ErrorLogger !== 'undefined' ? ErrorLogger : null;
  }

  // ── Helpers ───────────────────────────────────────────

  function _generateId() {
    return 'gr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
  }

  function _timestamp() {
    return new Date().toISOString();
  }

  /**
   * Resolve the display name of the user performing the receipt.
   *
   * @returns {string} User name/email or 'System'
   */
  function _getReceivedBy() {
    var auth = _getAuthService();
    if (auth && typeof auth.getCurrentUser === 'function') {
      var user = auth.getCurrentUser();
      if (user) {
        return user.displayName || user.email || user.uid || 'System';
      }
    }
    return 'System';
  }

  /**
   * Get purchase items for a purchase.
   *
   * @param {string} purchaseId — Purchase ID
   * @returns {Array<Object>} Purchase items
   */
  function _getPurchaseItems(purchaseId) {
    return DBAdapter.query('purchase_items', {
      where: [['purchaseId', '==', purchaseId]]
    }) || [];
  }

  /**
   * Resolve a product display name.
   *
   * @param {string} productId — Product ID
   * @returns {string} Product name or product ID
   */
  function _getProductName(productId) {
    var ps = _getProductService();
    if (ps && typeof ps.getProduct === 'function') {
      var product = ps.getProduct(productId);
      if (product && product.name) {
        return product.name;
      }
    }
    return productId;
  }

  /**
   * Resolve the display name of a supplier.
   * Falls back to the raw supplier ID when the supplier record
   * (or service) is unavailable.
   *
   * @param {string} supplierId — Supplier ID
   * @returns {string} Supplier display name
   */
  function _getSupplierName(supplierId) {
    if (!supplierId) return '—';
    var ss = _getSupplierService();
    if (ss && typeof ss.getSupplier === 'function') {
      var supplier = ss.getSupplier(supplierId);
      if (supplier && supplier.name) {
        return supplier.name;
      }
    }
    return supplierId;
  }

  /**
   * Record an immutable Inventory Timeline entry for a received item.
   * Uses the receipt + purchase references captured during the receive
   * so the entry is a permanent audit of the stock change.
   *
   * @param {Object} receipt — Created Goods Receipt record
   * @param {Object} purchase — Purchase record
   * @param {Object} item — Purchase item
   * @param {number} qtyToReceive — Quantity received
   * @param {number} before — Stock before the receipt
   * @param {number} after — Stock after the receipt
   */
  function _recordTimelineEntry(receipt, purchase, item, qtyToReceive, before, after) {
    var tls = _getInventoryTimelineService();
    if (!tls || typeof tls.recordEntry !== 'function') return;

    var purchaseNumber = purchase.purchaseNumber || purchase.id;

    tls.recordEntry({
      productId: item.productId,
      productName: _getProductName(item.productId),
      movementType: 'Goods Receipt',
      quantityChange: qtyToReceive,
      previousStock: before,
      newStock: after,
      referenceType: 'Purchase Order',
      referenceNumber: purchaseNumber,
      purchaseOrderNumber: purchaseNumber,
      goodsReceiptNumber: receipt.receiptNumber,
      supplier: _getSupplierName(purchase.supplierId),
      performedBy: receipt.receivedBy || _getReceivedBy(),
      sourceKey: receipt.id + ':' + item.id
    });
  }

  // ── Receipt Numbering ─────────────────────────────────

  function _getCurrentYear() {
    return new Date().getFullYear().toString();
  }

  function _formatSequence(num) {
    var str = num.toString();
    while (str.length < NUMBER_LENGTH) {
      str = '0' + str;
    }
    return str;
  }

  function _buildNumber(year, sequence) {
    return GR_PREFIX + SEPARATOR + year + SEPARATOR + _formatSequence(sequence);
  }

  /**
   * Get the highest receipt sequence for a given year.
   *
   * @param {string} year — Year (e.g., '2026')
   * @returns {number} Highest sequence number (0 if none)
   */
  function _getHighestSequence(year) {
    var all = DBAdapter.query(COLLECTION, {});
    var highest = 0;
    var prefix = GR_PREFIX + SEPARATOR + year + SEPARATOR;

    for (var i = 0; i < all.length; i++) {
      var num = all[i].receiptNumber;
      if (num && typeof num === 'string' && num.indexOf(prefix) === 0) {
        var seq = parseInt(num.substring(prefix.length), 10);
        if (!isNaN(seq) && seq > highest) {
          highest = seq;
        }
      }
    }

    return highest;
  }

  /**
   * Check if a receipt number already exists.
   *
   * @param {string} receiptNumber — Receipt number to check
   * @returns {boolean} True if exists
   */
  function _receiptNumberExists(receiptNumber) {
    var all = DBAdapter.query(COLLECTION, {});
    for (var i = 0; i < all.length; i++) {
      if (all[i].receiptNumber === receiptNumber) {
        return true;
      }
    }
    return false;
  }

  /**
   * Generate a unique receipt number.
   * Format: GR-YYYY-000001
   *
   * @returns {string} Generated receipt number
   */
  function generateReceiptNumber() {
    var year = _getCurrentYear();
    var sequence = _getHighestSequence(year) + 1;
    var receiptNumber = _buildNumber(year, sequence);

    while (_receiptNumberExists(receiptNumber)) {
      sequence++;
      receiptNumber = _buildNumber(year, sequence);
    }

    return receiptNumber;
  }

  /**
   * Peek at the next receipt number without generating it.
   *
   * @returns {string} Next receipt number
   */
  function peekNextReceiptNumber() {
    var year = _getCurrentYear();
    var sequence = _getHighestSequence(year) + 1;
    return _buildNumber(year, sequence);
  }

  // ── Validation ────────────────────────────────────────

  /**
   * Validate that a purchase is in a receivable state.
   *
   * @param {Object} purchase — Purchase record
   * @returns {Object} Validation result {valid, error}
   */
  function _validateReceivableStatus(purchase) {
    if (RECEIVABLE_STATUSES.indexOf(purchase.status) === -1) {
      return {
        valid: false,
        error: 'Goods can only be received for Ordered or Partially Received purchase orders.'
      };
    }
    return { valid: true };
  }

  /**
   * Validate received quantities against purchase items.
   *
   * @param {Array<Object>} items — Purchase items
   * @param {Object} quantities — Map of itemId → quantity to receive
   * @returns {Object} Validation result {valid, error, updates}
   */
  function _validateQuantities(items, quantities) {
    var updates = [];
    var totalToReceive = 0;
    var totalOrdered = 0;

    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var qty = quantities && quantities[item.id] !== undefined
        ? parseInt(quantities[item.id], 10) || 0
        : 0;

      var ordered = item.orderedQuantity || 0;
      var previouslyReceived = item.receivedQuantity || 0;
      var remaining = Math.max(0, ordered - previouslyReceived);
      totalOrdered += ordered;

      if (isNaN(qty) || qty < 0) {
        return {
          valid: false,
          error: 'Quantity to receive must be a non-negative number.'
        };
      }

      if (qty > remaining) {
        return {
          valid: false,
          error: 'Quantity to receive (' + qty + ') exceeds remaining quantity (' + remaining + ') for item ' + item.productId + '.'
        };
      }

      totalToReceive += qty;

      updates.push({
        item: item,
        ordered: ordered,
        previouslyReceived: previouslyReceived,
        remaining: remaining,
        qtyToReceive: qty
      });
    }

    if (updates.length === 0) {
      return {
        valid: false,
        error: 'No items found to receive.'
      };
    }

    if (totalToReceive <= 0) {
      return {
        valid: false,
        error: 'Please specify a positive quantity to receive for at least one item.'
      };
    }

    return { valid: true, updates: updates, totalToReceive: totalToReceive };
  }

  /**
   * Compute the next purchase status based on received quantities.
   *
   * @param {string} purchaseId — Purchase ID
   * @returns {Object} {status, allReceived, anyReceived}
   */
  function computeNextStatus(purchaseId) {
    var items = _getPurchaseItems(purchaseId);
    var allReceived = items.length > 0;
    var anyReceived = false;

    for (var i = 0; i < items.length; i++) {
      var rec = items[i].receivedQuantity || 0;
      var ord = items[i].orderedQuantity || 0;
      if (rec < ord) {
        allReceived = false;
      }
      if (rec > 0) {
        anyReceived = true;
      }
    }

    var status = allReceived ? 'received' : (anyReceived ? 'partially_received' : null);
    return { status: status, allReceived: allReceived, anyReceived: anyReceived };
  }

  // ── Inventory Updates ─────────────────────────────────

  /**
   * Ensure an inventory record exists for a product.
   *
   * @param {string} productId — Product ID
   * @returns {Object|null} Inventory record or null
   */
  function _ensureInventory(productId) {
    var is = _getInventoryService();
    if (!is) return null;

    var inv = is.getInventory(productId);
    if (inv) return inv;

    try {
      is.createInventory({
        productId: productId,
        currentStock: 0,
        availableStock: 0,
        minimumStock: 5
      });
      return is.getInventory(productId);
    } catch (e) {
      var el = _getErrorLogger();
      if (el) el.warning('Failed to create inventory during goods receipt', { module: 'GoodsReceiptService', productId: productId, stack: e.stack });
      return null;
    }
  }

  /**
   * Increase inventory stock for a product.
   *
   * @param {string} productId — Product ID
   * @param {number} quantity — Quantity received
   * @returns {Object} {before, after} stock values
   */
  function _increaseInventory(productId, quantity) {
    var before = 0;
    var after = quantity;

    var inv = _ensureInventory(productId);
    if (inv) {
      before = inv.currentStock || 0;
    }

    var adj = _getInventoryAdjustmentService();
    if (adj && typeof adj.increaseStock === 'function') {
      var result = adj.increaseStock(productId, quantity);
      if (result && result.success === false) {
        var el = _getErrorLogger();
        if (el) el.warning('InventoryAdjustmentService.increaseStock failed', { module: 'GoodsReceiptService', productId: productId, error: result.error });
      }
    } else if (inv) {
      var is = _getInventoryService();
      if (is && typeof is.updateInventory === 'function') {
        is.updateInventory(productId, {
          currentStock: (inv.currentStock || 0) + quantity,
          availableStock: (inv.availableStock || 0) + quantity
        });
      }
    }

    var updated = _getInventoryService();
    after = updated ? ((updated.getInventory(productId) || {}).currentStock || 0) : (before + quantity);

    return { before: before, after: after };
  }

  /**
   * Create an inventory batch for a received item.
   *
   * @param {Object} purchase — Purchase record
   * @param {Object} item — Purchase item
   * @param {number} quantity — Quantity received
   * @returns {Object|null} Created batch or null
   */
  function _createInventoryBatch(purchase, item, quantity) {
    var ibs = _getInventoryBatchService();
    if (!ibs || typeof ibs.createBatch !== 'function') return null;

    var inv = _getInventoryService();
    var inventoryId = inv ? (inv.getInventory(item.productId) || {}).id : null;

    return ibs.createBatch({
      productId: item.productId,
      inventoryId: inventoryId || ('inv_' + item.productId),
      batchNumber: purchase.purchaseNumber || purchase.id,
      quantity: quantity,
      unitCost: item.unitCost || 0,
      receivedDate: _timestamp(),
      notes: 'Received from ' + (purchase.supplierId || 'Supplier') + ' via PO ' + (purchase.purchaseNumber || purchase.id)
    });
  }

  // ── Audit ─────────────────────────────────────────────

  /**
   * Audit a stock movement for a received item.
   *
   * @param {Object} purchase — Purchase record
   * @param {Object} item — Purchase item
   * @param {number} quantity — Quantity received
   * @param {number} before — Previous stock
   * @param {number} after — New stock
   */
  function _auditStockMovement(purchase, item, quantity, before, after) {
    var audit = _getAuditService();
    if (!audit || typeof audit.logStockMovement !== 'function') return;

    audit.logStockMovement(
      item.productId,
      'purchase',
      before,
      after,
      {
        reference: purchase.purchaseNumber || purchase.id,
        qtyReceived: quantity,
        performedBy: _getReceivedBy()
      }
    );
  }

  /**
   * Audit a purchase status transition.
   *
   * @param {Object} purchase — Purchase record
   * @param {string} previousStatus — Previous status
   * @param {string} newStatus — New status
   * @param {string} receiptNumber — Receipt number
   */
  function _auditStatusTransition(purchase, previousStatus, newStatus, receiptNumber) {
    var audit = _getAuditService();
    if (!audit || typeof audit.logPurchase !== 'function') return;

    audit.logPurchase(purchase.id, {
      before: { status: previousStatus },
      after: { status: newStatus },
      metadata: {
        purchaseNumber: purchase.purchaseNumber || purchase.id,
        receiptNumber: receiptNumber,
        action: 'goods_received'
      }
    });
  }

  // ── Receipt Persistence ───────────────────────────────

  /**
   * Create a Goods Receipt record.
   * Low-level CRUD — does not touch inventory or purchase state.
   *
   * @param {Object} data — Receipt data
   * @param {string} data.purchaseId — Purchase ID (required)
   * @param {string} [data.receiptNumber] — Receipt number (auto-generated if omitted)
   * @param {Array<Object>} data.items — Received items (required)
   * @returns {Object|null} Created receipt or null
   */
  function createReceipt(data) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    if (!data || !data.purchaseId) {
      var el = _getErrorLogger();
      if (el) el.warning('Goods receipt validation failed', { module: 'GoodsReceiptService', error: 'purchaseId is required' });
      return null;
    }

    if (!data.items || !Array.isArray(data.items) || data.items.length === 0) {
      var el2 = _getErrorLogger();
      if (el2) el2.warning('Goods receipt validation failed', { module: 'GoodsReceiptService', error: 'items is required' });
      return null;
    }

    var ps = _getPurchaseService();
    var purchase = ps && typeof ps.getPurchase === 'function' ? ps.getPurchase(data.purchaseId) : null;

    var totalQuantity = 0;
    var totalValue = 0;
    data.items.forEach(function (item) {
      totalQuantity += item.receivedQuantity || 0;
      totalValue += ((item.unitCost || 0) * (item.receivedQuantity || 0));
    });

    var receipt = {
      id: data.id || _generateId(),
      receiptNumber: data.receiptNumber || generateReceiptNumber(),
      purchaseId: data.purchaseId,
      purchaseNumber: data.purchaseNumber || (purchase ? (purchase.purchaseNumber || purchase.id) : data.purchaseId),
      supplierId: data.supplierId || (purchase ? purchase.supplierId : null),
      receiptDate: data.receiptDate || _timestamp(),
      receivedBy: data.receivedBy || _getReceivedBy(),
      items: data.items,
      totalItems: data.items.length,
      totalQuantity: totalQuantity,
      totalValue: totalValue,
      notes: data.notes || '',
      createdAt: data.createdAt || _timestamp(),
      updatedAt: data.updatedAt || _timestamp()
    };

    return DBAdapter.write(COLLECTION, receipt.id, receipt);
  }

  // ── Read APIs ─────────────────────────────────────────

  /**
   * Get a receipt by ID.
   *
   * @param {string} receiptId — Receipt ID
   * @returns {Object|null} Receipt record or null
   */
  function getReceipt(receiptId) {
    if (!receiptId) return null;
    var results = DBAdapter.query(COLLECTION, {
      where: [['id', '==', receiptId]]
    });
    return results[0] || null;
  }

  /**
   * Get a receipt by its receipt number (e.g. 'GR-2026-000001').
   * Falls back to matching the receipt ID.
   *
   * @param {string} receiptNumber — Receipt number
   * @returns {Object|null} Receipt record or null
   */
  function getReceiptByNumber(receiptNumber) {
    if (!receiptNumber) return null;
    var results = DBAdapter.query(COLLECTION, {
      where: [['receiptNumber', '==', receiptNumber]]
    });
    if (results.length > 0) return results[0];
    return getReceipt(receiptNumber);
  }

  /**
   * Get all receipts for a purchase, newest first.
   * Matches on purchaseId first, with a fallback to the purchaseNumber
   * field for legacy receipts keyed by PO number.
   *
   * @param {string} purchaseId — Purchase ID (or legacy PO number)
   * @returns {Array<Object>} Receipt records
   */
  function getReceiptsByPurchase(purchaseId) {
    if (!purchaseId) return [];
    var results = DBAdapter.query(COLLECTION, {
      where: [['purchaseId', '==', purchaseId]]
    });
    if (results.length === 0) {
      results = DBAdapter.query(COLLECTION, {
        where: [['purchaseNumber', '==', purchaseId]]
      });
    }
    results.sort(function (a, b) {
      return new Date(b.receiptDate || 0) - new Date(a.receiptDate || 0);
    });
    return results;
  }

  /**
   * Get all receipts, newest first.
   *
   * @returns {Array<Object>} All receipt records
   */
  function getAllReceipts() {
    var results = DBAdapter.query(COLLECTION, {});
    results.sort(function (a, b) {
      return new Date(b.receiptDate || 0) - new Date(a.receiptDate || 0);
    });
    return results;
  }

  // ── Status Application ────────────────────────────────

  /**
   * Apply a purchase status transition.
   * Uses PurchaseStatusService when the transition is supported;
   * falls back to PurchaseService for statuses outside its map (e.g. 'ordered').
   *
   * @param {Object} purchase — Purchase record
   * @param {string} newStatus — New status
   * @returns {Object|null} Updated purchase or null
   */
  function _applyPurchaseStatus(purchase, newStatus) {
    if (typeof PurchaseStatusService !== 'undefined' && typeof PurchaseStatusService.updateStatus === 'function') {
      var result = PurchaseStatusService.updateStatus(purchase.id, newStatus);
      if (result && result.success) {
        return result.purchase || null;
      }
    }

    var ps = _getPurchaseService();
    if (!ps || typeof ps.updatePurchase !== 'function') return null;

    var updateData = { status: newStatus };
    if (newStatus === 'received') {
      updateData.receivedDate = _timestamp();
    }

    return ps.updatePurchase(purchase.id, updateData);
  }

  // ── Main Business Operation ───────────────────────────

  /**
   * Receive goods for a purchase order.
   * Validates status and quantities, updates purchase items, increases
   * inventory, creates inventory batches, persists a Goods Receipt record,
   * and transitions the purchase status.
   *
   * @param {string} purchaseId — Purchase ID
   * @param {Object} quantities — Map of purchaseItemId → quantity to receive
   * @returns {Object} {success, receipt, purchase, previousStatus, newStatus, error}
   */
  function receiveGoods(purchaseId, quantities) {
    var ps = _getPurchaseService();
    if (!ps) {
      return { success: false, error: 'PurchaseService not available' };
    }

    var purchase = ps.getPurchase(purchaseId);
    if (!purchase) {
      return { success: false, error: 'Purchase not found' };
    }

    // Business rule: only ordered / partially_received POs are receivable.
    var statusCheck = _validateReceivableStatus(purchase);
    if (!statusCheck.valid) {
      return { success: false, error: statusCheck.error };
    }

    var items = _getPurchaseItems(purchaseId);

    // Validate received quantities.
    var qtyCheck = _validateQuantities(items, quantities || {});
    if (!qtyCheck.valid) {
      return { success: false, error: qtyCheck.error };
    }

    var receiptItems = [];
    var updatedItems = [];
    var timelineItems = [];

    qtyCheck.updates.forEach(function (up) {
      var item = up.item;
      var qtyToReceive = up.qtyToReceive;

      if (qtyToReceive > 0) {
        // A. Update inventory (increases only by received quantity).
        var movement = _increaseInventory(item.productId, qtyToReceive);
        _auditStockMovement(purchase, item, qtyToReceive, movement.before, movement.after);

        // B. Create inventory batch per receipt.
        _createInventoryBatch(purchase, item, qtyToReceive);

        // Capture stock change for the immutable timeline entry (recorded after receipt persists).
        timelineItems.push({
          item: item,
          qtyToReceive: qtyToReceive,
          before: movement.before,
          after: movement.after
        });
      }

      // C. Update purchase item quantities.
      item.receivedQuantity = (item.receivedQuantity || 0) + qtyToReceive;
      item.remainingQuantity = Math.max(0, (item.orderedQuantity || 0) - item.receivedQuantity);
      item.updatedAt = _timestamp();
      DBAdapter.write('purchase_items', item.id, item);
      updatedItems.push(item);

      receiptItems.push({
        itemId: item.id,
        productId: item.productId,
        productName: _getProductName(item.productId),
        unitCost: item.unitCost || 0,
        orderedQuantity: item.orderedQuantity || 0,
        receivedQuantity: qtyToReceive,
        previouslyReceived: up.previouslyReceived,
        remainingQuantity: item.remainingQuantity
      });
    });

    // D. Persist Goods Receipt record.
    var receipt = createReceipt({
      purchaseId: purchaseId,
      purchaseNumber: purchase.purchaseNumber || purchase.id,
      supplierId: purchase.supplierId || null,
      items: receiptItems,
      receivedBy: _getReceivedBy()
    });

    if (!receipt) {
      return { success: false, error: 'Failed to create goods receipt record' };
    }

    // D2. Record an immutable Inventory Timeline entry per received item.
    timelineItems.forEach(function (ti) {
      _recordTimelineEntry(receipt, purchase, ti.item, ti.qtyToReceive, ti.before, ti.after);
    });

    // E. Compute and apply the next purchase status.
    var previousStatus = purchase.status;
    var computed = computeNextStatus(purchaseId);
    var updatedPurchase = null;

    if (computed.status && computed.status !== previousStatus) {
      updatedPurchase = _applyPurchaseStatus(purchase, computed.status);
      _auditStatusTransition(purchase, previousStatus, computed.status, receipt.receiptNumber);
    }

    return {
      success: true,
      receipt: receipt,
      purchase: updatedPurchase,
      previousStatus: previousStatus,
      newStatus: computed.status,
      allReceived: computed.allReceived,
      totalQuantity: receipt.totalQuantity
    };
  }

  // ── Public API ────────────────────────────────────────

  return {
    // Numbering
    generateReceiptNumber: generateReceiptNumber,
    peekNextReceiptNumber: peekNextReceiptNumber,

    // Receipt CRUD
    createReceipt: createReceipt,
    getReceipt: getReceipt,
    getReceiptByNumber: getReceiptByNumber,
    getReceiptsByPurchase: getReceiptsByPurchase,
    getAllReceipts: getAllReceipts,

    // Business operation
    receiveGoods: receiveGoods,
    computeNextStatus: computeNextStatus,

    // Constants
    RECEIVABLE_STATUSES: RECEIVABLE_STATUSES
  };
})();
