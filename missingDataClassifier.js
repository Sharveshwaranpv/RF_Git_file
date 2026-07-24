/**
 * Missing Data Classifier
 * IC_Task-12: Missing Data Classification Engine
 *
 * Classifies every Product Record into an import category:
 *   - READY_TO_IMPORT     — sufficient data for import
 *   - INCOMPLETE_PRODUCT  — missing required business info
 *   - NEEDS_REVIEW        — reserved for future tasks
 *
 * Does NOT import, update Firestore, or ask the user for decisions.
 *
 * Usage:
 *   var result = MissingDataClassifier.classifyDataset(dataset);
 *   // result = { dataset: [...], summary: { ready, incomplete, review, total } }
 */
var MissingDataClassifier = (function () {
  'use strict';

  /** Classification constants */
  var CLASSIFICATIONS = {
    READY_TO_IMPORT: 'READY_TO_IMPORT',
    INCOMPLETE_PRODUCT: 'INCOMPLETE_PRODUCT',
    NEEDS_REVIEW: 'NEEDS_REVIEW'
  };

  /**
   * Classification rules — centralized and configurable.
   *
   * A product is INCOMPLETE if it is missing ANY of the fields
   * listed in the `requiredFields` array.
   *
   * To change what makes a product "incomplete": modify this list.
   * Classification logic does NOT need to change.
   *
   * Fields are checked against `product[fieldKey]` where the value
   * is null, undefined, or empty string after normalization.
   */
  var CLASSIFICATION_RULES = {
    requiredFields: ['productName', 'sellingPrice'],
    reasonComplete: 'Product has all required fields.',
    reasonIncomplete: 'Missing required business information.'
  };

  /**
   * Check if a field value is present (non-null, non-empty).
   */
  function hasValue(val) {
    if (val === null || val === undefined) return false;
    var s = String(val).trim();
    return s.length > 0;
  }

  /**
   * Classify a single product record.
   *
   * @param {Object} record — Dataset record: { rowNum, product, original, ... }
   * @returns {{ classification: string, reason: string }}
   */
  function classifyRecord(record) {
    var product = record.product || {};
    var rules = CLASSIFICATION_RULES;
    var missing = [];

    for (var i = 0; i < rules.requiredFields.length; i++) {
      var field = rules.requiredFields[i];
      if (!hasValue(product[field])) {
        missing.push(field);
      }
    }

    if (missing.length === 0) {
      return {
        classification: CLASSIFICATIONS.READY_TO_IMPORT,
        reason: rules.reasonComplete
      };
    }

    return {
      classification: CLASSIFICATIONS.INCOMPLETE_PRODUCT,
      reason: rules.reasonIncomplete + ' Missing: ' + missing.join(', ') + '.'
    };
  }

  /**
   * Classify every record in the dataset.
   *
   * Enriches each record with:
   *   - classification
   *   - classificationReason
   *   - classifiedAt (timestamp)
   *   - classificationMetadata (placeholder for future)
   *
   * @param {Array} dataset — Array of records from DatasetAnalysisEngine
   * @returns {{
   *   dataset: Array<Object>,
   *   summary: { ready: number, incomplete: number, review: number, total: number }
   * }}
   */
  function classifyDataset(dataset) {
    if (!dataset || !dataset.length) {
      return {
        dataset: [],
        summary: { ready: 0, incomplete: 0, review: 0, total: 0 }
      };
    }

    var ready = 0;
    var incomplete = 0;
    var review = 0;
    var now = new Date().toISOString();

    for (var i = 0; i < dataset.length; i++) {
      var record = dataset[i];
      var result = classifyRecord(record);

      record.classification = result.classification;
      record.classificationReason = result.reason;
      record.classifiedAt = now;
      record.classificationMetadata = {};

      switch (result.classification) {
        case CLASSIFICATIONS.READY_TO_IMPORT:
          ready++;
          break;
        case CLASSIFICATIONS.INCOMPLETE_PRODUCT:
          incomplete++;
          break;
        case CLASSIFICATIONS.NEEDS_REVIEW:
          review++;
          break;
      }
    }

    return {
      dataset: dataset,
      summary: {
        ready: ready,
        incomplete: incomplete,
        review: review,
        total: dataset.length
      }
    };
  }

  /**
   * Get the current classification rules (read-only).
   */
  function getRules() {
    return {
      requiredFields: CLASSIFICATION_RULES.requiredFields.slice(),
      reasonComplete: CLASSIFICATION_RULES.reasonComplete,
      reasonIncomplete: CLASSIFICATION_RULES.reasonIncomplete
    };
  }

  return {
    classifyDataset: classifyDataset,
    classifyRecord: classifyRecord,
    getRules: getRules,
    CLASSIFICATIONS: CLASSIFICATIONS,
    _CLASSIFICATION_RULES: CLASSIFICATION_RULES
  };
})();
