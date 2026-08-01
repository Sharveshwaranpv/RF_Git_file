/**
 * Inventory Reservation Service
 * INV_Task-7: Inventory Reservation Service
 *
 * Responsible for temporarily reserving inventory.
 * Reservations reduce available stock but do NOT reduce current stock.
 *
 * Inventory Model:
 *   Current Stock
 *   ↓
 *   Reserved Stock
 *   ↓
 *   Available Stock (currentStock - reservedStock)
 *
 * Only reservations affect reservedStock.
 * Only InventoryAdjustmentService changes currentStock.
 *
 * Supported Operations:
 *   - Reserve Stock
 *   - Release Reservation
 *   - Clear Reservation
 *
 * Reservation Rules:
 *   - Reserved stock must never become negative
 *   - Reserved stock must never exceed current stock
 *   - Available stock must always equal: currentStock - reservedStock
 *   - Damaged stock is not reservable
 *   - Recalculate inventory status after successful reservation changes
 *
 * Usage:
 *   var result = InventoryReservationService.reserveStock(productId, 10, 'order_123');
 *   var result = InventoryReservationService.releaseReservation(productId, 5, 'order_123');
 *   var result = InventoryReservationService.clearReservation(productId, 'order_123');
 *   var reserved = InventoryReservationService.getReservedStock(productId);
 *   var available = InventoryReservationService.getAvailableStock(productId);
 */
