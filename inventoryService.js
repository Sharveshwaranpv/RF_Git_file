// ============================================================
//  INVENTORYSERVICE.JS  —  Inventory Domain Service (Phase 1)
//  DORMANT — prepared for future stock tracking (Phase 4).
//  Data models defined. CRUD operations ready.
//  No UI integration. No stock calculations active.
// ============================================================

const InventoryService = (function () {
  // ── CONFIG ────────────────────────────────────────────────
  const COLLECTION = 'inventory';
  const MOVEMENTS_COLLECTION = 'inventoryMovements';

  // ── STOCK MOVEMENT TYPES ──────────────────────────────────
  const MOVEMENT_TYPES = {
    OPENING: 'opening',
    PURCHASE: 'purchase',
    SALE: 'sale',
    ADJUSTMENT: 'adjustment',
    RETURN: 'return',
    TRANSFER: 'transfer',
    DAMAGE: 'damage'
  };

  // ── CRUD: Inventory Records ───────────────────────────────

  function getInventory(productId, variantId, locationId) {
    const results = DBAdapter.query(COLLECTION, {
      where: [
        ['productId', '==', productId],
        ['variantId', '==', variantId || null],
        ['locationId', '==', locationId || null]
      ]
    });
    return results[0] || null;
  }

  function getInventoryByProduct(productId) {
    return DBAdapter.query(COLLECTION, {
      where: [['productId', '==', productId]]
    });
  }

  function getInventoryByLocation(locationId) {
    return DBAdapter.query(COLLECTION, {
      where: [['locationId', '==', locationId]]
    });
  }

  function getLowStock(threshold) {
    threshold = threshold || 10;
    return DBAdapter.query(COLLECTION, {
      where: [['availableStock', '<=', threshold], ['isActive', '==', true]]
    });
  }

  // ── STOCK MOVEMENTS ─────────────────────────────────────

  function recordMovement(movement) {
    const doc = {
      id: 'mov_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
      type: movement.type,
      productId: movement.productId,
      variantId: movement.variantId || null,
      locationId: movement.locationId || null,
      quantity: movement.quantity,
      referenceId: movement.referenceId || null,
      notes: movement.notes || '',
      createdBy: movement.createdBy || null,
      createdAt: new Date().toISOString()
    };

    DBAdapter.write(MOVEMENTS_COLLECTION, doc.id, doc);
    _updateInventoryFromMovement(doc);
    return doc;
  }

  function getMovements(productId, options) {
    options = options || {};
    let results = DBAdapter.query(MOVEMENTS_COLLECTION, {
      where: [['productId', '==', productId]],
      orderBy: ['createdAt', 'desc']
    });
    if (options.limit) {
      results = results.slice(0, options.limit);
    }
    return results;
  }

  // ── INTERNAL ──────────────────────────────────────────────

  function _updateInventoryFromMovement(movement) {
    const existing = getInventory(movement.productId, movement.variantId, movement.locationId);

    if (existing) {
      const newStock = existing.currentStock + movement.quantity;
      const newReserved = existing.reservedStock;
      DBAdapter.write(COLLECTION, existing.id, {
        ...existing,
        currentStock: Math.max(0, newStock),
        availableStock: Math.max(0, newStock - newReserved),
        lastMovementAt: movement.createdAt,
        updatedAt: movement.createdAt
      });
    } else {
      const newInv = Schema.Inventory({
        id: 'inv_' + movement.productId + '_' + (movement.variantId || 'null') + '_' + (movement.locationId || 'null'),
        storeId: 'store_001',
        productId: movement.productId,
        variantId: movement.variantId,
        locationId: movement.locationId,
        currentStock: Math.max(0, movement.quantity),
        reservedStock: 0,
        availableStock: Math.max(0, movement.quantity),
        lastMovementAt: movement.createdAt
      });
      DBAdapter.write(COLLECTION, newInv.id, newInv);
    }
  }

  // ── STOCK CALCULATION ───────────────────────────────────

  function calculateStock(productId, variantId, locationId) {
    const movements = DBAdapter.query(MOVEMENTS_COLLECTION, {
      where: [
        ['productId', '==', productId],
        ['variantId', '==', variantId || null],
        ['locationId', '==', locationId || null]
      ]
    });
    return movements.reduce(function(sum, m) { return sum + m.quantity; }, 0);
  }

  function recalculateAll() {
    const allInventory = DBAdapter.query(COLLECTION, {});
    for (const inv of allInventory) {
      const calculated = calculateStock(inv.productId, inv.variantId, inv.locationId);
      DBAdapter.write(COLLECTION, inv.id, {
        ...inv,
        currentStock: calculated,
        availableStock: calculated - inv.reservedStock,
        updatedAt: new Date().toISOString()
      });
    }
  }

  // ── RESERVATIONS ────────────────────────────────────────

  function reserveStock(productId, variantId, locationId, quantity, orderId) {
    const inv = getInventory(productId, variantId, locationId);
    if (!inv) return { success: false, error: 'No inventory record' };
    if (inv.availableStock < quantity) {
      return { success: false, error: 'Insufficient stock', available: inv.availableStock };
    }

    DBAdapter.write(COLLECTION, inv.id, {
      ...inv,
      reservedStock: inv.reservedStock + quantity,
      availableStock: inv.availableStock - quantity,
      updatedAt: new Date().toISOString()
    });

    return { success: true };
  }

  function releaseStock(productId, variantId, locationId, quantity, orderId) {
    const inv = getInventory(productId, variantId, locationId);
    if (!inv) return { success: false, error: 'No inventory record' };

    DBAdapter.write(COLLECTION, inv.id, {
      ...inv,
      reservedStock: Math.max(0, inv.reservedStock - quantity),
      availableStock: inv.currentStock - Math.max(0, inv.reservedStock - quantity),
      updatedAt: new Date().toISOString()
    });

    return { success: true };
  }

  // ── PUBLIC API ────────────────────────────────────────────
  return {
    MOVEMENT_TYPES,
    getInventory,
    getInventoryByProduct,
    getInventoryByLocation,
    getLowStock,
    recordMovement,
    getMovements,
    calculateStock,
    recalculateAll,
    reserveStock,
    releaseStock
  };
})();
