/**
 * Product ↔ Inventory Integration
 * INV_Task-3: Product ↔ Inventory Integration
 *
 * Connects the Product module with the Inventory module while keeping both
 * modules independent. Every Product should have one corresponding Inventory
 * record. The relationship is managed automatically.
 *
 * Integration Rules:
 *   - When a Product is created → Automatically create an Inventory record
 *   - When a Product is deleted → Automatically delete its Inventory record
 *   - Updating Product must NOT modify Inventory
 *   - Updating Inventory must NOT modify Product
 *
 * Usage:
 *   // This service automatically integrates with ProductService
 *   // No manual initialization required
 */
var ProductInventoryIntegration = (function () {
  'use strict';

  // ── Default Inventory Values ───────────────────────────
  var DEFAULT_INVENTORY = {
    currentStock: 0,
    reservedStock: 0,
    availableStock: 0,
    damagedStock: 0,
    minimumStock: 0,
    maximumStock: null,
    reorderLevel: 0,
    averageCost: null,
    lastCountedAt: null,
    lastMovementAt: null
  };

  // ── Integration State ──────────────────────────────────
  var _initialized = false;
  var _hooks = {
    afterCreate: null,
    afterDelete: null,
    afterRestore: null
  };

  // ── Service Access ─────────────────────────────────────

  /**
   * Get InventoryService instance.
   */
  function _getInventoryService() {
    return typeof InventoryService !== 'undefined' ? InventoryService : null;
  }

  /**
   * Get ProductService instance.
   */
  function _getProductService() {
    return typeof ProductService !== 'undefined' ? ProductService : null;
  }

  // ── Inventory Operations ───────────────────────────────

  /**
   * Create an Inventory record for a Product.
   *
   * @param {string} productId — Product ID
   * @param {Object} [data] — Additional inventory data
   * @returns {Object|null} Created inventory or null on failure
   */
  function _createInventoryForProduct(productId, data) {
    var inventoryService = _getInventoryService();
    if (!inventoryService) {
      console.warn('ProductInventoryIntegration: InventoryService not available');
      return null;
    }

    // Check if inventory already exists
    if (inventoryService.inventoryExists(productId)) {
      return inventoryService.getInventory(productId);
    }

    // Create inventory with default values
    var inventoryData = {
      productId: productId,
      ...DEFAULT_INVENTORY,
      ...(data || {})
    };

    return inventoryService.createInventory(inventoryData);
  }

  /**
   * Delete Inventory record for a Product.
   * Uses soft delete by marking inventory as inactive.
   *
   * @param {string} productId — Product ID
   * @returns {boolean} True if deleted, false otherwise
   */
  function _deleteInventoryForProduct(productId) {
    var inventoryService = _getInventoryService();
    if (!inventoryService) {
      console.warn('ProductInventoryIntegration: InventoryService not available');
      return false;
    }

    var inventory = inventoryService.getInventory(productId);
    if (!inventory) {
      return false;
    }

    // Soft delete - mark as inactive
    inventoryService.updateInventory(productId, {
      isActive: false,
      updatedAt: new Date().toISOString()
    });

    return true;
  }

  /**
   * Restore Inventory record for a Product.
   *
   * @param {string} productId — Product ID
   * @returns {Object|null} Restored inventory or null
   */
  function _restoreInventoryForProduct(productId) {
    var inventoryService = _getInventoryService();
    if (!inventoryService) {
      console.warn('ProductInventoryIntegration: InventoryService not available');
      return null;
    }

    var inventory = inventoryService.getInventory(productId);
    if (!inventory) {
      // Create inventory if it doesn't exist
      return _createInventoryForProduct(productId);
    }

    // Restore - mark as active
    return inventoryService.updateInventory(productId, {
      isActive: true,
      updatedAt: new Date().toISOString()
    });
  }

  // ── Hook Registration ──────────────────────────────────

  /**
   * Register hooks for Product lifecycle events.
   * These hooks are called after ProductService operations.
   */
  function _registerHooks() {
    var productService = _getProductService();
    if (!productService) {
      console.warn('ProductInventoryIntegration: ProductService not available');
      return;
    }

    // Store original functions
    var originalCreateProduct = productService.createProduct;
    var originalDeleteProduct = productService.deleteProduct;
    var originalRestoreProduct = productService.restoreProduct;

    // Wrap createProduct to add inventory creation
    productService.createProduct = function (productData) {
      var result = originalCreateProduct.call(productService, productData);

      if (result && result.id) {
        // Create inventory for the new product
        _createInventoryForProduct(result.id);
      }

      return result;
    };

    // Wrap deleteProduct to add inventory deletion
    productService.deleteProduct = function (productId) {
      var result = originalDeleteProduct.call(productService, productId);

      if (result) {
        // Delete inventory for the deleted product
        _deleteInventoryForProduct(productId);
      }

      return result;
    };

    // Wrap restoreProduct to add inventory restoration
    productService.restoreProduct = function (productId) {
      var result = originalRestoreProduct.call(productService, productId);

      if (result) {
        // Restore inventory for the restored product
        _restoreInventoryForProduct(productId);
      }

      return result;
    };

    _hooks.afterCreate = productService.createProduct;
    _hooks.afterDelete = productService.deleteProduct;
    _hooks.afterRestore = productService.restoreProduct;
  }

  // ── Initialization ─────────────────────────────────────

  /**
   * Initialize the Product-Inventory integration.
   * This should be called after both ProductService and InventoryService are available.
   */
  function init() {
    if (_initialized) {
      return;
    }

    // Wait for services to be available
    if (typeof ProductService === 'undefined' || typeof InventoryService === 'undefined') {
      // Retry after a short delay
      setTimeout(init, 100);
      return;
    }

    _registerHooks();
    _initialized = true;

    console.log('ProductInventoryIntegration: Initialized');
  }

  /**
   * Check if integration is initialized.
   *
   * @returns {boolean}
   */
  function isInitialized() {
    return _initialized;
  }

  // ── Public API ────────────────────────────────────────

  /**
   * Manually create inventory for an existing product.
   * Useful for products created before integration was initialized.
   *
   * @param {string} productId — Product ID
   * @param {Object} [data] — Additional inventory data
   * @returns {Object|null} Created inventory or null
   */
  function ensureInventoryExists(productId, data) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    return _createInventoryForProduct(productId, data);
  }

  /**
   * Get inventory for a product.
   *
   * @param {string} productId — Product ID
   * @returns {Object|null} Inventory record or null
   */
  function getProductInventory(productId) {
    var inventoryService = _getInventoryService();
    if (!inventoryService) return null;
    return inventoryService.getInventory(productId);
  }

  /**
   * Check if a product has inventory.
   *
   * @param {string} productId — Product ID
   * @returns {boolean}
   */
  function productHasInventory(productId) {
    var inventoryService = _getInventoryService();
    if (!inventoryService) return false;
    return inventoryService.inventoryExists(productId);
  }

  return {
    // Initialization
    init: init,
    isInitialized: isInitialized,

    // Integration APIs
    ensureInventoryExists: ensureInventoryExists,
    getProductInventory: getProductInventory,
    productHasInventory: productHasInventory,

    // Constants
    DEFAULT_INVENTORY: DEFAULT_INVENTORY
  };
})();

// Auto-initialize when DOM is ready
if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', function () {
    ProductInventoryIntegration.init();
  });
}
