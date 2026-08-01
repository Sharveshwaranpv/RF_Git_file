/**
 * Inventory Adjustment Engine
 * INV_Task-6: Inventory Adjustment Engine
 *
 * Responsible for all manual inventory modifications.
 * Every manual stock correction must pass through this service.
 *
 * Supported Adjustments:
 *   - Increase Stock
 *   - Decrease Stock
 *   - Set Exact Stock
 *   - Move to Damaged Stock
 *   - Restore Damaged Stock
 *
 * Adjustment Rules:
 *   - Stock values must never become negative
 *   - Reserved stock must not be modified
 *   - Available stock must remain consistent
 *   - Recalculate inventory status after every successful adjustment
 *   - Update updatedAt timestamp
 *
 * Usage:
 *   var result = InventoryAdjustmentService.increaseStock(productId, 50);
 *   var result = InventoryAdjustmentService.decreaseStock(productId, 10);
 *   var result = InventoryAdjustmentService.setStock(productId, 100);
 *   var result = InventoryAdjustmentService.moveToDamaged(productId, 5);
 *   var result = InventoryAdjustmentService.restoreDamaged(productId, 3);
 */
var InventoryAdjustmentService = (function () {
  'use strict';

  // ── Service Access ─────────────────────────────────────

  /**
   * Get InventoryService instance.
   */
  function _getInventoryService() {
    return typeof InventoryService !== 'undefined' ? InventoryService : null;
  }

  /**
   * Get InventoryStatusService instance.
   */
  function _getInventoryStatusService() {
    return typeof InventoryStatusService !== 'undefined' ? InventoryStatusService : null;
  }

  // ── Validation Helpers ─────────────────────────────────

  /**
   * Validate that a quantity is a valid positive number.
   *
   * @param {number} qty — Quantity to validate
   * @returns {Object} Validation result
   */
  function _validateQuantity(qty) {
    if (qty === null || qty === undefined) {
      return { valid: false, error: 'Quantity is required' };
    }

    var num = parseInt(qty, 10);
    if (isNaN(num)) {
      return { valid: false, error: 'Quantity must be a number' };
    }

    if (num < 0) {
      return { valid: false, error: 'Quantity must not be negative' };
    }

    return { valid: true, value: num };
  }

  /**
   * Validate that inventory exists for a product.
   *
   * @param {string} productId — Product ID
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object} Validation result with inventory if valid
   */
  function _validateInventoryExists(productId, variantId) {
    var inventoryService = _getInventoryService();
    if (!inventoryService) {
      return { valid: false, error: 'InventoryService not available' };
    }

    var inventory = inventoryService.getInventory(productId, variantId);
    if (!inventory) {
      return { valid: false, error: 'Inventory not found for product' };
    }

    return { valid: true, inventory: inventory };
  }

  /**
   * Recalculate and update inventory status after adjustment.
   *
   * @param {Object} inventory — Updated inventory record
   */
  function _updateInventoryStatus(inventory) {
    var statusService = _getInventoryStatusService();
    if (!statusService) return;

    var status = statusService.calculateStatus(inventory);
    var inventoryService = _getInventoryService();
    if (inventoryService) {
      inventoryService.updateInventory(inventory.productId, {
        status: status,
        updatedAt: new Date().toISOString()
      }, inventory.variantId);
    }
  }

  // ── Core Adjustment API ────────────────────────────────

  /**
   * Generic inventory adjustment function.
   * Handles all adjustment types with validation and status recalculation.
   *
   * @param {Object} opts — Adjustment options
   * @param {string} opts.productId — Product ID
   * @param {string} [opts.variantId] — Optional variant ID
   * @param {string} opts.type — Adjustment type (increase, decrease, set, moveToDamaged, restoreDamaged)
   * @param {number} opts.quantity — Quantity to adjust
   * @returns {Object} Adjustment result
   */
  function adjustInventory(opts) {
    opts = opts || {};
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) {
      return { success: false, error: 'Read-only session — inventory adjustments are not allowed.' };
    }

    var productId = opts.productId;
    var variantId = opts.variantId || null;
    var type = opts.type;
    var quantity = opts.quantity;

    // Validate product ID
    if (!productId) {
      return {
        success: false,
        error: 'Product ID is required'
      };
    }

    // Validate adjustment type
    var validTypes = ['increase', 'decrease', 'set', 'moveToDamaged', 'restoreDamaged'];
    if (!type || validTypes.indexOf(type) === -1) {
      return {
        success: false,
        error: 'Invalid adjustment type. Valid types: ' + validTypes.join(', ')
      };
    }

    // Validate quantity
    var qtyValidation = _validateQuantity(quantity);
    if (!qtyValidation.valid) {
      return {
        success: false,
        error: qtyValidation.error
      };
    }
    quantity = qtyValidation.value;

    // Validate inventory exists
    var invValidation = _validateInventoryExists(productId, variantId);
    if (!invValidation.valid) {
      return {
        success: false,
        error: invValidation.error
      };
    }

    var inventory = invValidation.inventory;
    var inventoryService = _getInventoryService();

    // Calculate new values based on adjustment type
    var updates = {};
    var previousValues = {
      currentStock: inventory.currentStock || 0,
      damagedStock: inventory.damagedStock || 0,
      availableStock: inventory.availableStock || 0
    };

    switch (type) {
      case 'increase':
        updates.currentStock = Math.max(0, (inventory.currentStock || 0) + quantity);
        break;

      case 'decrease':
        var newCurrentStock = (inventory.currentStock || 0) - quantity;
        if (newCurrentStock < 0) {
          return {
            success: false,
            error: 'Insufficient stock. Current stock: ' + (inventory.currentStock || 0)
          };
        }
        updates.currentStock = newCurrentStock;
        break;

      case 'set':
        updates.currentStock = quantity;
        break;

      case 'moveToDamaged':
        if (quantity > (inventory.currentStock || 0)) {
          return {
            success: false,
            error: 'Cannot move more than available stock. Current stock: ' + (inventory.currentStock || 0)
          };
        }
        updates.currentStock = (inventory.currentStock || 0) - quantity;
        updates.damagedStock = (inventory.damagedStock || 0) + quantity;
        break;

      case 'restoreDamaged':
        if (quantity > (inventory.damagedStock || 0)) {
          return {
            success: false,
            error: 'Cannot restore more than damaged stock. Damaged stock: ' + (inventory.damagedStock || 0)
          };
        }
        updates.currentStock = (inventory.currentStock || 0) + quantity;
        updates.damagedStock = (inventory.damagedStock || 0) - quantity;
        break;
    }

    // Calculate available stock (currentStock - reservedStock)
    updates.availableStock = Math.max(0, updates.currentStock - Math.max(0, inventory.reservedStock || 0));

    // Update timestamp
    updates.updatedAt = new Date().toISOString();

    // Apply updates
    var updated = inventoryService.updateInventory(productId, updates, variantId);

    if (!updated) {
      return {
        success: false,
        error: 'Failed to update inventory'
      };
    }

    // Recalculate status
    _updateInventoryStatus(updated);

    return {
      success: true,
      adjustmentType: type,
      productId: productId,
      variantId: variantId,
      quantity: quantity,
      previousValues: previousValues,
      newValues: {
        currentStock: updates.currentStock,
        damagedStock: updates.damagedStock || inventory.damagedStock || 0,
        availableStock: updates.availableStock
      },
      timestamp: new Date().toISOString()
    };
  }

  // ── Convenience APIs ───────────────────────────────────

  /**
   * Increase stock for a product.
   *
   * @param {string} productId — Product ID
   * @param {number} quantity — Quantity to increase
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object} Adjustment result
   */
  function increaseStock(productId, quantity, variantId) {
    return adjustInventory({
      productId: productId,
      variantId: variantId,
      type: 'increase',
      quantity: quantity
    });
  }

  /**
   * Decrease stock for a product.
   *
   * @param {string} productId — Product ID
   * @param {number} quantity — Quantity to decrease
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object} Adjustment result
   */
  function decreaseStock(productId, quantity, variantId) {
    return adjustInventory({
      productId: productId,
      variantId: variantId,
      type: 'decrease',
      quantity: quantity
    });
  }

  /**
   * Set exact stock level for a product.
   *
   * @param {string} productId — Product ID
   * @param {number} quantity — Exact stock quantity
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object} Adjustment result
   */
  function setStock(productId, quantity, variantId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    return adjustInventory({
      productId: productId,
      variantId: variantId,
      type: 'set',
      quantity: quantity
    });
  }

  /**
   * Move stock to damaged inventory.
   *
   * @param {string} productId — Product ID
   * @param {number} quantity — Quantity to move to damaged
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object} Adjustment result
   */
  function moveToDamaged(productId, quantity, variantId) {
    return adjustInventory({
      productId: productId,
      variantId: variantId,
      type: 'moveToDamaged',
      quantity: quantity
    });
  }

  /**
   * Restore stock from damaged inventory.
   *
   * @param {string} productId — Product ID
   * @param {number} quantity — Quantity to restore from damaged
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object} Adjustment result
   */
  function restoreDamaged(productId, quantity, variantId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    return adjustInventory({
      productId: productId,
      variantId: variantId,
      type: 'restoreDamaged',
      quantity: quantity
    });
  }

  // ── Public API ────────────────────────────────────────

  return {
    // Core API
    adjustInventory: adjustInventory,

    // Convenience APIs
    increaseStock: increaseStock,
    decreaseStock: decreaseStock,
    setStock: setStock,
    moveToDamaged: moveToDamaged,
    restoreDamaged: restoreDamaged
  };
})();
