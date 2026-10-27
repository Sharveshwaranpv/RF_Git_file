/**
 * Database Commit Engine
 * IC_Task-16: Import Ready Products
 * IC_Task-17: Import Incomplete Products as Inactive
 *
 * Creates Product records for READY_TO_IMPORT and INCOMPLETE_PRODUCT classifications.
 * Trusts previous analysis — does NOT repeat validation, duplicate detection,
 * or conflict detection.
 *
 * Usage (Ready):
 *   var result = DatabaseCommitEngine.commitReadyProducts({ ... });
 *
 * Usage (Incomplete):
 *   var result = DatabaseCommitEngine.commitIncompleteProducts({ ... });
 */
var DatabaseCommitEngine = (function () {
  'use strict';

  /**
   * Classification constants.
   * Matches MissingDataClassifier.CLASSIFICATIONS
   */
  var READY_TO_IMPORT = 'READY_TO_IMPORT';
  var INCOMPLETE_PRODUCT = 'INCOMPLETE_PRODUCT';

  /**
   * A product record must carry a usable (non-blank) name before it can be
   * committed. Blank-name rows have nothing meaningful to import and must
   * never reach ProductService.createProduct(). Used by both commit flows.
   */
  function _hasUsableName(product) {
    return !!product && typeof String(product.productName || '').trim() === 'string' &&
      String(product.productName || '').trim().length > 0;
  }

  /**
   * Map an import record's product fields to the ProductService.createProduct() format.
   *
   * @param {Object} product — Normalized product from DatasetAnalysisEngine
   * @returns {Object} Payload for ProductService.createProduct()
   */
  function mapToProductPayload(product) {
    return {
      name: product.productName || '',
      cat: product.category || '',
      sub: product.subCategory || '',
      brand: product.brand || '',
      description: product.description || '',
      sku: product.sku || '',
      barcode: product.barcode || '',
      purchasePrice: product.purchasePrice,
      sellingPrice: product.sellingPrice,
      gst: product.gst,
      currentStock: product.currentStock,
      minStock: product.minimumStock,
      defaultSellingUnit: product.sellingUnit || product.baseUnit || 'piece',
      rack: product.rack || '',
      row: product.row,
      col: product.column || '',
      status: product.status || 'active',
      supplier: product.supplier || '',
      notes: product.notes || ''
    };
  }

  /**
   * Check whether a product record is eligible for import.
   * Must be READY_TO_IMPORT and not part of a duplicate group or conflict.
   *
   * @param {Object} record — Dataset record
   * @param {Object} duplicateRowSet — { rowNum: true } for duplicate rows
   * @param {Object} conflictRowSet — { rowNum: true } for conflict rows
   * @returns {boolean}
   */
  function isEligible(record, duplicateRowSet, conflictRowSet) {
    if (record.classification !== READY_TO_IMPORT) return false;
    if (duplicateRowSet[record.rowNum]) return false;
    if (conflictRowSet[record.rowNum]) return false;
    return true;
  }

  /**
   * Build a set of row numbers from an array of groups/conflicts.
   * Each entry may have `rowNumbers` (array) or `importedRowNumber` (single).
   */
  function buildRowSet(items, key) {
    var set = {};
    if (!items || !items.length) return set;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (item[key]) {
        set[item[key]] = true;
      }
      if (item.rowNumbers) {
        for (var r = 0; r < item.rowNumbers.length; r++) {
          set[item.rowNumbers[r]] = true;
        }
      }
    }
    return set;
  }

  /**
   * Commit all eligible products to the database.
   *
   * @param {Object} opts
   * @param {Array}  opts.dataset          — Classified dataset records
   * @param {string} opts.batchId           — Import batch identifier (optional)
   * @param {Array}  opts.duplicateGroups   — InternalDuplicateDetector groups (optional)
   * @param {Array}  opts.conflictRecords   — ExistingProductConflictDetector conflicts (optional)
   *
   * @returns {{
   *   committed: number,
   *   failed: number,
   *   skipped: number,
   *   failures: Array<{ rowNumber, productName, error }>,
   *   importedProductIds: Array<string>,
   *   timestamp: string,
   *   batchId: string
   * }}
   */
  function commitReadyProducts(opts) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    var dataset = opts.dataset || [];
    var batchId = opts.batchId || 'import_' + Date.now();
    var duplicateGroups = opts.duplicateGroups || [];
    var conflictRecords = opts.conflictRecords || [];

    // Build exclusion sets
    var duplicateRowSet = buildRowSet(duplicateGroups, 'rowNumber');
    var conflictRowSet = buildRowSet(conflictRecords, 'importedRowNumber');

    var committed = 0;
    var failed = 0;
    var skipped = 0;
    var failures = [];
    var importedIds = [];
    var now = new Date().toISOString();

    for (var i = 0; i < dataset.length; i++) {
      var record = dataset[i];

      // Skip non-eligible products
      if (!isEligible(record, duplicateRowSet, conflictRowSet)) {
        skipped++;
        continue;
      }

      var product = record.product || {};

      // Blank-name rows cannot be imported — reject before createProduct.
      if (!_hasUsableName(product)) {
        failed++;
        failures.push({
          rowNumber: record.rowNum,
          productName: String(product.productName || '').trim(),
          error: 'Product name is missing or blank. Cannot import.'
        });
        continue;
      }

      var payload = mapToProductPayload(product);

      // Attach batch ID to product record
      payload.importBatchId = batchId;

      try {
        var result = null;
        if (typeof ProductService !== 'undefined' && ProductService.createProduct) {
          result = ProductService.createProduct(payload);
        }

        if (result) {
          committed++;
          importedIds.push(result.id || result.productId || null);
        } else {
          // createProduct returned null (auth fail, validation fail, etc.)
          failed++;
          failures.push({
            rowNumber: record.rowNum,
            productName: product.productName || '(unknown)',
            error: 'Product creation returned null. Check authorization and validation.'
          });
        }
      } catch (e) {
        failed++;
        failures.push({
          rowNumber: record.rowNum,
          productName: product.productName || '(unknown)',
          error: e.message || String(e)
        });
      }
    }

    // Update batch with product references
    if (importedIds.length > 0 && typeof ImportBatchService !== 'undefined') {
      ImportBatchService.addProductReferences(batchId, importedIds);
    }

    return {
      committed: committed,
      failed: failed,
      skipped: skipped,
      failures: failures,
      importedProductIds: importedIds,
      timestamp: now,
      batchId: batchId
    };
  }

  /**
   * Check whether a product record is eligible for incomplete import.
   * Must be INCOMPLETE_PRODUCT and not part of a duplicate group or conflict.
   *
   * @param {Object} record — Dataset record
   * @param {Object} duplicateRowSet — { rowNum: true } for duplicate rows
   * @param {Object} conflictRowSet — { rowNum: true } for conflict rows
   * @returns {boolean}
   */
  function isEligibleIncomplete(record, duplicateRowSet, conflictRowSet) {
    if (record.classification !== INCOMPLETE_PRODUCT) return false;
    if (duplicateRowSet[record.rowNum]) return false;
    if (conflictRowSet[record.rowNum]) return false;
    return true;
  }

  /**
   * Build incomplete product metadata for future activation workflows.
   *
   * @param {Object} record — Dataset record
   * @param {string} batchId — Import batch identifier
   * @returns {Object} Metadata describing why the product is incomplete
   */
  function buildIncompleteMetadata(record, batchId) {
    var product = record.product || {};
    var missingFields = [];

    // Detect which required fields are missing
    if (!product.productName) missingFields.push('productName');
    if (product.sellingPrice === null || product.sellingPrice === undefined || product.sellingPrice === '') {
      missingFields.push('sellingPrice');
    }

    return {
      importSource: 'Import Center',
      importBatchId: batchId,
      importTimestamp: new Date().toISOString(),
      originalRowNumber: record.rowNum,
      classificationReason: record.classificationReason || 'Missing required business information.',
      missingFields: missingFields,
      incompleteMetadataVersion: 1
    };
  }

  /**
   * Commit all INCOMPLETE_PRODUCT records to the database with Status = Inactive.
   *
   * @param {Object} opts
   * @param {Array}  opts.dataset          — Classified dataset records
   * @param {string} opts.batchId           — Import batch identifier (optional)
   * @param {Array}  opts.duplicateGroups   — InternalDuplicateDetector groups (optional)
   * @param {Array}  opts.conflictRecords   — ExistingProductConflictDetector conflicts (optional)
   *
   * @returns {{
   *   eligible: number,
   *   committed: number,
   *   failed: number,
   *   skipped: number,
   *   failures: Array<{ rowNumber, productName, error }>,
   *   importedProductIds: Array<string>,
   *   timestamp: string,
   *   batchId: string
   * }}
   */
  function commitIncompleteProducts(opts) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    var dataset = opts.dataset || [];
    var batchId = opts.batchId || 'import_' + Date.now();
    var duplicateGroups = opts.duplicateGroups || [];
    var conflictRecords = opts.conflictRecords || [];

    // Build exclusion sets
    var duplicateRowSet = buildRowSet(duplicateGroups, 'rowNumber');
    var conflictRowSet = buildRowSet(conflictRecords, 'importedRowNumber');

    var eligible = 0;
    var committed = 0;
    var failed = 0;
    var skipped = 0;
    var failures = [];
    var importedIds = [];
    var now = new Date().toISOString();

    for (var i = 0; i < dataset.length; i++) {
      var record = dataset[i];

      // Skip non-eligible products
      if (!isEligibleIncomplete(record, duplicateRowSet, conflictRowSet)) {
        skipped++;
        continue;
      }

      eligible++;
      var product = record.product || {};

      // Blank-name rows cannot be imported — reject before createProduct.
      if (!_hasUsableName(product)) {
        failed++;
        failures.push({
          rowNumber: record.rowNum,
          productName: String(product.productName || '').trim(),
          error: 'Product name is missing or blank. Cannot import.'
        });
        continue;
      }

      var payload = mapToProductPayload(product);

    // Force Status = Inactive for incomplete products
    payload.status = 'inactive';

    // Attach batch ID to product record
    payload.importBatchId = batchId;

    // Attach incomplete metadata
    payload.incompleteMetadata = buildIncompleteMetadata(record, batchId);

    // Signal lightweight validation path for incomplete imports
    payload._isIncompleteImport = true;

    try {
      var result = null;
      if (typeof ProductService !== 'undefined' && ProductService.createProduct) {
        result = ProductService.createProduct(payload);
      }

      if (result) {
        committed++;
        importedIds.push(result.id || result.productId || null);
      } else {
        failed++;
        failures.push({
          rowNumber: record.rowNum,
          productName: product.productName || '(unknown)',
          error: 'Product creation returned null. Check authorization and validation.'
        });
      }
    } catch (e) {
      failed++;
      failures.push({
        rowNumber: record.rowNum,
        productName: product.productName || '(unknown)',
        error: e.message || String(e)
      });
    }
  }

  // Update batch with product references
  if (importedIds.length > 0 && typeof ImportBatchService !== 'undefined') {
    ImportBatchService.addProductReferences(batchId, importedIds);
  }

  return {
    eligible: eligible,
    committed: committed,
    failed: failed,
    skipped: skipped,
    failures: failures,
    importedProductIds: importedIds,
    timestamp: now,
    batchId: batchId
  };
  }

  return {
    commitReadyProducts: commitReadyProducts,
    commitIncompleteProducts: commitIncompleteProducts,
    mapToProductPayload: mapToProductPayload,
    isEligible: isEligible,
    isEligibleIncomplete: isEligibleIncomplete,
    buildIncompleteMetadata: buildIncompleteMetadata,
    READY_TO_IMPORT: READY_TO_IMPORT,
    INCOMPLETE_PRODUCT: INCOMPLETE_PRODUCT
  };
})();
