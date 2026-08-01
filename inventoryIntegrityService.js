/**
 * Inventory Integrity Service
 * INV_Task-4: Automatic Inventory Creation & Data Integrity
 *
 * Guarantees that every active Product always has exactly one valid Inventory record.
 * Implements a dedicated integrity layer that can validate Product ↔ Inventory
 * relationships and repair inconsistencies.
 *
 * This service is intended for maintenance, migrations, imports, and future
 * administrative tools. It must NOT execute automatically.
 *
 * Usage:
 *   var result = InventoryIntegrityService.validateInventoryIntegrity();
 *   var repaired = InventoryIntegrityService.repairMissingInventory();
 *   var hasDupes = InventoryIntegrityService.hasDuplicateInventory(productId);
 *   var repairResult = InventoryIntegrityService.repairDuplicateInventory(productId);
 */
var InventoryIntegrityService = (function () {
  'use strict';

  // ── Service Access ─────────────────────────────────────

  /**
   * Get ProductService instance.
   */
  function _getProductService() {
    return typeof ProductService !== 'undefined' ? ProductService : null;
  }

  /**
   * Get InventoryService instance.
   */
  function _getInventoryService() {
    return typeof InventoryService !== 'undefined' ? InventoryService : null;
  }

  /**
   * Get ProductInventoryIntegration instance.
   */
  function _getProductInventoryIntegration() {
    return typeof ProductInventoryIntegration !== 'undefined' ? ProductInventoryIntegration : null;
  }

  // ── Validation Helpers ─────────────────────────────────

  /**
   * Get all active products (not deleted).
   *
   * @returns {Array<Object>}
   */
  function _getActiveProducts() {
    var productService = _getProductService();
    if (!productService) return [];
    return productService.getAllProducts(false) || [];
  }

  /**
   * Get all inventory records.
   *
   * @returns {Array<Object>}
   */
  function _getAllInventory() {
    var inventoryService = _getInventoryService();
    if (!inventoryService) return [];
    return inventoryService.getAll() || [];
  }

  /**
   * Get inventory records for a specific product.
   *
   * @param {string} productId — Product ID
   * @returns {Array<Object>}
   */
  function _getInventoryForProduct(productId) {
    var inventoryService = _getInventoryService();
    if (!inventoryService) return [];

    var inventory = inventoryService.getInventory(productId);
    return inventory ? [inventory] : [];
  }

  // ── Validation API ─────────────────────────────────────

  /**
   * Validate the entire Product ↔ Inventory relationship.
   * Returns a structured summary including validation results.
   *
   * @returns {Object} Validation result
   */
  function validateInventoryIntegrity() {
    var products = _getActiveProducts();
    var allInventory = _getAllInventory();

    // Build inventory lookup by productId
    var inventoryByProduct = {};
    for (var i = 0; i < allInventory.length; i++) {
      var inv = allInventory[i];
      var productId = inv.productId;
      if (!inventoryByProduct[productId]) {
        inventoryByProduct[productId] = [];
      }
      inventoryByProduct[productId].push(inv);
    }

    var validProducts = 0;
    var missingInventory = [];
    var duplicateInventory = [];
    var invalidRecords = [];

    // Check each active product
    for (var p = 0; p < products.length; p++) {
      var product = products[p];
      var productId = product.id;
      var inventoryList = inventoryByProduct[productId] || [];

      if (inventoryList.length === 0) {
        // Missing inventory
        missingInventory.push({
          productId: productId,
          productName: product.name || '(unknown)'
        });
      } else if (inventoryList.length === 1) {
        // Valid - exactly one inventory record
        validProducts++;
      } else {
        // Duplicate inventory
        duplicateInventory.push({
          productId: productId,
          productName: product.name || '(unknown)',
          count: inventoryList.length,
          inventoryIds: inventoryList.map(function (inv) { return inv.id; })
        });
      }
    }

    // Check for orphan inventory (inventory without active product)
    var activeProductIds = {};
    for (var p = 0; p < products.length; p++) {
      activeProductIds[products[p].id] = true;
    }

    for (var i = 0; i < allInventory.length; i++) {
      var inv = allInventory[i];
      if (!activeProductIds[inv.productId]) {
        invalidRecords.push({
          inventoryId: inv.id,
          productId: inv.productId,
          reason: 'Orphan inventory - no active product'
        });
      }
    }

    return {
      totalProductsChecked: products.length,
      validProducts: validProducts,
      missingInventory: missingInventory,
      duplicateInventory: duplicateInventory,
      invalidRecords: invalidRecords,
      validationTimestamp: new Date().toISOString()
    };
  }

  // ── Repair Missing Inventory ───────────────────────────

  /**
   * Create missing Inventory records using ProductInventoryIntegrationService.
   * Reuses existing initialization logic.
   *
   * @returns {Object} Repair result
   */
  function repairMissingInventory() {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    var validation = validateInventoryIntegrity();
    var missing = validation.missingInventory;
    var repaired = 0;
    var failed = 0;
    var errors = [];

    var integration = _getProductInventoryIntegration();
    if (!integration) {
      return {
        success: false,
        error: 'ProductInventoryIntegration not available',
        repaired: 0,
        failed: missing.length
      };
    }

    for (var i = 0; i < missing.length; i++) {
      var item = missing[i];
      try {
        var result = integration.ensureInventoryExists(item.productId);
        if (result) {
          repaired++;
        } else {
          failed++;
          errors.push({
            productId: item.productId,
            error: 'Failed to create inventory record'
          });
        }
      } catch (e) {
        failed++;
        errors.push({
          productId: item.productId,
          error: e.message || String(e)
        });
      }
    }

    return {
      success: failed === 0,
      repaired: repaired,
      failed: failed,
      errors: errors,
      timestamp: new Date().toISOString()
    };
  }

  // ── Duplicate Detection ────────────────────────────────

  /**
   * Check if a product has duplicate inventory records.
   *
   * @param {string} productId — Product ID
   * @returns {boolean} True if more than one inventory record exists
   */
  function hasDuplicateInventory(productId) {
    var inventoryList = _getInventoryForProduct(productId);
    return inventoryList.length > 1;
  }

  /**
   * Get all inventory records for a product.
   *
   * @param {string} productId — Product ID
   * @returns {Array<Object>}
   */
  function getInventoryRecordsForProduct(productId) {
    return _getInventoryForProduct(productId);
  }

  // ── Duplicate Repair ───────────────────────────────────

  /**
   * Repair duplicate inventory records for a product.
   * Preserves the oldest valid inventory record.
   * Removes duplicate inventory records.
   *
   * @param {string} productId — Product ID
   * @returns {Object} Repair result
   */
  function repairDuplicateInventory(productId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    var inventoryService = _getInventoryService();
    if (!inventoryService) {
      return {
        success: false,
        error: 'InventoryService not available',
        preserved: null,
        removed: 0
      };
    }

    var inventoryList = _getInventoryForProduct(productId);

    if (inventoryList.length <= 1) {
      return {
        success: true,
        preserved: inventoryList[0] || null,
        removed: 0,
        message: 'No duplicates found'
      };
    }

    // Sort by createdAt (oldest first) to preserve the oldest record
    inventoryList.sort(function (a, b) {
      var dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      var dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return dateA - dateB;
    });

    // Preserve the oldest record
    var preserved = inventoryList[0];
    var removed = 0;
    var errors = [];

    // Remove duplicates (keep the first one)
    for (var i = 1; i < inventoryList.length; i++) {
      var duplicate = inventoryList[i];
      try {
        // Merge stock information before removing
        if (duplicate.currentStock > 0 || duplicate.reservedStock > 0) {
          // Add stock to preserved record
          var newCurrentStock = (preserved.currentStock || 0) + (duplicate.currentStock || 0);
          var newReservedStock = (preserved.reservedStock || 0) + (duplicate.reservedStock || 0);
          var newDamagedStock = (preserved.damagedStock || 0) + (duplicate.damagedStock || 0);

          inventoryService.updateInventory(productId, {
            currentStock: newCurrentStock,
            reservedStock: newReservedStock,
            availableStock: Math.max(0, newCurrentStock - newReservedStock),
            damagedStock: newDamagedStock,
            updatedAt: new Date().toISOString()
          });
        }

        // Delete the duplicate record
        inventoryService.deleteInventory(productId, duplicate.variantId);
        removed++;
      } catch (e) {
        errors.push({
          inventoryId: duplicate.id,
          error: e.message || String(e)
        });
      }
    }

    return {
      success: errors.length === 0,
      preserved: preserved,
      removed: removed,
      errors: errors,
      timestamp: new Date().toISOString()
    };
  }

  // ── Full Repair ────────────────────────────────────────

  /**
   * Repair all inventory integrity issues.
   * First repairs missing inventory, then repairs duplicates.
   *
   * @returns {Object} Comprehensive repair result
   */
  function repairAllIntegrityIssues() {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    // First, repair missing inventory
    var missingRepair = repairMissingInventory();

    // Then, check for and repair duplicates
    var products = _getActiveProducts();
    var duplicateRepairs = [];
    var totalDuplicatesRepaired = 0;

    for (var i = 0; i < products.length; i++) {
      var product = products[i];
      if (hasDuplicateInventory(product.id)) {
        var result = repairDuplicateInventory(product.id);
        duplicateRepairs.push({
          productId: product.id,
          productName: product.name || '(unknown)',
          result: result
        });
        totalDuplicatesRepaired += result.removed;
      }
    }

    return {
      missingInventory: missingRepair,
      duplicateRepairs: duplicateRepairs,
      totalDuplicatesRepaired: totalDuplicatesRepaired,
      timestamp: new Date().toISOString()
    };
  }

  // ── Public API ────────────────────────────────────────

  return {
    // Validation
    validateInventoryIntegrity: validateInventoryIntegrity,

    // Repair Missing
    repairMissingInventory: repairMissingInventory,

    // Duplicate Detection
    hasDuplicateInventory: hasDuplicateInventory,
    getInventoryRecordsForProduct: getInventoryRecordsForProduct,

    // Duplicate Repair
    repairDuplicateInventory: repairDuplicateInventory,

    // Full Repair
    repairAllIntegrityIssues: repairAllIntegrityIssues
  };
})();
