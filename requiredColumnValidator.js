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
   * Centralized list of required StorePilot Product fields.
   *
   * To make a field required: add its name to this array.
   * To make a field optional: remove its name from this array.
   *
   * Validation logic does NOT need to change when this list is updated.
   */
  var REQUIRED_FIELDS = [
    'Product Name'
  ];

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

    for (var i = 0; i < REQUIRED_FIELDS.length; i++) {
      var field = REQUIRED_FIELDS[i];
      if (!mapping || !mapping[field]) {
        missing.push({ field: field, required: true });
      }
    }

    var passed = missing.length === 0;

    var summary;
    if (passed) {
      summary = 'Validation passed. All ' + REQUIRED_FIELDS.length + ' required fields are mapped.';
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

  /**
   * Get the current list of required fields (read-only copy).
   * Useful for future UI or reporting.
   */
  function getRequiredFields() {
    return REQUIRED_FIELDS.slice();
  }

  return {
    validateRequiredColumns: validateRequiredColumns,
    getRequiredFields: getRequiredFields,
    _REQUIRED_FIELDS: REQUIRED_FIELDS
  };
})();
