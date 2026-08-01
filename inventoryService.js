// ============================================================
//  INVENTORYSERVICE.JS  —  Inventory CRUD Service
//  Inventory owns stock. Products never own stock.
//
//  This service is the single gateway for Inventory data access.
//  Business operations (adjust, reserve, batch) belong to
//  future dedicated services.
//
//  Public API:
//    createInventory(data)
//    getInventory(productId, variantId)
//    getInventoryByProductId(productId)
//    updateInventory(productId, data, variantId)
//    deleteInventory(productId, variantId)
//    inventoryExists(productId, variantId)
//    getAll()
// ============================================================

const InventoryService = (function () {
  const COLLECTION = 'inventory';

  // ── CREATE ─────────────────────────────────────────────

  /**
   * Create a new Inventory record.
   * If inventory already exists for the product, returns existing record.
   *
   * @param {Object} data — Inventory data (productId required)
   * @returns {Object} Created or existing inventory record
   */
  function createInventory(data) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    if (!data || !data.productId) {
      return null;
    }

    // Check if inventory already exists
    const existing = getInventory(data.productId, data.variantId);
    if (existing) {
      return existing;
    }

    const newInv = Schema.Inventory({
      id: 'inv_' + data.productId + '_' + (data.variantId || 'null'),
      storeId: data.storeId || 'store_001',
      productId: data.productId,
      variantId: data.variantId || null,
      locationId: data.locationId || null,
      currentStock: data.currentStock || 0,
      reservedStock: data.reservedStock || 0,
      availableStock: data.availableStock || 0,
      damagedStock: data.damagedStock || 0,
      minimumStock: data.minimumStock || 0,
      maximumStock: data.maximumStock || null,
      reorderLevel: data.reorderLevel || null,
      averageCost: data.averageCost || null,
      lastCountedAt: data.lastCountedAt || null,
      lastMovementAt: data.lastMovementAt || null
    });

    return DBAdapter.write(COLLECTION, newInv.id, newInv);
  }

  // ── GET ────────────────────────────────────────────────

  /**
   * Get inventory by product ID and optional variant ID.
   *
   * @param {string} productId — Product ID
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object|null} Inventory record or null
   */
  function getInventory(productId, variantId) {
    const results = DBAdapter.query(COLLECTION, {
      where: [
        ['productId', '==', productId],
        ['variantId', '==', variantId || null],
      ]
    });
    return results[0] || null;
  }

  /**
   * Get inventory by product ID (alias for getInventory).
   *
   * @param {string} productId — Product ID
   * @returns {Object|null} Inventory record or null
   */
  function getInventoryByProductId(productId) {
    return getInventory(productId);
  }

  /**
   * Get all inventory records.
   *
   * @returns {Array<Object>} All inventory records
   */
  function getAll() {
    return DBAdapter.query(COLLECTION, {});
  }

  // ── UPDATE (set arbitrary fields) ──────────────────────

  /**
   * Update an existing Inventory record.
   * If inventory doesn't exist, creates a new one.
   *
   * @param {string} productId — Product ID
   * @param {Object} data — Fields to update
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object} Updated or created inventory record
   */
  function updateInventory(productId, data, variantId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    const inv = getInventory(productId, variantId);
    if (!inv) {
      // Auto-create if missing
      return createInventory({
        productId: productId,
        variantId: variantId || null,
        ...data
      });
    }
    const updated = { ...inv, ...data, updatedAt: new Date().toISOString() };
    return DBAdapter.write(COLLECTION, inv.id, updated);
  }

  // ── DELETE ─────────────────────────────────────────────

  /**
   * Delete an Inventory record.
   *
   * @param {string} productId — Product ID
   * @param {string} [variantId] — Optional variant ID
   * @returns {boolean} True if deleted, false if not found
   */
  function deleteInventory(productId, variantId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return false;
    const inv = getInventory(productId, variantId);
    if (!inv) return false;

    DBAdapter.delete(COLLECTION, inv.id);
    return true;
  }

  // ── EXISTS ─────────────────────────────────────────────

  /**
   * Check if an Inventory record exists for a product.
   *
   * @param {string} productId — Product ID
   * @param {string} [variantId] — Optional variant ID
   * @returns {boolean} True if exists, false otherwise
   */
  function inventoryExists(productId, variantId) {
    return getInventory(productId, variantId) !== null;
  }

  // ── PUBLIC API ────────────────────────────────────────
  return {
    // CRUD APIs
    createInventory,
    getInventory,
    getInventoryByProductId,
    updateInventory,
    deleteInventory,
    inventoryExists,
    getAll,
  };
})();
