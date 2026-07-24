/**
 * Inventory Status Engine
 * INV_Task-5: Inventory Status Engine
 *
 * Calculates inventory status based on stock values.
 * Status is always derived from inventory values, never manually assigned.
 *
 * Supported Statuses:
 *   - OUT_OF_STOCK: currentStock <= 0
 *   - LOW_STOCK: currentStock > 0 AND currentStock <= minimumStock
 *   - OVERSTOCK: maximumStock is defined AND currentStock > maximumStock
 *   - IN_STOCK: All remaining cases
 *
 * Priority Order:
 *   OUT_OF_STOCK → LOW_STOCK → OVERSTOCK → IN_STOCK
 *
 * Usage:
 *   var status = InventoryStatusService.calculateStatus(inventory);
 *   var allStatuses = InventoryStatusService.calculateAllStatuses();
 *   var isLow = InventoryStatusService.isLowStock(inventory);
 */
var InventoryStatusService = (function () {
  'use strict';

  // ── Status Constants ───────────────────────────────────
  var STATUS = {
    OUT_OF_STOCK: 'OUT_OF_STOCK',
    LOW_STOCK: 'LOW_STOCK',
    OVERSTOCK: 'OVERSTOCK',
    IN_STOCK: 'IN_STOCK'
  };

  // ── Service Access ─────────────────────────────────────

  /**
   * Get InventoryService instance.
   */
  function _getInventoryService() {
    return typeof InventoryService !== 'undefined' ? InventoryService : null;
  }

  // ── Status Calculation ─────────────────────────────────

  /**
   * Calculate inventory status for a single inventory record.
   * Status is derived from inventory values using centralized rules.
   *
   * Priority: OUT_OF_STOCK → LOW_STOCK → OVERSTOCK → IN_STOCK
   *
   * @param {Object} inventory — Inventory record
   * @returns {string} Status constant
   */
  function calculateStatus(inventory) {
    if (!inventory) {
      return STATUS.OUT_OF_STOCK;
    }

    var currentStock = inventory.currentStock || 0;
    var minimumStock = inventory.minimumStock || 0;
    var maximumStock = inventory.maximumStock;

    // OUT_OF_STOCK: currentStock <= 0
    if (currentStock <= 0) {
      return STATUS.OUT_OF_STOCK;
    }

    // LOW_STOCK: currentStock > 0 AND currentStock <= minimumStock
    if (currentStock > 0 && currentStock <= minimumStock) {
      return STATUS.LOW_STOCK;
    }

    // OVERSTOCK: maximumStock is defined AND currentStock > maximumStock
    if (maximumStock !== null && maximumStock !== undefined && currentStock > maximumStock) {
      return STATUS.OVERSTOCK;
    }

    // IN_STOCK: All remaining cases
    return STATUS.IN_STOCK;
  }

  /**
   * Calculate status for all inventory records.
   * Returns an array of objects with inventory and status.
   *
   * @returns {Array<Object>} Array of { inventory, status, productId }
   */
  function calculateAllStatuses() {
    var inventoryService = _getInventoryService();
    if (!inventoryService) {
      return [];
    }

    var allInventory = inventoryService.getAll() || [];
    var results = [];

    for (var i = 0; i < allInventory.length; i++) {
      var inventory = allInventory[i];
      var status = calculateStatus(inventory);

      results.push({
        inventory: inventory,
        status: status,
        productId: inventory.productId,
        variantId: inventory.variantId || null,
        currentStock: inventory.currentStock || 0,
        minimumStock: inventory.minimumStock || 0,
        maximumStock: inventory.maximumStock
      });
    }

    return results;
  }

  // ── Status Check APIs ──────────────────────────────────

  /**
   * Check if inventory is low stock.
   *
   * @param {Object} inventory — Inventory record
   * @returns {boolean} True if low stock
   */
  function isLowStock(inventory) {
    return calculateStatus(inventory) === STATUS.LOW_STOCK;
  }

  /**
   * Check if inventory is out of stock.
   *
   * @param {Object} inventory — Inventory record
   * @returns {boolean} True if out of stock
   */
  function isOutOfStock(inventory) {
    return calculateStatus(inventory) === STATUS.OUT_OF_STOCK;
  }

  /**
   * Check if inventory is overstock.
   *
   * @param {Object} inventory — Inventory record
   * @returns {boolean} True if overstock
   */
  function isOverstock(inventory) {
    return calculateStatus(inventory) === STATUS.OVERSTOCK;
  }

  /**
   * Check if inventory is in stock (normal levels).
   *
   * @param {Object} inventory — Inventory record
   * @returns {boolean} True if in stock
   */
  function isInStock(inventory) {
    return calculateStatus(inventory) === STATUS.IN_STOCK;
  }

  // ── Bulk Status APIs ───────────────────────────────────

  /**
   * Get all inventory records with a specific status.
   *
   * @param {string} status — Status constant
   * @returns {Array<Object>} Filtered inventory records
   */
  function getInventoryByStatus(status) {
    var allStatuses = calculateAllStatuses();
    return allStatuses
      .filter(function (item) { return item.status === status; })
      .map(function (item) { return item.inventory; });
  }

  /**
   * Get all low stock inventory records.
   *
   * @returns {Array<Object>}
   */
  function getLowStockInventory() {
    return getInventoryByStatus(STATUS.LOW_STOCK);
  }

  /**
   * Get all out of stock inventory records.
   *
   * @returns {Array<Object>}
   */
  function getOutOfStockInventory() {
    return getInventoryByStatus(STATUS.OUT_OF_STOCK);
  }

  /**
   * Get all overstock inventory records.
   *
   * @returns {Array<Object>}
   */
  function getOverstockInventory() {
    return getInventoryByStatus(STATUS.OVERSTOCK);
  }

  /**
   * Get all in stock inventory records.
   *
   * @returns {Array<Object>}
   */
  function getInStockInventory() {
    return getInventoryByStatus(STATUS.IN_STOCK);
  }

  // ── Status Summary ─────────────────────────────────────

  /**
   * Get a summary of inventory statuses.
   * Returns counts for each status type.
   *
   * @returns {Object} Status summary
   */
  function getStatusSummary() {
    var allStatuses = calculateAllStatuses();
    var summary = {
      total: allStatuses.length,
      IN_STOCK: 0,
      LOW_STOCK: 0,
      OUT_OF_STOCK: 0,
      OVERSTOCK: 0
    };

    for (var i = 0; i < allStatuses.length; i++) {
      var status = allStatuses[i].status;
      if (summary.hasOwnProperty(status)) {
        summary[status]++;
      }
    }

    return summary;
  }

  // ── Public API ────────────────────────────────────────

  return {
    // Constants
    STATUS: STATUS,

    // Single Calculation
    calculateStatus: calculateStatus,

    // Bulk Calculation
    calculateAllStatuses: calculateAllStatuses,

    // Status Checks
    isLowStock: isLowStock,
    isOutOfStock: isOutOfStock,
    isOverstock: isOverstock,
    isInStock: isInStock,

    // Bulk Queries
    getInventoryByStatus: getInventoryByStatus,
    getLowStockInventory: getLowStockInventory,
    getOutOfStockInventory: getOutOfStockInventory,
    getOverstockInventory: getOverstockInventory,
    getInStockInventory: getInStockInventory,

    // Summary
    getStatusSummary: getStatusSummary
  };
})();
