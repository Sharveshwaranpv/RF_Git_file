/**
 * Data Type Validator Module
 * IC_Task-7: Data Type Validation
 *
 * Validates that every value in a mapped column matches the expected
 * StorePilot field type. Collects all errors across the entire worksheet.
 *
 * Usage:
 *   var result = DataTypeValidator.validateDataTypes(sheet, mapping, headerRowIndex);
 *   // result = {
 *   //   errors: [{ row, column, field, value, expectedType, status, message }],
 *   //   totalErrors: 3,
 *   //   totalValidRows: 47,
 *   //   totalInvalidRows: 3
 *   // }
 */
var DataTypeValidator = (function () {
  'use strict';

  /**
   * Centralized field type configuration.
   *
   * Keys   = StorePilot field names (must match ColumnMapper dictionary keys)
   * Values = { type: string, nullable: boolean }
   *
   * Types: 'text', 'number', 'decimal'
   *   text    — any non-empty string
   *   number  — integer (positive, negative, or zero)
   *   decimal — integer or decimal (positive, negative, or zero)
   *
   * To add a new field: add an entry here. No validation logic changes needed.
   */
  var FIELD_TYPES = {
    'Product Name':    { type: 'text',    nullable: false },
    'Category':        { type: 'text',    nullable: true },
    'Sub Category':    { type: 'text',    nullable: true },
    'Brand':           { type: 'text',    nullable: true },
    'Description':     { type: 'text',    nullable: true },
    'SKU':             { type: 'text',    nullable: true },
    'Barcode':         { type: 'text',    nullable: true },
    'Purchase Price':  { type: 'decimal', nullable: true },
    'Selling Price':   { type: 'decimal', nullable: false },
    'MRP':             { type: 'decimal', nullable: true },
    'Current Stock':   { type: 'number',  nullable: true },
    'Minimum Stock':   { type: 'number',  nullable: true },
    'Base Unit':       { type: 'text',    nullable: true },
    'Selling Unit':    { type: 'text',    nullable: true },
    'Rack':            { type: 'text',    nullable: true },
    'Row':             { type: 'text',    nullable: true },
    'Column':          { type: 'text',    nullable: true },
    'Status':          { type: 'text',    nullable: true },
    'Supplier':        { type: 'text',    nullable: true },
    'Notes':           { type: 'text',    nullable: true }
  };

  /** Display-friendly type names for error messages */
  var TYPE_LABELS = {
    text: 'Text',
    number: 'Number',
    decimal: 'Decimal Number'
  };

  // ─────────────────────────────────────────────
  // Type checkers
  // ─────────────────────────────────────────────

  /**
   * Check if a value is a valid integer.
   * Accepts: "0", "5", "-3", "  10  "
   * Rejects: "1.5", "abc", "", "12.0"
   */
  function isNumber(val) {
    if (val === null || val === undefined || val === '') return false;
    var s = String(val).trim();
    if (s === '') return false;
    // Optional sign, then digits only
    return /^[+-]?\d+$/.test(s);
  }

  /**
   * Check if a value is a valid decimal number.
   * Accepts: "0", "5", "-3", "12.50", "0.99", "  10.0  "
   * Rejects: "abc", "", "12.3.4"
   */
  function isDecimal(val) {
    if (val === null || val === undefined || val === '') return false;
    var s = String(val).trim();
    if (s === '') return false;
    // Optional sign, then digits with optional single decimal point
    return /^[+-]?\d+(\.\d+)?$/.test(s);
  }

  /**
   * Check if a value is valid text.
   * Accepts any non-empty string after trimming.
   */
  function isText(val) {
    if (val === null || val === undefined) return false;
    var s = String(val).trim();
    return s.length > 0;
  }

  /**
   * Validate a single value against its expected type.
   *
   * @param {*} value - The cell value
   * @param {string} type - Expected type: 'text', 'number', 'decimal'
   * @returns {{ valid: boolean, message: string }}
   */
  function checkType(value, type) {
    // Blank values: not validated (future tasks decide if blanks are acceptable)
    if (value === null || value === undefined || String(value).trim() === '') {
      return { valid: true, message: '' };
    }

    switch (type) {
      case 'text':
        if (isText(value)) return { valid: true, message: '' };
        return { valid: false, message: 'Expected text, got empty or invalid value.' };

      case 'number':
        if (isNumber(value)) return { valid: true, message: '' };
        return { valid: false, message: 'Expected a whole number.' };

      case 'decimal':
        if (isDecimal(value)) return { valid: true, message: '' };
        return { valid: false, message: 'Expected a decimal number.' };

      default:
        return { valid: true, message: '' };
    }
  }

  // ─────────────────────────────────────────────
  // Sheet helpers
  // ─────────────────────────────────────────────

  /**
   * Extract rows from a SheetJS worksheet as arrays of cell values.
   * Returns array of row arrays.
   */
  function extractRows(sheet) {
    if (!sheet || !sheet['!ref']) return [];
    var range = XLSX.utils.decode_range(sheet['!ref']);
    var rows = [];
    for (var r = range.s.r; r <= range.e.r; r++) {
      var row = [];
      for (var c = range.s.c; c <= range.e.c; c++) {
        var addr = XLSX.utils.encode_cell({ r: r, c: c });
        var cell = sheet[addr];
        row.push(cell ? cell.v : null);
      }
      rows.push(row);
    }
    return rows;
  }

  /**
   * Convert a column index (0-based) to a spreadsheet column letter.
   */
  function colLetter(index) {
    var letter = '';
    var n = index + 1;
    while (n > 0) {
      n--;
      letter = String.fromCharCode(65 + (n % 26)) + letter;
      n = Math.floor(n / 26);
    }
    return letter;
  }

  // ─────────────────────────────────────────────
  // Public API
  // ─────────────────────────────────────────────

  /**
   * Validate data types for all mapped columns across the entire worksheet.
   *
   * @param {object} sheet - SheetJS worksheet object
   * @param {object} mapping - ColumnMapper result's `mapping` object.
   *   Keys = StorePilot field names, Values = { header, field, confidence, required }
   * @param {number} headerRowIndex - 0-based index of the header row (from HeaderDetector)
   *
   * @returns {{
   *   errors: Array<{ row: number, column: string, field: string, value: *, expectedType: string, status: string, message: string }>,
   *   totalErrors: number,
   *   totalValidRows: number,
   *   totalInvalidRows: number
   * }}
   */
  function validateDataTypes(sheet, mapping, headerRowIndex) {
    var errors = [];
    var invalidRows = {};

    if (!sheet || !mapping || typeof headerRowIndex !== 'number') {
      return { errors: [], totalErrors: 0, totalValidRows: 0, totalInvalidRows: 0 };
    }

    var rows = extractRows(sheet);
    if (!rows.length) {
      return { errors: [], totalErrors: 0, totalValidRows: 0, totalInvalidRows: 0 };
    }

    // Build a reverse map: column index → { field, type, header }
    var columnMap = {};
    var fields = Object.keys(mapping);
    for (var f = 0; f < fields.length; f++) {
      var field = fields[f];
      var entry = mapping[field];
      var config = FIELD_TYPES[field];

      if (!config) continue; // unknown field — skip type check

      // Find the column index that matches this header
      // The mapping stores the original header string; we need to find its column index
      // by scanning the header row
      var headerRow = rows[headerRowIndex] || [];
      for (var c = 0; c < headerRow.length; c++) {
        var cellVal = headerRow[c];
        if (cellVal !== null && cellVal !== undefined &&
            String(cellVal).trim() === entry.header) {
          columnMap[c] = {
            field: field,
            type: config.type,
            header: entry.header
          };
          break;
        }
      }
    }

    // Validate every data row (rows after the header)
    for (var r = headerRowIndex + 1; r < rows.length; r++) {
      var row = rows[r];
      var rowHasError = false;

      var mappedCols = Object.keys(columnMap);
      for (var m = 0; m < mappedCols.length; m++) {
        var colIdx = parseInt(mappedCols[m], 10);
        var colInfo = columnMap[colIdx];
        var value = row[colIdx] !== undefined ? row[colIdx] : null;

        var result = checkType(value, colInfo.type);

        if (!result.valid) {
          rowHasError = true;
          errors.push({
            row: r + 1, // 1-based for user display
            column: colLetter(colIdx),
            field: colInfo.field,
            value: value,
            expectedType: TYPE_LABELS[colInfo.type] || colInfo.type,
            status: 'Invalid',
            message: result.message
          });
        }
      }

      if (rowHasError) {
        invalidRows[r] = true;
      }
    }

    var totalDataRows = rows.length - headerRowIndex - 1;
    var totalInvalid = Object.keys(invalidRows).length;

    return {
      errors: errors,
      totalErrors: errors.length,
      totalValidRows: totalDataRows - totalInvalid,
      totalInvalidRows: totalInvalid
    };
  }

  /**
   * Get the field type configuration for a given field.
   * Returns null if field is not configured.
   */
  function getFieldType(field) {
    return FIELD_TYPES[field] || null;
  }

  /**
   * Get all field type configurations (read-only copy).
   */
  function getAllFieldTypes() {
    var copy = {};
    var keys = Object.keys(FIELD_TYPES);
    for (var i = 0; i < keys.length; i++) {
      copy[keys[i]] = {
        type: FIELD_TYPES[keys[i]].type,
        nullable: FIELD_TYPES[keys[i]].nullable
      };
    }
    return copy;
  }

  return {
    validateDataTypes: validateDataTypes,
    getFieldType: getFieldType,
    getAllFieldTypes: getAllFieldTypes,
    _FIELD_TYPES: FIELD_TYPES,
    _checkType: checkType,
    _isNumber: isNumber,
    _isDecimal: isDecimal,
    _isText: isText
  };
})();
