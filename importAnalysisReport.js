/**
 * Import Analysis Report Generator
 * IC_Task-15: Import Analysis Report
 *
 * Collects and consolidates outputs from every Import Intelligence module
 * into one structured report. Does NOT perform analysis — only aggregates.
 *
 * Usage:
 *   var report = ImportAnalysisReport.generateImportAnalysisReport({
 *     importModeResult: ...,
 *     headerValidation: ...,
 *     columnMapping: ...,
 *     requiredColumnValidation: ...,
 *     dataTypeValidation: ...,
 *     datasetAnalysis: ...,
 *     internalDuplicates: ...,
 *     classificationResult: ...,
 *     conflictResult: ...,
 *     similarityResult: ...,
 *     worksheetName: 'Sheet1',
 *     totalRows: 150
 *   });
 */
var ImportAnalysisReport = (function () {
  'use strict';

  /** Health level constants */
  var HEALTH = {
    EXCELLENT: 'Excellent',
    GOOD: 'Good',
    NEEDS_ATTENTION: 'Needs Attention',
    CRITICAL: 'Critical'
  };

  /**
   * Configurable health thresholds.
   * healthScore ranges 0–100. Higher is better.
   *
   * Thresholds:
   *   ≥ 90 → Excellent
   *   ≥ 70 → Good
   *   ≥ 40 → Needs Attention
   *   < 40 → Critical
   */
  var HEALTH_THRESHOLDS = {
    EXCELLENT: 90,
    GOOD: 70,
    NEEDS_ATTENTION: 40
  };

  /**
   * Safely extract a numeric value, defaulting to 0.
   */
  function num(val) {
    if (val === null || val === undefined) return 0;
    return typeof val === 'number' ? val : 0;
  }

  /**
   * Safely extract a string, defaulting to empty.
   */
  function str(val) {
    if (val === null || val === undefined) return '';
    return String(val);
  }

  /**
   * Build the Import Information section.
   */
  function buildImportInfo(opts) {
    return {
      importMode: opts.importModeResult ? str(opts.importModeResult.mode) : 'UNKNOWN',
      worksheetName: str(opts.worksheetName),
      importTimestamp: new Date().toISOString(),
      totalRows: num(opts.totalRows)
    };
  }

  /**
   * Build the Validation Summary section.
   */
  function buildValidationSummary(opts) {
    var reqVal = opts.requiredColumnValidation || {};
    var typeVal = opts.dataTypeValidation || {};

    return {
      requiredColumnStatus: reqVal.passed !== undefined
        ? (reqVal.passed ? 'PASSED' : 'FAILED')
        : 'NOT_CHECKED',
      missingRequiredFields: reqVal.missingRequired || [],
      dataTypeErrors: num(typeVal.totalErrors),
      invalidRows: num(typeVal.totalInvalidRows),
      validRows: num(typeVal.totalValidRows)
    };
  }

  /**
   * Build the Dataset Summary section.
   */
  function buildDatasetSummary(opts) {
    var ds = opts.datasetAnalysis || {};
    var stats = ds.stats || {};

    return {
      totalProductRecords: num(stats.totalRows),
      successfullyParsedRecords: num(stats.parsedRows),
      skippedRecords: num(stats.skippedRows),
      errorRecords: num(stats.errorRows)
    };
  }

  /**
   * Build the Classification Summary section.
   */
  function buildClassificationSummary(opts) {
    var cls = opts.classificationResult || {};
    var summary = cls.summary || {};

    return {
      readyToImport: num(summary.ready),
      incompleteProducts: num(summary.incomplete),
      reservedForReview: num(summary.review),
      totalClassified: num(summary.total)
    };
  }

  /**
   * Build the Duplicate Summary section.
   */
  function buildDuplicateSummary(opts) {
    var dup = opts.internalDuplicates || {};

    return {
      duplicateGroups: num(dup.totalGroups),
      duplicateRows: num(dup.totalDuplicateRows),
      groups: dup.groups || []
    };
  }

  /**
   * Build the Conflict Summary section.
   */
  function buildConflictSummary(opts) {
    var conflict = opts.conflictResult || {};
    var summary = conflict.summary || {};

    return {
      existingProductConflicts: num(summary.totalConflicts),
      totalMatches: num(summary.totalMatches),
      totalNewProducts: num(summary.totalNew),
      conflicts: conflict.conflicts || []
    };
  }

  /**
   * Build the Similarity Summary section.
   */
  function buildSimilaritySummary(opts) {
    var sim = opts.similarityResult || {};
    var groups = sim.groups || [];
    var summary = sim.summary || {};

    // Confidence distribution
    var distribution = { HIGH: 0, MEDIUM: 0, LOW: 0 };
    for (var i = 0; i < groups.length; i++) {
      var level = groups[i].confidence;
      if (distribution.hasOwnProperty(level)) {
        distribution[level]++;
      }
    }

    return {
      potentialSimilarProducts: num(summary.totalGroups),
      totalCompared: num(summary.totalCompared),
      confidenceDistribution: distribution,
      groups: groups
    };
  }

  /**
   * Calculate import health score and level.
   *
   * Scoring factors:
   *   - Required columns present:      +25
   *   - No type validation errors:     +20
   *   - No internal duplicates:        +15
   *   - No existing product conflicts: +15
   *   - Few similarity groups:         +10
   *   - High ready-to-import ratio:    +15
   */
  function calculateHealth(sections) {
    var score = 0;

    // Required columns present (25 pts)
    if (sections.validationSummary.requiredColumnStatus === 'PASSED') {
      score += 25;
    }

    // No type errors (20 pts)
    if (sections.validationSummary.dataTypeErrors === 0) {
      score += 20;
    }

    // No internal duplicates (15 pts)
    if (sections.duplicateSummary.duplicateGroups === 0) {
      score += 15;
    }

    // No existing product conflicts (15 pts)
    if (sections.conflictSummary.existingProductConflicts === 0) {
      score += 15;
    }

    // Few similarity groups — penalty for each group (10 pts max)
    var simGroups = sections.similaritySummary.potentialSimilarProducts;
    score += Math.max(0, 10 - simGroups);

    // Ready-to-import ratio (15 pts)
    var total = sections.classificationSummary.totalClassified;
    var ready = sections.classificationSummary.readyToImport;
    if (total > 0) {
      score += Math.round((ready / total) * 15);
    } else {
      score += 15; // no products = no penalty
    }

    score = Math.min(100, Math.max(0, score));

    var level;
    if (score >= HEALTH_THRESHOLDS.EXCELLENT) level = HEALTH.EXCELLENT;
    else if (score >= HEALTH_THRESHOLDS.GOOD) level = HEALTH.GOOD;
    else if (score >= HEALTH_THRESHOLDS.NEEDS_ATTENTION) level = HEALTH.NEEDS_ATTENTION;
    else level = HEALTH.CRITICAL;

    return { score: score, level: level };
  }

  // ─────────────────────────────────────────────
  // Public API
  // ─────────────────────────────────────────────

  /**
   * Generate the Import Analysis Report.
   *
   * All inputs are optional — missing modules produce safe defaults.
   *
   * @param {Object} opts
   * @param {Object} opts.importModeResult       — ImportModeDetector result
   * @param {Object} opts.headerValidation        — HeaderDetector result
   * @param {Object} opts.columnMapping           — ColumnMapper result
   * @param {Object} opts.requiredColumnValidation — RequiredColumnValidator result
   * @param {Object} opts.dataTypeValidation      — DataTypeValidator result
   * @param {Object} opts.datasetAnalysis         — DatasetAnalysisEngine result
   * @param {Object} opts.internalDuplicates      — InternalDuplicateDetector result
   * @param {Object} opts.classificationResult    — MissingDataClassifier result
   * @param {Object} opts.conflictResult          — ExistingProductConflictDetector result
   * @param {Object} opts.similarityResult        — TypoDetectionEngine result
   * @param {string} opts.worksheetName           — Name of the selected worksheet
   * @param {number} opts.totalRows               — Total rows in worksheet
   *
   * @returns {Object} Structured Import Analysis Report
   */
  function generateImportAnalysisReport(opts) {
    opts = opts || {};

    var sections = {
      importInfo: buildImportInfo(opts),
      validationSummary: buildValidationSummary(opts),
      datasetSummary: buildDatasetSummary(opts),
      classificationSummary: buildClassificationSummary(opts),
      duplicateSummary: buildDuplicateSummary(opts),
      conflictSummary: buildConflictSummary(opts),
      similaritySummary: buildSimilaritySummary(opts)
    };

    var health = calculateHealth(sections);

    return {
      importInfo: sections.importInfo,
      validationSummary: sections.validationSummary,
      datasetSummary: sections.datasetSummary,
      classificationSummary: sections.classificationSummary,
      duplicateSummary: sections.duplicateSummary,
      conflictSummary: sections.conflictSummary,
      similaritySummary: sections.similaritySummary,
      overallImportHealth: health,
      generatedAt: new Date().toISOString()
    };
  }

  return {
    generateImportAnalysisReport: generateImportAnalysisReport,
    HEALTH: HEALTH,
    HEALTH_THRESHOLDS: HEALTH_THRESHOLDS,
    _calculateHealth: calculateHealth
  };
})();
