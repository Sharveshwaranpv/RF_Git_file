/**
 * Import Pipeline Service
 *
 * Orchestrates the full import pipeline by sequencing:
 * 1. Header Row Detection
 * 2. Header Extraction
 * 3. Column Mapping
 * 4. Required Column Validation
 * 5. Data Type Validation
 * 6. Dataset Building & Classification
 * 7. Mode Detection & Conflict/Duplicate Checks
 * 8. Import Batch Creation
 * 9. Review Queue Creation (if required)
 * 10. Database Committing (Ready and Incomplete Products)
 * 11. Batch Stats Update & Finalization
 *
 * Does NOT manipulate the UI or DOM.
 */
var ImportPipelineService = (function () {
  'use strict';

  // Single source of truth for the Import Pipeline stages
  var STAGES = [
    { key: 'readWorksheet', label: 'Reading worksheet' },
    { key: 'detectHeader', label: 'Detecting header row' },
    { key: 'mapColumns', label: 'Mapping columns' },
    { key: 'validateRequired', label: 'Validating required fields' },
    { key: 'checkDataTypes', label: 'Checking data types' },
    { key: 'buildDataset', label: 'Building dataset' },
    { key: 'classifyProducts', label: 'Classifying products' },
    { key: 'checkDuplicates', label: 'Checking duplicates' },
    { key: 'checkExisting', label: 'Checking existing products' },
    { key: 'checkTypos', label: 'Checking typos' },
    { key: 'createReviewQueue', label: 'Creating review queue' },
    { key: 'commitProducts', label: 'Committing products' },
    { key: 'finalizeImport', label: 'Finalizing import' }
  ];

  var yieldToUI = function () {
    return new Promise(function (resolve) {
      var fn = (typeof window !== 'undefined' && (window.requestAnimationFrame || window.setTimeout)) || setTimeout;
      fn(resolve, 0);
    });
  };

  /**
   * Runs the first 10 stages of the pipeline: Reading to typo detection (pre-commit).
   */
  async function analyze(opts) {
    opts = opts || {};
    var worksheet = opts.worksheet;
    var sheetName = opts.sheetName || 'CSV File';
    var fileName = opts.fileName || '';
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};

    // 1. Reading worksheet
    onProgress('readWorksheet', 'running');
    await yieldToUI();
    if (!worksheet) {
      onProgress('readWorksheet', 'failed');
      return {
        success: false,
        reviewRequired: false,
        importedProducts: 0,
        incompleteProducts: 0,
        reviewQueue: null,
        importBatch: null,
        warnings: [],
        errors: [{ message: 'Worksheet could not be read.' }]
      };
    }
    onProgress('readWorksheet', 'completed');

    // 0. Authorization (one-time check before any processing)
    if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      onProgress('readWorksheet', 'failed');
      return {
        success: false,
        reviewRequired: false,
        importedProducts: 0,
        incompleteProducts: 0,
        reviewQueue: null,
        importBatch: null,
        warnings: [],
        errors: [{ message: 'You do not have permission to import products.' }]
      };
    }

    // 2. Detecting header row
    onProgress('detectHeader', 'running');
    await yieldToUI();
    var detectedHeader = HeaderDetector.detectHeaderRow(worksheet);
    var headerRowIndex = detectedHeader ? detectedHeader.rowIndex : -1;

    if (headerRowIndex < 0) {
      onProgress('detectHeader', 'failed');
      return {
        success: false,
        reviewRequired: false,
        importedProducts: 0,
        incompleteProducts: 0,
        reviewQueue: null,
        importBatch: null,
        warnings: [],
        errors: [{ message: 'No header row detected in the selected worksheet.' }]
      };
    }
    onProgress('detectHeader', 'completed');

    var headers = ImportHeaderService.extractHeaders(worksheet, headerRowIndex);
    var headerRow = headers.map(function (h) { return h.rawName; });

    // 3. Mapping columns
    onProgress('mapColumns', 'running');
    await yieldToUI();
    var mapperResult = ColumnMapper.mapColumns(headerRow);
    var columnMapping = mapperResult.mapping;
    onProgress('mapColumns', 'completed');

    // 4. Validating required fields
    onProgress('validateRequired', 'running');
    await yieldToUI();
    var reqColResult = RequiredColumnValidator.validateRequiredColumns(columnMapping);
    if (!reqColResult.passed) {
      onProgress('validateRequired', 'failed');
      return {
        success: false,
        reviewRequired: false,
        importedProducts: 0,
        incompleteProducts: 0,
        reviewQueue: null,
        importBatch: null,
        warnings: [],
        errors: [{ message: reqColResult.summary }],
        isStructuralError: true,
        missingRequired: reqColResult.missingRequired,
        unmappedColumns: mapperResult.unmapped
      };
    }
    onProgress('validateRequired', 'completed');

    // 5. Checking data types
    onProgress('checkDataTypes', 'running');
    await yieldToUI();
    var validationErrors = [];
    if (typeof DataTypeValidator !== 'undefined') {
      var valResult = DataTypeValidator.validateDataTypes(worksheet, columnMapping, headerRowIndex);
      validationErrors = valResult.errors || [];
    }
    onProgress('checkDataTypes', 'completed');

    // 6. Building dataset
    onProgress('buildDataset', 'running');
    await yieldToUI();
    var analysisResult = DatasetAnalysisEngine.buildDataset({
      sheet: worksheet,
      mapping: columnMapping,
      headerRowIndex: headerRowIndex,
      validationErrors: validationErrors
    });
    var dataset = analysisResult.dataset;
    onProgress('buildDataset', 'completed');

    // 7. Classifying products
    onProgress('classifyProducts', 'running');
    await yieldToUI();
    var classificationResult = MissingDataClassifier.classifyDataset(dataset);
    dataset = classificationResult.dataset;
    onProgress('classifyProducts', 'completed');

    var importModeResult = ImportModeDetector.detectImportMode();
    var importMode = importModeResult.mode;

    var existingProducts = [];
    if (typeof ProductService !== 'undefined' && ProductService.getAllProducts) {
      existingProducts = ProductService.getAllProducts() || [];
    }

    // 8. Checking duplicates
    onProgress('checkDuplicates', 'running');
    await yieldToUI();
    var duplicateResult = InternalDuplicateDetector.detectInternalDuplicates(dataset);
    onProgress('checkDuplicates', 'completed');

    // 9. Checking existing products
    onProgress('checkExisting', 'running');
    await yieldToUI();
    var conflictResult = ExistingProductConflictDetector.detectExistingProductConflicts({
      importMode: importMode,
      dataset: dataset,
      existingProducts: existingProducts
    });
    onProgress('checkExisting', 'completed');

    // 10. Checking typos
    onProgress('checkTypos', 'running');
    await yieldToUI();
    var similarityResult = TypoDetectionEngine.detectSimilarProducts(dataset);
    onProgress('checkTypos', 'completed');

    return {
      success: true,
      worksheet: worksheet,
      sheetName: sheetName,
      fileName: fileName,
      dataset: dataset,
      validationErrors: validationErrors,
      duplicateResult: duplicateResult,
      conflictResult: conflictResult,
      similarityResult: similarityResult,
      importMode: importMode,
      stats: analysisResult.stats
    };
  }

  /**
   * Runs the final 3 stages of the pipeline: review queue creation, committing, and finalizing.
   */
  async function commit(analysis, opts) {
    opts = opts || {};
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};

    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) {
      onProgress('commit', 'failed');
      return {
        success: false,
        importedProducts: 0,
        incompleteProducts: 0,
        reviewQueue: null,
        importBatch: null,
        errors: [{ message: 'You do not have permission to commit imports.' }]
      };
    }

    var dataset = analysis.dataset;
    var importMode = analysis.importMode;
    var sheetName = analysis.sheetName;
    var fileName = analysis.fileName;
    var duplicateResult = analysis.duplicateResult;
    var conflictResult = analysis.conflictResult;
    var similarityResult = analysis.similarityResult;

    // Create Import Batch
    var batch = ImportBatchService.createImportBatch({
      importMode: importMode,
      worksheetName: sheetName,
      sourceFileName: fileName,
      statistics: {
        totalSpreadsheetRows: dataset.length,
        totalParsedProducts: dataset.length,
        duplicateGroups: duplicateResult ? duplicateResult.totalGroups : 0,
        existingProductConflicts: conflictResult ? conflictResult.conflicts.length : 0,
        similarProductGroups: similarityResult ? similarityResult.groups.length : 0
      }
    });
    var batchId = batch.id;

    var hasDuplicates = duplicateResult && duplicateResult.totalGroups > 0;
    var hasConflicts = conflictResult && conflictResult.conflicts && conflictResult.conflicts.length > 0;
    var hasSimilar = similarityResult && similarityResult.groups && similarityResult.groups.length > 0;

    var reviewRequired = hasDuplicates || hasConflicts || hasSimilar;
    var reviewQueue = null;

    // 11. Creating review queue
    onProgress('createReviewQueue', 'running');
    await yieldToUI();
    if (reviewRequired) {
      reviewQueue = ReviewQueueService.createReviewQueue({
        importBatchId: batchId,
        duplicateResult: duplicateResult,
        conflictResult: conflictResult,
        similarityResult: similarityResult
      });
    }
    onProgress('createReviewQueue', 'completed');

    // 12. Committing products
    onProgress('commitProducts', 'running');
    await yieldToUI();
    var readyCommitResult = DatabaseCommitEngine.commitReadyProducts({
      dataset: dataset,
      batchId: batchId,
      duplicateGroups: duplicateResult ? duplicateResult.groups : [],
      conflictRecords: conflictResult ? conflictResult.conflicts : []
    });

    var incompleteCommitResult = DatabaseCommitEngine.commitIncompleteProducts({
      dataset: dataset,
      batchId: batchId,
      duplicateGroups: duplicateResult ? duplicateResult.groups : [],
      conflictRecords: conflictResult ? conflictResult.conflicts : []
    });
    onProgress('commitProducts', 'completed');

    // 13. Finalizing import
    onProgress('finalizeImport', 'running');
    await yieldToUI();
    ImportBatchService.updateImportBatch(batchId, {
      statistics: {
        readyProducts: dataset.filter(function (r) { return r.classification === 'READY_TO_IMPORT'; }).length,
        incompleteProducts: dataset.filter(function (r) { return r.classification === 'INCOMPLETE_PRODUCT'; }).length,
        productsImported: readyCommitResult.committed + incompleteCommitResult.committed,
        failedImports: readyCommitResult.failed + incompleteCommitResult.failed,
        productsSkipped: readyCommitResult.skipped + incompleteCommitResult.skipped
      }
    });

    var finalizedBatch = ImportBatchService.finalizeImportBatch(batchId);
    onProgress('finalizeImport', 'completed');

    return {
      success: true,
      reviewRequired: reviewRequired,
      importedProducts: readyCommitResult.committed,
      incompleteProducts: incompleteCommitResult.committed,
      reviewQueue: reviewQueue,
      importBatch: finalizedBatch,
      duplicateResult: duplicateResult,
      conflictResult: conflictResult,
      similarityResult: similarityResult,
      warnings: [],
      errors: []
    };
  }

  /**
   * Run the full import pipeline on a given worksheet (wrapper for legacy callers).
   */
  async function run(opts) {
    var analysis = await analyze(opts);
    if (!analysis.success) {
      return analysis;
    }
    return await commit(analysis, opts);
  }

  return {
    analyze: analyze,
    commit: commit,
    run: run,
    STAGES: STAGES
  };
})();
