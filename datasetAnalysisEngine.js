/**
 * Dataset Analysis Engine
 * IC_Task-10: Full Dataset Analysis Engine
 *
 * Reads every product row from a validated worksheet, converts it into
 * normalized internal Product Records, and builds an in-memory dataset
 * for all future Import Intelligence tasks.
 *
 * NO data is written to Firestore. NO products are created or updated.
 *
 * Usage:
 *   var result = DatasetAnalysisEngine.buildDataset({
 *     sheet: worksheet,
 *     mapping: columnMapping,
 *     headerRowIndex: 3,
 *     validationErrors: dataTypeErrors
 *   });
 *   // result = { dataset: [...], stats: {...}, metadata: {...} }
 */
var DatasetAnalysisEngine = (function () {
  'use strict';

  // ─────────────────────────────────────────────
  // Normalization helpers
  // ─────────────────────────────────────────────

  /**
   * Normalize a cell value for storage.
   * - Trim leading/trailing whitespace
   * - Collapse multiple spaces into one
   * - Normalize line endings to \n
   *
   * Returns null for null, undefined, or empty-after-trim values.
   */
  function normalizeValue(val) {
    if (val === null || val === undefined) return null;
    var s = String(val)
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n/g, '\n')
      .trim();
    return s.length > 0 ? s : null;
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
  // Sheet helpers
  // ─────────────────────────────────────────────

  /**
   * Extract all rows from a SheetJS worksheet as arrays of cell values.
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

  // ─────────────────────────────────────────────
  // Column resolution
  // ─────────────────────────────────────────────

  /**
   * Build a map of column index → StorePilot field key from the mapping.
   *
   * Resolves display names to camelCase fieldKeys using ProductSchemaEngine.
   * Falls back to the display name if the schema engine is unavailable.
   *
   * @param {Object} mapping — ColumnMapper result.mapping (keys = display names)
   * @param {Array} headerRow — raw header row values
   * @returns {Object} { colIndex: { fieldKey, displayName } }
   */
  function resolveColumns(mapping, headerRow) {
    var columnMap = {};
    if (!mapping || !headerRow) return columnMap;

    var hasSchema = typeof ProductSchemaEngine !== 'undefined' &&
                    ProductSchemaEngine.getFieldByDisplayName;

    var fields = Object.keys(mapping);
    for (var f = 0; f < fields.length; f++) {
      var displayName = fields[f];
      var entry = mapping[displayName];
      var headerVal = entry.header ? String(entry.header).trim().toLowerCase() : '';

      // Resolve display name → camelCase fieldKey via schema engine
      var fieldKey = displayName;
      if (hasSchema) {
        var schemaField = ProductSchemaEngine.getFieldByDisplayName(displayName);
        if (schemaField) fieldKey = schemaField.fieldKey;
      }

      for (var c = 0; c < headerRow.length; c++) {
        var cellVal = headerRow[c];
        if (cellVal !== null && cellVal !== undefined &&
            String(cellVal).trim().toLowerCase() === headerVal) {
          columnMap[c] = { fieldKey: fieldKey, displayName: displayName };
          break;
        }
      }
    }
    return columnMap;
  }

  // ─────────────────────────────────────────────
  // Invalid row detection
  // ─────────────────────────────────────────────

  /**
   * Build a set of 1-based row numbers that have type validation errors.
   *
   * @param {Array} errors — DataTypeValidator result.errors
   * @returns {Object} { rowNum: true } for quick lookup
   */
  function buildInvalidRowSet(errors) {
    var set = {};
    if (!errors || !errors.length) return set;
    for (var i = 0; i < errors.length; i++) {
      set[errors[i].row] = true;
    }
    return set;
  }

  // ─────────────────────────────────────────────
  // Dataset builder
  // ─────────────────────────────────────────────

  /**
   * Build the in-memory dataset from a validated worksheet.
   *
   * @param {Object} opts
   * @param {Object} opts.sheet            — SheetJS worksheet object
   * @param {Object} opts.mapping          — ColumnMapper result.mapping
   * @param {number} opts.headerRowIndex   — 0-based header row index
   * @param {Array}  opts.validationErrors — DataTypeValidator result.errors (optional)
   *
   * @returns {{
   *   dataset: Array<Object>,
   *   stats: { totalRows, parsedRows, skippedRows, errorRows },
   *   metadata: { builtAt, headerRowIndex, mappedFieldCount }
   * }}
   */
  function buildDataset(opts) {
    var sheet = opts.sheet;
    var mapping = opts.mapping;
    var headerRowIndex = typeof opts.headerRowIndex === 'number' ? opts.headerRowIndex : 0;
    var validationErrors = opts.validationErrors || [];

    var rows = extractRows(sheet);
    var headerRow = rows[headerRowIndex] || [];
    var columnMap = resolveColumns(mapping, headerRow);
    var invalidSet = buildInvalidRowSet(validationErrors);

    var dataset = [];
    var parsedCount = 0;
    var skippedCount = 0;
    var errorCount = 0;

    var dataStart = headerRowIndex + 1;

    for (var r = dataStart; r < rows.length; r++) {
      var row = rows[r];
      var rowNum1Based = r + 1;

      // Skip rows that are entirely empty
      var hasAnyValue = false;
      for (var cv = 0; cv < row.length; cv++) {
        if (row[cv] !== null && row[cv] !== undefined && String(row[cv]).trim() !== '') {
          hasAnyValue = true;
          break;
        }
      }
      if (!hasAnyValue) {
        skippedCount++;
        continue;
      }

      // Skip rows with type validation errors
      if (invalidSet[rowNum1Based]) {
        errorCount++;
        continue;
      }

      // Build normalized product record
      var product = {};
      var original = {};
      var mappedAny = false;

      var mappedCols = Object.keys(columnMap);
      for (var m = 0; m < mappedCols.length; m++) {
        var colIdx = parseInt(mappedCols[m], 10);
        var colInfo = columnMap[colIdx];
        var raw = row[colIdx] !== undefined ? row[colIdx] : null;

        original[colInfo.fieldKey] = raw;
        product[colInfo.fieldKey] = normalizeValue(raw);

        if (product[colInfo.fieldKey] !== null) {
          mappedAny = true;
        }
      }

      dataset.push({
        rowNum: rowNum1Based,
        product: product,
        original: original,
        validationStatus: 'valid',
        analysisStatus: 'pending',
        metadata: {}
      });

      parsedCount++;
    }

    var stats = {
      totalRows: rows.length - dataStart,
      parsedRows: parsedCount,
      skippedRows: skippedCount,
      errorRows: errorCount
    };

    var metadata = {
      builtAt: new Date().toISOString(),
      headerRowIndex: headerRowIndex,
      mappedFieldCount: Object.keys(columnMap).length
    };

    return {
      dataset: dataset,
      stats: stats,
      metadata: metadata
    };
  }

  // ─────────────────────────────────────────────
  // Public interface
  // ─────────────────────────────────────────────

  return {
    buildDataset: buildDataset,
    _normalizeValue: normalizeValue,
    _resolveColumns: resolveColumns,
    _buildInvalidRowSet: buildInvalidRowSet
  };
})();
