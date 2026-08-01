/**
 * Required Column Validator Module
 * IC_Task-6: Required Column Validation
 *
 * Verifies that all required StorePilot fields have been mapped
 * before allowing the import process to continue.
 *
 * Validates ONLY spreadsheet structure (column presence), NOT row data.
 *
 * Usage:
 *   var result = RequiredColumnValidator.validateRequiredColumns(mapping);
 *   // result = {
 *   //   passed: false,
 *   //   missingRequired: [{ field: "Product Name", required: true }],
 *   //   summary: "Validation failed. 1 required field missing."
 *   // }
 */
var RequiredColumnValidator = (function () {
  'use strict';

  /**
   * Validate that all required fields are present in the column mapping.
   *
   * @param {Object} mapping - ColumnMapper result's `mapping` object.
   *   Keys = StorePilot field names, Values = { header, field, confidence, required }
   *
   * @returns {{
   *   passed: boolean,
   *   missingRequired: Array<{ field: string, required: boolean }>,
   *   summary: string
   * }}
   */
  function validateRequiredColumns(mapping) {
    var missing = [];
    var fields = getRequiredFields();

    for (var i = 0; i < fields.length; i++) {
      var field = fields[i];
      if (!mapping || !mapping[field]) {
        missing.push({ field: field, required: true });
      }
    }

    var passed = missing.length === 0;

    var summary;
    if (passed) {
      summary = 'Validation passed. All ' + fields.length + ' required fields are mapped.';
    } else {
      summary = 'Validation failed. ' + missing.length + ' required field' +
                (missing.length === 1 ? '' : 's') + ' missing.';
    }

    return {
      passed: passed,
      missingRequired: missing,
      summary: summary
    };
  }

  function getRequiredFields() {
    var requiredKeys = [];
    if (typeof MissingDataClassifier !== 'undefined') {
      if (typeof MissingDataClassifier.getRules === 'function') {
        requiredKeys = MissingDataClassifier.getRules().requiredFields || [];
      } else if (MissingDataClassifier._CLASSIFICATION_RULES) {
        requiredKeys = MissingDataClassifier._CLASSIFICATION_RULES.requiredFields || [];
      }
    }
    return requiredKeys.map(function (fieldKey) {
      if (typeof ProductSchemaEngine !== 'undefined') {
        var def = ProductSchemaEngine.getFieldDefinition(fieldKey);
        if (def && def.displayName) {
          return def.displayName;
        }
      }
      return fieldKey;
    });
  }

  return {
    validateRequiredColumns: validateRequiredColumns,
    getRequiredFields: getRequiredFields,
    get _REQUIRED_FIELDS() { return getRequiredFields(); }
  };
})();
