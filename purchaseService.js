// ============================================================
//  PURCHASESERVICE.JS  —  Purchase Domain Service (Phase 1)
//  DORMANT — prepared for future purchasing module (Phase 5).
//  Data models defined. CRUD operations ready.
//  No UI integration. No workflow active.
// ============================================================

const PurchaseService = (function () {
  // ── CONFIG ────────────────────────────────────────────────
  const COLLECTION = 'purchases';
  const ITEMS_COLLECTION = 'purchaseItems';

  // ── CRUD: Purchase Headers ────────────────────────────────

  function createPurchase(data) {
    data = data || {};
    const purchase = Schema.Purchase({
      id: 'pur_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
      storeId: data.storeId || 'store_001',
      supplierId: data.supplierId || null,
      invoiceNumber: data.invoiceNumber || null,
      purchaseDate: data.purchaseDate || new Date().toISOString(),
      status: data.status || 'draft',
      totalAmount: 0,
      totalItems: 0,
      notes: data.notes || '',
      createdBy: data.createdBy || null
    });

    DBAdapter.write(COLLECTION, purchase.id, purchase);
    return purchase;
  }

  function getPurchase(id) {
    return DBAdapter.read(COLLECTION, id);
  }

  function getPurchases(filters) {
    filters = filters || {};
    const queryFilters = {};
    if (filters.supplierId) {
      queryFilters.where = queryFilters.where || [];
      queryFilters.where.push(['supplierId', '==', filters.supplierId]);
    }
    if (filters.status) {
      queryFilters.where = queryFilters.where || [];
      queryFilters.where.push(['status', '==', filters.status]);
    }
    if (filters.storeId) {
      queryFilters.where = queryFilters.where || [];
      queryFilters.where.push(['storeId', '==', filters.storeId]);
    }
    queryFilters.orderBy = ['purchaseDate', 'desc'];

    return DBAdapter.query(COLLECTION, queryFilters);
  }

  function updatePurchase(id, updates) {
    const existing = getPurchase(id);
    if (!existing) return null;

    const updated = {
      ...existing,
      ...updates,
      updatedAt: new Date().toISOString()
    };

    DBAdapter.write(COLLECTION, id, updated);
    return updated;
  }

  function deletePurchase(id) {
    return updatePurchase(id, { status: 'cancelled' });
  }

  // ── CRUD: Purchase Items ──────────────────────────────────

  function addPurchaseItem(purchaseId, itemData) {
    itemData = itemData || {};
    const item = Schema.PurchaseItem({
      id: 'pi_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
      purchaseId: purchaseId,
      productId: itemData.productId,
      variantId: itemData.variantId || null,
      quantity: itemData.quantity || 0,
      unit: itemData.unit || 'piece',
      unitPrice: itemData.unitPrice || 0,
      totalPrice: (itemData.quantity || 0) * (itemData.unitPrice || 0),
      batchNumber: itemData.batchNumber || null,
      expiryDate: itemData.expiryDate || null,
      receivedQuantity: 0,
      receivedAt: null
    });

    DBAdapter.write(ITEMS_COLLECTION, item.id, item);
    _recalculatePurchaseTotals(purchaseId);
    return item;
  }

  function getPurchaseItems(purchaseId) {
    return DBAdapter.query(ITEMS_COLLECTION, {
      where: [['purchaseId', '==', purchaseId]]
    });
  }

  function updatePurchaseItem(id, updates) {
    const existing = DBAdapter.read(ITEMS_COLLECTION, id);
    if (!existing) return null;

    const updated = {
      ...existing,
      ...updates,
      totalPrice: (updates.quantity || existing.quantity) * (updates.unitPrice || existing.unitPrice)
    };

    DBAdapter.write(ITEMS_COLLECTION, id, updated);
    _recalculatePurchaseTotals(existing.purchaseId);
    return updated;
  }

  function removePurchaseItem(id) {
    const existing = DBAdapter.read(ITEMS_COLLECTION, id);
    if (!existing) return false;

    DBAdapter.remove(ITEMS_COLLECTION, id);
    _recalculatePurchaseTotals(existing.purchaseId);
    return true;
  }

  // ── RECEIVING / GRN ─────────────────────────────────────

  function receiveItems(purchaseId, receivedItems) {
    const purchase = getPurchase(purchaseId);
    if (!purchase) return { success: false, error: 'Purchase not found' };

    for (const rec of receivedItems) {
      const item = DBAdapter.read(ITEMS_COLLECTION, rec.itemId);
      if (!item) continue;

      DBAdapter.write(ITEMS_COLLECTION, rec.itemId, {
        ...item,
        receivedQuantity: rec.receivedQuantity,
        receivedAt: new Date().toISOString()
      });
    }

    const items = getPurchaseItems(purchaseId);
    const allReceived = items.every(function(i) { return i.receivedQuantity >= i.quantity; });
    if (allReceived) {
      updatePurchase(purchaseId, { status: 'received' });
    }

    return { success: true };
  }

  // ── INTERNAL ──────────────────────────────────────────────

  function _recalculatePurchaseTotals(purchaseId) {
    const items = getPurchaseItems(purchaseId);
    const totalAmount = items.reduce(function(sum, i) { return sum + (i.totalPrice || 0); }, 0);
    const totalItems = items.length;
    updatePurchase(purchaseId, { totalAmount: totalAmount, totalItems: totalItems });
  }

  // ── ANALYTICS ─────────────────────────────────────────────

  function getPurchaseHistory(productId, options) {
    options = options || {};
    const items = DBAdapter.query(ITEMS_COLLECTION, {
      where: [['productId', '==', productId]],
      orderBy: ['createdAt', 'desc']
    });
    if (options.limit) {
      return items.slice(0, options.limit);
    }
    return items;
  }

  function getAveragePurchasePrice(productId, variantId) {
    const items = getPurchaseHistory(productId);
    const relevant = variantId
      ? items.filter(function(i) { return i.variantId === variantId && i.receivedQuantity > 0; })
      : items.filter(function(i) { return i.receivedQuantity > 0; });

    if (!relevant.length) return null;

    const totalCost = relevant.reduce(function(sum, i) { return sum + (i.unitPrice * i.receivedQuantity); }, 0);
    const totalQty = relevant.reduce(function(sum, i) { return sum + i.receivedQuantity; }, 0);

    return totalQty > 0 ? totalCost / totalQty : null;
  }

  // ── PUBLIC API ────────────────────────────────────────────
  return {
    createPurchase,
    getPurchase,
    getPurchases,
    updatePurchase,
    deletePurchase,
    addPurchaseItem,
    getPurchaseItems,
    updatePurchaseItem,
    removePurchaseItem,
    receiveItems,
    getPurchaseHistory,
    getAveragePurchasePrice
  };
})();
