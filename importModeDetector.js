/**
 * Import Mode Detector Module
 * IC_Task-8: Import Mode Detection
 *
 * Determines which import workflow to use before processing begins.
 *
 * Two modes:
 *   1. INITIAL_STORE_SETUP — Product database is empty (first import)
 *   2. STANDARD_IMPORT     — Product database has existing products
 *
 * Usage:
 *   var result = ImportModeDetector.detectImportMode();
 *   // result = {
 *   //   mode: 'INITIAL_STORE_SETUP',
 *   //   reason: 'No existing products found.',
 *   //   productCount: 0
 *   // }
 */
var ImportModeDetector = (function () {
  'use strict';

  /** Import mode constants */
  var MODES = {
    INITIAL_STORE_SETUP: 'INITIAL_STORE_SETUP',
    STANDARD_IMPORT: 'STANDARD_IMPORT'
  };

  /** Reason messages keyed by mode */
  var REASONS = {
    INITIAL_STORE_SETUP: 'No existing products found.',
    STANDARD_IMPORT: 'Existing product records detected.'
  };

  /**
   * Get the current product count from the database.
   * Queries ProductService.getAllProducts() — the single source of truth.
   * Returns 0 if ProductService is unavailable.
   */
  function getProductCount() {
    try {
      if (typeof ProductService !== 'undefined' && ProductService.getAllProducts) {
        var products = ProductService.getAllProducts();
        return Array.isArray(products) ? products.length : 0;
      }
    } catch (e) {
      // If ProductService is not yet loaded or throws, treat as empty
    }
    return 0;
  }

  /**
   * Detect the import mode based on current database state.
   *
   * @returns {{
   *   mode: string,
   *   reason: string,
   *   productCount: number
   * }}
   */
  function detectImportMode() {
    var count = getProductCount();
    var mode = count === 0 ? MODES.INITIAL_STORE_SETUP : MODES.STANDARD_IMPORT;
    var reason = count === 0 ? REASONS.INITIAL_STORE_SETUP : REASONS.STANDARD_IMPORT;

    return {
      mode: mode,
      reason: reason,
      productCount: count
    };
  }

  return {
    detectImportMode: detectImportMode,
    MODES: MODES,
    _getProductCount: getProductCount
  };
})();
