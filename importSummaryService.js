/**
 * Import Summary Service
 * IC_Task-19: Import Summary & Completion
 *
 * Generates the final Import Summary after an Import Batch has completed.
 * This service does NOT perform additional analysis, modify the database,
 * or update batches. Its only responsibility is generating the final summary.
 *
 * Usage:
 *   var summary = ImportSummaryService.generateImportSummary({
 *     importBatch: { ... },
 *     importAnalysisReport: { ... },
 *     readyCommitResult: { ... },
 *     incompleteCommitResult: { ... }
 *   });
 */
var ImportSummaryService = (function () {
  'use strict';

  // ── Overall Status Constants ──────────────────────────
  var OVERALL_STATUS = {
    COMPLETED_SUCCESSFULLY: 'Completed Successfully',
    COMPLETED_WITH_WARNINGS: 'Completed With Warnings',
    FAILED: 'Failed'
  };

  // ── Next Action Types ─────────────────────────────────
  var ACTION_TYPES = {
    REVIEW_DUPLICATES: 'review_duplicates',
    REVIEW_CONFLICTS: 'review_conflicts',
    COMPLETE_INACTIVE: 'complete_inactive',
    CONTINUE_TO_HISTORY: 'continue_to_history',
    RETRY_FAILED: 'retry_failed'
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
   * Format a Date object or ISO string to a human-readable format.
   */
  function formatDate(date) {
    if (!date) return null;
    if (typeof date === 'string') {
      date = new Date(date);
    }
    if (!(date instanceof Date) || isNaN(date.getTime())) return null;
    return date.toISOString();
  }

  /**
   * Format duration in milliseconds to a human-readable string.
   */
  function formatDuration(ms) {
    if (ms === null || ms === undefined || typeof ms !== 'number') return null;

    if (ms < 1000) return ms + 'ms';
    if (ms < 60000) return (ms / 1000).toFixed(1) + 's';

    var minutes = Math.floor(ms / 60000);
    var seconds = Math.floor((ms % 60000) / 1000);
    return minutes + 'm ' + seconds + 's';
  }

  // ── Section Builders ──────────────────────────────────

  /**
   * Build the Import Overview section.
   * Extracts timing and batch information.
   */
  function buildImportOverview(opts) {
    var batch = opts.importBatch || {};
    var stats = batch.statistics || {};

    return {
      importBatchId: str(batch.id) || 'unknown',
      importMode: str(batch.importMode) || 'Unknown',
      importStarted: formatDate(batch.startedAt),
      importCompleted: formatDate(batch.completedAt),
      totalDuration: formatDuration(batch.duration)
    };
  }

  /**
   * Build the Products section.
   * Consolidates all product-related statistics.
   */
  function buildProductsSummary(opts) {
    var batch = opts.importBatch || {};
    var stats = batch.statistics || {};
    var readyResult = opts.readyCommitResult || {};
    var incompleteResult = opts.incompleteCommitResult || {};

    // Combine commit results for accurate totals
    var totalImported = num(readyResult.committed) + num(incompleteResult.committed);
    var totalFailed = num(readyResult.failed) + num(incompleteResult.failed);
    var totalSkipped = num(readyResult.skipped) + num(incompleteResult.skipped);

    return {
      totalSpreadsheetRows: num(stats.totalSpreadsheetRows),
      successfullyImported: totalImported,
      importedAsInactive: num(incompleteResult.committed),
      skipped: totalSkipped,
      failed: totalFailed,
      // Detailed failures if needed
      failureDetails: (readyResult.failures || []).concat(incompleteResult.failures || [])
    };
  }

  /**
   * Build the Review Required section.
   * Summarizes items that need user attention.
   */
  function buildReviewSummary(opts) {
    var batch = opts.importBatch || {};
    var stats = batch.statistics || {};
    var report = opts.importAnalysisReport || {};

    var duplicateSummary = report.duplicateSummary || {};
    var conflictSummary = report.conflictSummary || {};
    var similaritySummary = report.similaritySummary || {};
    var classificationSummary = report.classificationSummary || {};

    return {
      existingProductConflicts: num(conflictSummary.existingProductConflicts) || num(stats.existingProductConflicts),
      duplicateGroups: num(duplicateSummary.duplicateGroups) || num(stats.duplicateGroups),
      similarProductGroups: num(similaritySummary.potentialSimilarProducts) || num(stats.similarProductGroups),
      incompleteProducts: num(classificationSummary.incompleteProducts) || num(stats.incompleteProducts),
      // Provide lists for detailed review
      conflictDetails: conflictSummary.conflicts || [],
      duplicateGroupDetails: duplicateSummary.groups || [],
      similarityGroupDetails: similaritySummary.groups || []
    };
  }

  /**
   * Determine overall status using centralized rules.
   * Status is determined based on commit results and review requirements.
   */
  function determineOverallStatus(opts) {
    var products = opts._productsSummary || {};
    var review = opts._reviewSummary || {};

    // Failed if all products failed to commit
    if (products.successfullyImported === 0 && products.failed > 0) {
      return OVERALL_STATUS.FAILED;
    }

    // Warnings if any items need review
    var hasWarnings = (
      review.existingProductConflicts > 0 ||
      review.duplicateGroups > 0 ||
      review.similarProductGroups > 0 ||
      review.incompleteProducts > 0 ||
      products.failed > 0
    );

    if (hasWarnings) {
      return OVERALL_STATUS.COMPLETED_WITH_WARNINGS;
    }

    return OVERALL_STATUS.COMPLETED_SUCCESSFULLY;
  }

  /**
   * Generate recommended next actions based on the import results.
   * Returns structured data, not hardcoded UI text.
   */
  function buildNextActions(opts) {
    var products = opts._productsSummary || {};
    var review = opts._reviewSummary || {};
    var actions = [];

    // Review duplicates
    if (review.duplicateGroups > 0) {
      actions.push({
        type: ACTION_TYPES.REVIEW_DUPLICATES,
        priority: 'high',
        count: review.duplicateGroups,
        data: {
          groups: review.duplicateGroupDetails
        }
      });
    }

    // Review conflicts
    if (review.existingProductConflicts > 0) {
      actions.push({
        type: ACTION_TYPES.REVIEW_CONFLICTS,
        priority: 'high',
        count: review.existingProductConflicts,
        data: {
          conflicts: review.conflictDetails
        }
      });
    }

    // Complete inactive products
    if (review.incompleteProducts > 0 || products.importedAsInactive > 0) {
      actions.push({
        type: ACTION_TYPES.COMPLETE_INACTIVE,
        priority: 'medium',
        count: review.incompleteProducts || products.importedAsInactive,
        data: {}
      });
    }

    // Retry failed products
    if (products.failed > 0) {
      actions.push({
        type: ACTION_TYPES.RETRY_FAILED,
        priority: 'low',
        count: products.failed,
        data: {
          failures: products.failureDetails
        }
      });
    }

    // Continue to history (always available)
    actions.push({
      type: ACTION_TYPES.CONTINUE_TO_HISTORY,
      priority: 'low',
      count: 1,
      data: {}
    });

    return actions;
  }

  // ─────────────────────────────────────────────
  // Public API
  // ─────────────────────────────────────────────

  /**
   * Generate the Import Summary.
   *
   * This function does NOT perform additional analysis.
   * It only consolidates existing results into a structured summary.
   *
   * @param {Object} opts
   * @param {Object} opts.importBatch             — Import Batch record
   * @param {Object} opts.importAnalysisReport    — Import Analysis Report
   * @param {Object} opts.readyCommitResult       — DatabaseCommitEngine.commitReadyProducts result
   * @param {Object} opts.incompleteCommitResult  — DatabaseCommitEngine.commitIncompleteProducts result
   *
   * @returns {Object} Structured Import Summary
   */
  function generateImportSummary(opts) {
    opts = opts || {};

    // Build summaries first (needed for status determination)
    var productsSummary = buildProductsSummary(opts);
    var reviewSummary = buildReviewSummary(opts);

    // Determine overall status
    var overallStatus = determineOverallStatus({
      _productsSummary: productsSummary,
      _reviewSummary: reviewSummary
    });

    // Build next actions
    var nextActions = buildNextActions({
      _productsSummary: productsSummary,
      _reviewSummary: reviewSummary
    });

    return {
      importOverview: buildImportOverview(opts),
      products: productsSummary,
      reviewRequired: reviewSummary,
      overallStatus: overallStatus,
      nextActions: nextActions,
      generatedAt: new Date().toISOString()
    };
  }

  return {
    generateImportSummary: generateImportSummary,
    OVERALL_STATUS: OVERALL_STATUS,
    ACTION_TYPES: ACTION_TYPES
  };
})();
