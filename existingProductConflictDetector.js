/**
 * Existing Product Conflict Detector
 * IC_Task-13: Existing Product Conflict Detection
 *
 * Detects imported products that already exist in the StorePilot Product database.
 * Detection only — no modifications, no merges, no imports.
 *
 * Only runs in STANDARD_IMPORT mode. Returns empty result for INITIAL_STORE_SETUP.
 *
 * Usage:
 *   var result = ExistingProductConflictDetector.detectExistingProductConflicts({
 *     importMode: 'STANDARD_IMPORT',
 *     dataset: classifiedDataset,
 *     existingProducts: productArray
 *   });
 *   // result = { conflicts: [...], summary: {...} }
 */
var ExistingProductConflictDetector = (function () {
  'use strict';

  /**
   * Normalize a product name for comparison.
   * Same strategy used throughout the Import Center.
   */
  function normalizeName(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  /**
   * Build a hash map of normalized product name → existing product
   * for O(1) lookups during conflict detection.
   *
   * @param {Array} products — Array of existing product objects
   * @returns {Object} { normalizedName: product }
   */
  function buildLookup(products) {
    var lookup = {};
    if (!products || !products.length) return lookup;

    for (var i = 0; i < products.length; i++) {
      var p = products[i];
      var name = p.productName || p.name || p.Name || '';
      var normalized = normalizeName(name);
      if (normalized) {
        lookup[normalized] = p;
      }
    }
    return lookup;
  }

  /**
   * Detect conflicts between imported dataset and existing products.
   *
   * @param {Object} opts
   * @param {string} opts.importMode      — 'STANDARD_IMPORT' or 'INITIAL_STORE_SETUP'
   * @param {Array}  opts.dataset         — Classified dataset records
   * @param {Array}  opts.existingProducts — Current StorePilot product collection
   *
   * @returns {{
   *   conflicts: Array<Object>,
   *   summary: { totalImported, totalMatches, totalNew, totalConflicts }
   * }}
   */
  function detectExistingProductConflicts(opts) {
    var importMode = opts.importMode;
    var dataset = opts.dataset || [];
    var existingProducts = opts.existingProducts || [];

    // Skip for INITIAL_STORE_SETUP — no database to compare against
    if (importMode !== 'STANDARD_IMPORT') {
      return {
        conflicts: [],
        summary: {
          totalImported: dataset.length,
          totalMatches: 0,
          totalNew: dataset.length,
          totalConflicts: 0
        }
      };
    }

    var lookup = buildLookup(existingProducts);
    var conflicts = [];
    var matchCount = 0;
    var now = new Date().toISOString();

    for (var i = 0; i < dataset.length; i++) {
      var record = dataset[i];
      var product = record.product || {};
      var name = product.productName || '';
      var normalized = normalizeName(name);

      if (!normalized) continue;

      var existing = lookup[normalized];
      if (existing) {
        matchCount++;
        conflicts.push({
          conflictId: conflicts.length + 1,
          existingProductId: existing.id || existing.productId || null,
          existingProductName: existing.productName || existing.name || existing.Name || name,
          importedRecord: record,
          importedRowNumber: record.rowNum,
          matchingField: 'productName',
          detectionReason: 'Product name matches an existing database record.',
          detectionTimestamp: now,
          metadata: {}
        });
      }
    }

    return {
      conflicts: conflicts,
      summary: {
        totalImported: dataset.length,
        totalMatches: matchCount,
        totalNew: dataset.length - matchCount,
        totalConflicts: conflicts.length
      }
    };
  }

  return {
    detectExistingProductConflicts: detectExistingProductConflicts,
    _normalizeName: normalizeName,
    _buildLookup: buildLookup
  };
})();
