/**
 * Inventory Batch Service
 * INV_Task-8: Inventory Batch Service
 *
 * Responsible for managing inventory batches.
 * Each inventory receipt creates a separate batch.
 * Inventory batches are independent records and are not merged automatically.
 *
 * Inventory Model:
 *   Inventory Summary (totals)
 *   ↓
 *   Inventory Batches (individual receipts)
 *
 * Inventory represents totals.
 * Inventory Batches represent individual receipts.
 *
 * Batch Model:
 *   - id
 *   - inventoryId
 *   - productId
 *   - variantId
 *   - supplierId (nullable)
 *   - batchNumber
 *   - quantity
 *   - remainingQuantity
 *   - unitCost
 *   - receivedDate
 *   - notes
 *   - createdAt
 *   - updatedAt
 *
 * Rules:
 *   - Batch quantity must be positive
 *   - Remaining quantity must never exceed batch quantity
 *   - Remaining quantity must never become negative
 *   - Batch deletion is only allowed when remainingQuantity equals quantity
 *   - Inventory totals are NOT recalculated automatically in this task
 *
 * Usage:
 *   var batch = InventoryBatchService.createBatch({ productId: 'prod_001', quantity: 100 });
 *   var batch = InventoryBatchService.getBatch('batch_001');
 *   var batches = InventoryBatchService.getBatchesByProduct('prod_001');
 *   var updated = InventoryBatchService.updateBatch('batch_001', { remainingQuantity: 90 });
 *   var deleted = InventoryBatchService.deleteBatch('batch_001');
 */