var InventoryReservationService = (function () {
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
   * Recalculate and update inventory status after reservation change.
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

  // ── Core Reservation APIs ──────────────────────────────

  /**
   * Reserve stock for a product.
   * Reduces available stock but does NOT reduce current stock.
   *
   * @param {string} productId — Product ID
   * @param {number} quantity — Quantity to reserve
   * @param {string} [reference] — Optional reference (e.g., order ID)
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object} Reservation result
   */
  function reserveStock(productId, quantity, reference, variantId) {
    // Validate product ID
    if (!productId) {
      return {
        success: false,
        error: 'Product ID is required'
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
    var currentStock = inventory.currentStock || 0;
    var reservedStock = inventory.reservedStock || 0;

    // Check if reservation would exceed current stock
    var newReservedStock = reservedStock + quantity;
    if (newReservedStock > currentStock) {
      return {
        success: false,
        error: 'Reservation exceeds available stock. Current stock: ' + currentStock + ', Already reserved: ' + reservedStock
      };
    }

    var inventoryService = _getInventoryService();

    // Calculate new available stock
    var newAvailableStock = currentStock - newReservedStock;

    // Update inventory
    var updated = inventoryService.updateInventory(productId, {
      reservedStock: newReservedStock,
      availableStock: newAvailableStock,
      updatedAt: new Date().toISOString()
    }, variantId);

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
      operation: 'reserve',
      productId: productId,
      variantId: variantId,
      quantity: quantity,
      reference: reference || null,
      previousValues: {
        currentStock: currentStock,
        reservedStock: reservedStock,
        availableStock: inventory.availableStock || 0
      },
      newValues: {
        currentStock: currentStock,
        reservedStock: newReservedStock,
        availableStock: newAvailableStock
      },
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Release reserved stock for a product.
   * Increases available stock but does NOT change current stock.
   *
   * @param {string} productId — Product ID
   * @param {number} quantity — Quantity to release
   * @param {string} [reference] — Optional reference (e.g., order ID)
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object} Release result
   */
  function releaseReservation(productId, quantity, reference, variantId) {
    // Validate product ID
    if (!productId) {
      return {
        success: false,
        error: 'Product ID is required'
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
    var currentStock = inventory.currentStock || 0;
    var reservedStock = inventory.reservedStock || 0;

    // Check if release would make reserved stock negative
    var newReservedStock = reservedStock - quantity;
    if (newReservedStock < 0) {
      return {
        success: false,
        error: 'Cannot release more than reserved stock. Reserved stock: ' + reservedStock
      };
    }

    var inventoryService = _getInventoryService();

    // Calculate new available stock
    var newAvailableStock = currentStock - newReservedStock;

    // Update inventory
    var updated = inventoryService.updateInventory(productId, {
      reservedStock: newReservedStock,
      availableStock: newAvailableStock,
      updatedAt: new Date().toISOString()
    }, variantId);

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
      operation: 'release',
      productId: productId,
      variantId: variantId,
      quantity: quantity,
      reference: reference || null,
      previousValues: {
        currentStock: currentStock,
        reservedStock: reservedStock,
        availableStock: inventory.availableStock || 0
      },
      newValues: {
        currentStock: currentStock,
        reservedStock: newReservedStock,
        availableStock: newAvailableStock
      },
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Clear all reserved stock for a product.
   * Sets reserved stock to 0 and available stock to current stock.
   *
   * @param {string} productId — Product ID
   * @param {string} [reference] — Optional reference (e.g., order ID)
   * @param {string} [variantId] — Optional variant ID
   * @returns {Object} Clear result
   */
  function clearReservation(productId, reference, variantId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    // Validate product ID
    if (!productId) {
      return {
        success: false,
        error: 'Product ID is required'
      };
    }

    // Validate inventory exists
    var invValidation = _validateInventoryExists(productId, variantId);
    if (!invValidation.valid) {
      return {
        success: false,
        error: invValidation.error
      };
    }

    var inventory = invValidation.inventory;
    var currentStock = inventory.currentStock || 0;
    var reservedStock = inventory.reservedStock || 0;

    // If nothing reserved, no action needed
    if (reservedStock === 0) {
      return {
        success: true,
        operation: 'clear',
        productId: productId,
        variantId: variantId,
        quantity: 0,
        reference: reference || null,
        previousValues: {
          currentStock: currentStock,
          reservedStock: 0,
          availableStock: inventory.availableStock || 0
        },
        newValues: {
          currentStock: currentStock,
          reservedStock: 0,
          availableStock: currentStock
        },
        timestamp: new Date().toISOString()
      };
    }

    var inventoryService = _getInventoryService();

    // Update inventory
    var updated = inventoryService.updateInventory(productId, {
      reservedStock: 0,
      availableStock: currentStock,
      updatedAt: new Date().toISOString()
    }, variantId);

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
      operation: 'clear',
      productId: productId,
      variantId: variantId,
      quantity: reservedStock,
      reference: reference || null,
      previousValues: {
        currentStock: currentStock,
        reservedStock: reservedStock,
        availableStock: inventory.availableStock || 0
      },
      newValues: {
        currentStock: currentStock,
        reservedStock: 0,
        availableStock: currentStock
      },
      timestamp: new Date().toISOString()
    };
  }

  // ── Query APIs ─────────────────────────────────────────

  /**
   * Get reserved stock for a product.
   *
   * @param {string} productId — Product ID
   * @param {string} [variantId] — Optional variant ID
   * @returns {number} Reserved stock quantity
   */
  function getReservedStock(productId, variantId) {
    var inventoryService = _getInventoryService();
    if (!inventoryService) return 0;

    var inventory = inventoryService.getInventory(productId, variantId);
    return inventory ? (inventory.reservedStock || 0) : 0;
  }

  /**
   * Get available stock for a product.
   * Available stock = currentStock - reservedStock
   *
   * @param {string} productId — Product ID
   * @param {string} [variantId] — Optional variant ID
   * @returns {number} Available stock quantity
   */
  function getAvailableStock(productId, variantId) {
    var inventoryService = _getInventoryService();
    if (!inventoryService) return 0;

    var inventory = inventoryService.getInventory(productId, variantId);
    if (!inventory) return 0;

    var currentStock = inventory.currentStock || 0;
    var reservedStock = inventory.reservedStock || 0;

    return Math.max(0, currentStock - reservedStock);
  }

  // ── Public API ────────────────────────────────────────

  return {
    // Reservation Operations
    reserveStock: reserveStock,
    releaseReservation: releaseReservation,
    clearReservation: clearReservation,

    // Query APIs
    getReservedStock: getReservedStock,
    getAvailableStock: getAvailableStock
  };
})();
