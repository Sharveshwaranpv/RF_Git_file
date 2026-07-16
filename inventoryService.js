// ============================================================
//  INVENTORYSERVICE.JS  —  Inventory Domain Service (Phase 1)
//  Inventory owns stock. Products never own stock.
//
//  Stock API:
//    getInventory(productId, variantId)
//    updateInventory(productId, data)
//    adjustInventory(productId, delta, reason)
//    damageInventory(productId, qty)
//    reserveStock(productId, qty, orderId)
//    releaseStock(productId, qty, orderId)
//    getLowStock(threshold)
//    getAll()
//
//  Batch API (Priority 7 — Purchase Cost History):
//    receiveBatch(data)          — creates InventoryBatch, updates Inventory summary
//    consumeStock(productId, qty) — FIFO batch depletion
//    getBatches(productId)        — all batches for a product
//    getAverageCost(productId)    — weighted average cost from active batches
//    getFIFOCost(productId, qty)  — total cost for qty using FIFO
//
//  DORMANT — data layer only, no UI integration yet.
// ============================================================

const InventoryService = (function () {
  const COLLECTION = 'inventory';
  const BATCHES_COLLECTION = 'inventoryBatches';
  const MOVEMENTS_COLLECTION = 'inventoryMovements';

  // ── MOVEMENT TYPES (for audit trail) ────────────────────
  const MOVEMENT_TYPES = {
    OPENING:   'opening',
    PURCHASE:  'purchase',
    SALE:      'sale',
    ADJUSTMENT:'adjustment',
    RETURN:    'return',
    DAMAGE:    'damage',
  };

  // ── GET ────────────────────────────────────────────────

  function getInventory(productId, variantId) {
    const results = DBAdapter.query(COLLECTION, {
      where: [
        ['productId', '==', productId],
        ['variantId', '==', variantId || null],
      ]
    });
    return results[0] || null;
  }

  function getAll() {
    return DBAdapter.query(COLLECTION, {});
  }

  // ── UPDATE (set arbitrary fields) ──────────────────────

  function updateInventory(productId, data, variantId) {
    const inv = getInventory(productId, variantId);
    if (!inv) {
      // Auto-create if missing
      const newInv = Schema.Inventory({
        id: 'inv_' + productId + '_' + (variantId || 'null'),
        storeId: 'store_001',
        productId: productId,
        variantId: variantId || null,
        ...data
      });
      return DBAdapter.write(COLLECTION, newInv.id, newInv);
    }
    const updated = { ...inv, ...data, updatedAt: new Date().toISOString() };
    return DBAdapter.write(COLLECTION, inv.id, updated);
  }

  // ── ADJUST (increment/decrement with reason) ───────────

  function adjustInventory(productId, delta, reason, variantId) {
    const inv = getInventory(productId, variantId);
    const qty = parseInt(delta) || 0;
    if (!inv && qty <= 0) return null;

    if (!inv) {
      // Creating new record with opening stock
      const newInv = Schema.Inventory({
        id: 'inv_' + productId + '_' + (variantId || 'null'),
        storeId: 'store_001',
        productId: productId,
        variantId: variantId || null,
        currentStock: Math.max(0, qty),
        availableStock: Math.max(0, qty),
      });
      const saved = DBAdapter.write(COLLECTION, newInv.id, newInv);
      _recordMovement({
        type: MOVEMENT_TYPES.OPENING,
        productId, variantId, quantity: qty, notes: reason || 'Opening stock'
      });
      return saved;
    }

    const newStock = Math.max(0, inv.currentStock + qty);
    const newDamaged = inv.damagedStock || 0;
    const updated = DBAdapter.write(COLLECTION, inv.id, {
      ...inv,
      currentStock: newStock,
      availableStock: Math.max(0, newStock - Math.max(0, inv.reservedStock)),
      lastMovementAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    _recordMovement({
      type: MOVEMENT_TYPES.ADJUSTMENT,
      productId, variantId, quantity: qty, notes: reason || 'Manual adjustment'
    });

    return updated;
  }

  // ── DAMAGE (move stock to damaged) ─────────────────────

  function damageInventory(productId, qty, variantId) {
    const inv = getInventory(productId, variantId);
    if (!inv) return null;
    const q = Math.max(0, parseInt(qty) || 0);
    if (q > inv.availableStock) return { success: false, error: 'Insufficient available stock' };

    const updated = DBAdapter.write(COLLECTION, inv.id, {
      ...inv,
      currentStock: Math.max(0, inv.currentStock - q),
      damagedStock: (inv.damagedStock || 0) + q,
      availableStock: Math.max(0, inv.currentStock - q - Math.max(0, inv.reservedStock)),
      lastMovementAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    _recordMovement({
      type: MOVEMENT_TYPES.DAMAGE,
      productId, variantId, quantity: -q, notes: 'Damaged stock'
    });

    return updated;
  }

  // ── RESERVE / RELEASE ─────────────────────────────────

  function reserveStock(productId, qty, orderId, variantId) {
    const inv = getInventory(productId, variantId);
    if (!inv) return { success: false, error: 'No inventory record' };
    const q = parseInt(qty) || 0;
    if (inv.availableStock < q) {
      return { success: false, error: 'Insufficient stock', available: inv.availableStock };
    }
    const updated = DBAdapter.write(COLLECTION, inv.id, {
      ...inv,
      reservedStock: inv.reservedStock + q,
      availableStock: inv.availableStock - q,
      updatedAt: new Date().toISOString()
    });
    return { success: true, inventory: updated };
  }

  function releaseStock(productId, qty, orderId, variantId) {
    const inv = getInventory(productId, variantId);
    if (!inv) return { success: false, error: 'No inventory record' };
    const q = parseInt(qty) || 0;
    const updated = DBAdapter.write(COLLECTION, inv.id, {
      ...inv,
      reservedStock: Math.max(0, inv.reservedStock - q),
      availableStock: inv.currentStock - Math.max(0, inv.reservedStock - q),
      updatedAt: new Date().toISOString()
    });
    return { success: true, inventory: updated };
  }

  // ── LOW STOCK ─────────────────────────────────────────

  function getLowStock(threshold) {
    const all = getAll();
    const t = parseInt(threshold) || 10;
    return all.filter(inv => {
      const stock = inv.availableStock != null ? inv.availableStock : inv.currentStock;
      return stock <= (inv.minimumStock || t);
    });
  }

  // ── MOVEMENTS (audit trail) ────────────────────────────

  function _recordMovement(m) {
    const doc = {
      id: 'mov_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
      type: m.type || MOVEMENT_TYPES.ADJUSTMENT,
      productId: m.productId,
      variantId: m.variantId || null,
      quantity: m.quantity,
      referenceId: m.referenceId || null,
      notes: m.notes || '',
      createdAt: new Date().toISOString()
    };
    DBAdapter.write(MOVEMENTS_COLLECTION, doc.id, doc);
  }

  function getMovements(productId, limit) {
    let results = DBAdapter.query(MOVEMENTS_COLLECTION, {
      where: [['productId', '==', productId]],
      orderBy: ['createdAt', 'desc']
    });
    if (limit) results = results.slice(0, limit);
    return results;
  }

  // ═══════════════════════════════════════════════════════════
  //  BATCH API  —  Purchase Cost History (Priority 7)
  //  Each batch remembers its purchase cost.
  //  Enables FIFO, Average Cost, or Manual Cost without redesign.
  // ═══════════════════════════════════════════════════════════

  // ── RECEIVE BATCH ──────────────────────────────────────
  // Creates an InventoryBatch and updates the Inventory summary.

  function receiveBatch(data) {
    const qty = parseInt(data.quantityReceived) || 0;
    if (qty <= 0) return { success: false, error: 'Quantity must be > 0' };

    const batch = Schema.InventoryBatch({
      id: 'bat_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
      productId: data.productId,
      variantId: data.variantId || null,
      supplierId: data.supplierId || null,
      purchaseId: data.purchaseId || null,
      purchaseItemId: data.purchaseItemId || null,
      batchNumber: data.batchNumber || null,
      quantityReceived: qty,
      remainingQty: qty,
      costPrice: parseFloat(data.costPrice) || 0,
      unit: data.unit || 'piece',
      receivedAt: data.receivedAt || new Date().toISOString(),
      expiryDate: data.expiryDate || null,
      locationId: data.locationId || null,
      status: 'active'
    });

    DBAdapter.write(BATCHES_COLLECTION, batch.id, batch);

    // Update Inventory summary
    _syncInventoryFromBatches(batch.productId, batch.variantId);

    _recordMovement({
      type: MOVEMENT_TYPES.PURCHASE,
      productId: batch.productId,
      variantId: batch.variantId,
      quantity: qty,
      referenceId: batch.id,
      notes: 'Received batch' + (batch.batchNumber ? ' #' + batch.batchNumber : '')
    });

    return { success: true, batch: batch };
  }

  // ── CONSUME STOCK (FIFO) ──────────────────────────────
  // Depletes oldest batches first. Returns total cost consumed.

  function consumeStock(productId, qty, variantId) {
    const batches = _getActiveBatches(productId, variantId);
    let remaining = parseInt(qty) || 0;
    let totalCost = 0;
    const consumed = [];

    for (const batch of batches) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, batch.remainingQty);
      batch.remainingQty -= take;
      remaining -= take;
      totalCost += take * batch.costPrice;

      DBAdapter.write(BATCHES_COLLECTION, batch.id, {
        ...batch,
        remainingQty: batch.remainingQty,
        status: batch.remainingQty <= 0 ? 'depleted' : 'active',
        updatedAt: new Date().toISOString()
      });

      consumed.push({ batchId: batch.id, qty: take, costPrice: batch.costPrice });
    }

    // Update Inventory summary
    _syncInventoryFromBatches(productId, variantId);

    if (consumed.length > 0) {
      _recordMovement({
        type: MOVEMENT_TYPES.SALE,
        productId, variantId,
        quantity: -(qty - remaining),
        notes: 'Consumed ' + (qty - remaining) + ' units'
      });
    }

    if (remaining > 0) {
      return { success: false, error: 'Insufficient batch stock', shortBy: remaining, consumed, totalCost };
    }

    return { success: true, consumed, totalCost };
  }

  // ── GET BATCHES ────────────────────────────────────────

  function getBatches(productId, variantId) {
    const where = [['productId', '==', productId]];
    if (variantId !== undefined) {
      where.push(['variantId', '==', variantId || null]);
    }
    return DBAdapter.query(BATCHES_COLLECTION, {
      where: where,
      orderBy: ['receivedAt', 'asc']  // oldest first for FIFO
    });
  }

  function _getActiveBatches(productId, variantId) {
    return getBatches(productId, variantId).filter(b => b.status === 'active' && b.remainingQty > 0);
  }

  // ── AVERAGE COST ──────────────────────────────────────
  // Weighted average across all active batches.

  function getAverageCost(productId, variantId) {
    const batches = _getActiveBatches(productId, variantId);
    let totalQty = 0;
    let totalValue = 0;
    for (const b of batches) {
      totalQty += b.remainingQty;
      totalValue += b.remainingQty * b.costPrice;
    }
    return totalQty > 0 ? totalValue / totalQty : null;
  }

  // ── FIFO COST ─────────────────────────────────────────
  // Total cost for a given quantity using FIFO (oldest first).

  function getFIFOCost(productId, qty, variantId) {
    const batches = _getActiveBatches(productId, variantId);
    let remaining = parseInt(qty) || 0;
    let totalCost = 0;

    for (const batch of batches) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, batch.remainingQty);
      totalCost += take * batch.costPrice;
      remaining -= take;
    }

    return remaining > 0 ? null : totalCost;
  }

  // ── SYNC INVENTORY FROM BATCHES ────────────────────────
  // Recalculates Inventory summary from all active batches.

  function _syncInventoryFromBatches(productId, variantId) {
    const allBatches = getBatches(productId, variantId);
    const activeBatches = allBatches.filter(b => b.status === 'active' && b.remainingQty > 0);

    let totalStock = 0;
    let totalValue = 0;
    for (const b of activeBatches) {
      totalStock += b.remainingQty;
      totalValue += b.remainingQty * b.costPrice;
    }

    const avgCost = totalStock > 0 ? totalValue / totalStock : null;

    const inv = getInventory(productId, variantId);
    if (inv) {
      DBAdapter.write(COLLECTION, inv.id, {
        ...inv,
        currentStock: totalStock,
        availableStock: Math.max(0, totalStock - Math.max(0, inv.reservedStock)),
        averageCost: avgCost,
        lastMovementAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
    } else if (totalStock > 0) {
      const newInv = Schema.Inventory({
        id: 'inv_' + productId + '_' + (variantId || 'null'),
        storeId: 'store_001',
        productId: productId,
        variantId: variantId || null,
        currentStock: totalStock,
        availableStock: totalStock,
        averageCost: avgCost
      });
      DBAdapter.write(COLLECTION, newInv.id, newInv);
    }
  }

  // ── PUBLIC API ────────────────────────────────────────
  return {
    MOVEMENT_TYPES,
    getInventory,
    getAll,
    updateInventory,
    adjustInventory,
    damageInventory,
    reserveStock,
    releaseStock,
    getLowStock,
    getMovements,

    // Batch API
    receiveBatch,
    consumeStock,
    getBatches,
    getAverageCost,
    getFIFOCost,
  };
})();