var InventoryBatchService = (function () {
  'use strict';

  // ── Constants ─────────────────────────────────────────

  var COLLECTION = 'inventory_batches';

  // ── Service Access ─────────────────────────────────────

  /**
   * Get InventoryService instance.
   */
  function _getInventoryService() {
    return typeof InventoryService !== 'undefined' ? InventoryService : null;
  }

  // ── Validation Helpers ─────────────────────────────────

  /**
   * Generate a unique batch ID.
   *
   * @returns {string} Batch ID
   */
  function _generateBatchId() {
    return 'batch_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
  }

  /**
   * Validate batch data for creation.
   *
   * @param {Object} data — Batch data
   * @returns {Object} Validation result
   */
  function _validateBatchData(data) {
    if (!data || !data.productId) {
      return { valid: false, error: 'Product ID is required' };
    }

    if (!data.inventoryId) {
      return { valid: false, error: 'Inventory ID is required' };
    }

    if (data.quantity === null || data.quantity === undefined) {
      return { valid: false, error: 'Quantity is required' };
    }

    var qty = parseInt(data.quantity, 10);
    if (isNaN(qty) || qty <= 0) {
      return { valid: false, error: 'Quantity must be a positive number' };
    }

    if (data.unitCost !== null && data.unitCost !== undefined) {
      var cost = parseFloat(data.unitCost);
      if (isNaN(cost) || cost < 0) {
        return { valid: false, error: 'Unit cost must be a non-negative number' };
      }
    }

    return { valid: true };
  }

  /**
   * Validate batch data for update.
   *
   * @param {Object} data — Batch data to update
   * @param {Object} existing — Existing batch record
   * @returns {Object} Validation result
   */
  function _validateBatchUpdate(data, existing) {
    if (data.quantity !== null && data.quantity !== undefined) {
      var qty = parseInt(data.quantity, 10);
      if (isNaN(qty) || qty <= 0) {
        return { valid: false, error: 'Quantity must be a positive number' };
      }

      // Remaining quantity cannot exceed new quantity
      var remaining = data.remainingQuantity !== undefined ? data.remainingQuantity : existing.remainingQuantity;
      if (remaining > qty) {
        return { valid: false, error: 'Remaining quantity cannot exceed batch quantity' };
      }
    }

    if (data.remainingQuantity !== null && data.remainingQuantity !== undefined) {
      var rem = parseInt(data.remainingQuantity, 10);
      if (isNaN(rem) || rem < 0) {
        return { valid: false, error: 'Remaining quantity must not be negative' };
      }

      // Remaining quantity cannot exceed batch quantity
      var batchQty = data.quantity !== undefined ? data.quantity : existing.quantity;
      if (rem > batchQty) {
        return { valid: false, error: 'Remaining quantity cannot exceed batch quantity' };
      }
    }

    if (data.unitCost !== null && data.unitCost !== undefined) {
      var cost = parseFloat(data.unitCost);
      if (isNaN(cost) || cost < 0) {
        return { valid: false, error: 'Unit cost must be a non-negative number' };
      }
    }

    return { valid: true };
  }

  // ── Core CRUD APIs ─────────────────────────────────────

  /**
   * Create a new inventory batch.
   *
   * @param {Object} data — Batch data
   * @param {string} data.productId — Product ID (required)
   * @param {string} data.inventoryId — Inventory ID (required)
   * @param {string} [data.variantId] — Optional variant ID
   * @param {string} [data.supplierId] — Optional supplier ID
   * @param {string} [data.batchNumber] — Optional batch number
   * @param {number} data.quantity — Quantity received (required, must be positive)
   * @param {number} [data.unitCost] — Optional unit cost
   * @param {string} [data.receivedDate] — Optional received date
   * @param {string} [data.notes] — Optional notes
   * @returns {Object} Created batch or error
   */
  function createBatch(data) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    // Validate data
    var validation = _validateBatchData(data);
    if (!validation.valid) {
      return {
        success: false,
        error: validation.error
      };
    }

    var quantity = parseInt(data.quantity, 10);

    // Create batch record
    var batch = {
      id: _generateBatchId(),
      inventoryId: data.inventoryId,
      productId: data.productId,
      variantId: data.variantId || null,
      supplierId: data.supplierId || null,
      batchNumber: data.batchNumber || null,
      quantity: quantity,
      remainingQuantity: quantity,
      unitCost: data.unitCost ? parseFloat(data.unitCost) : null,
      receivedDate: data.receivedDate || new Date().toISOString(),
      notes: data.notes || null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    // Persist to database
    var created = DBAdapter.write(COLLECTION, batch.id, batch);

    if (!created) {
      return {
        success: false,
        error: 'Failed to create batch'
      };
    }

    return {
      success: true,
      batch: created
    };
  }

  /**
   * Get a batch by ID.
   *
   * @param {string} batchId — Batch ID
   * @returns {Object|null} Batch record or null
   */
  function getBatch(batchId) {
    if (!batchId) return null;

    var results = DBAdapter.query(COLLECTION, {
      where: [['id', '==', batchId]]
    });

    return results[0] || null;
  }

  /**
   * Get all batches for an inventory record.
   *
   * @param {string} inventoryId — Inventory ID
   * @returns {Array<Object>} Array of batch records
   */
  function getBatchesByInventory(inventoryId) {
    if (!inventoryId) return [];

    return DBAdapter.query(COLLECTION, {
      where: [['inventoryId', '==', inventoryId]]
    });
  }

  /**
   * Get all batches for a product.
   *
   * @param {string} productId — Product ID
   * @returns {Array<Object>} Array of batch records
   */
  function getBatchesByProduct(productId) {
    if (!productId) return [];

    return DBAdapter.query(COLLECTION, {
      where: [['productId', '==', productId]]
    });
  }

  /**
   * Update an existing batch.
   *
   * @param {string} batchId — Batch ID
   * @param {Object} data — Fields to update
   * @param {number} [data.quantity] — New quantity
   * @param {number} [data.remainingQuantity] — New remaining quantity
   * @param {number} [data.unitCost] — New unit cost
   * @param {string} [data.batchNumber] — New batch number
   * @param {string} [data.supplierId] — New supplier ID
   * @param {string} [data.notes] — New notes
   * @returns {Object} Updated batch or error
   */
  function updateBatch(batchId, data) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    if (!batchId) {
      return {
        success: false,
        error: 'Batch ID is required'
      };
    }

    if (!data || Object.keys(data).length === 0) {
      return {
        success: false,
        error: 'Update data is required'
      };
    }

    // Get existing batch
    var existing = getBatch(batchId);
    if (!existing) {
      return {
        success: false,
        error: 'Batch not found'
      };
    }

    // Validate update data
    var validation = _validateBatchUpdate(data, existing);
    if (!validation.valid) {
      return {
        success: false,
        error: validation.error
      };
    }

    // Prepare updates
    var updates = {};

    if (data.quantity !== undefined) {
      updates.quantity = parseInt(data.quantity, 10);
    }

    if (data.remainingQuantity !== undefined) {
      updates.remainingQuantity = parseInt(data.remainingQuantity, 10);
    }

    if (data.unitCost !== undefined) {
      updates.unitCost = data.unitCost ? parseFloat(data.unitCost) : null;
    }

    if (data.batchNumber !== undefined) {
      updates.batchNumber = data.batchNumber;
    }

    if (data.supplierId !== undefined) {
      updates.supplierId = data.supplierId;
    }

    if (data.notes !== undefined) {
      updates.notes = data.notes;
    }

    updates.updatedAt = new Date().toISOString();

    // Merge with existing
    var updatedBatch = Object.assign({}, existing, updates);

    // Persist
    var persisted = DBAdapter.write(COLLECTION, batchId, updatedBatch);

    if (!persisted) {
      return {
        success: false,
        error: 'Failed to update batch'
      };
    }

    return {
      success: true,
      batch: persisted
    };
  }

  /**
   * Delete a batch.
   * Only allowed when remainingQuantity equals quantity (nothing consumed).
   *
   * @param {string} batchId — Batch ID
   * @returns {Object} Deletion result
   */
  function deleteBatch(batchId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    if (!batchId) {
      return {
        success: false,
        error: 'Batch ID is required'
      };
    }

    // Get existing batch
    var existing = getBatch(batchId);
    if (!existing) {
      return {
        success: false,
        error: 'Batch not found'
      };
    }

    // Check if deletion is allowed
    if (existing.remainingQuantity !== existing.quantity) {
      return {
        success: false,
        error: 'Batch cannot be deleted. Remaining quantity (' + existing.remainingQuantity + ') does not equal original quantity (' + existing.quantity + ')'
      };
    }

    // Delete from database
    var deleted = DBAdapter.delete(COLLECTION, batchId);

    if (!deleted) {
      return {
        success: false,
        error: 'Failed to delete batch'
      };
    }

    return {
      success: true,
      batchId: batchId
    };
  }

  /**
   * Get all batches.
   *
   * @returns {Array<Object>} All batch records
   */
  function getAllBatches() {
    return DBAdapter.query(COLLECTION, {});
  }

  // ── Public API ────────────────────────────────────────

  return {
    // CRUD APIs
    createBatch: createBatch,
    getBatch: getBatch,
    getBatchesByInventory: getBatchesByInventory,
    getBatchesByProduct: getBatchesByProduct,
    updateBatch: updateBatch,
    deleteBatch: deleteBatch,
    getAllBatches: getAllBatches
  };
})();
