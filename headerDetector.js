/**
 * Header Detector Module
 * IC_Task-4: Smart Header Detection
 *
 * Detects which row in a worksheet contains column headers.
 * Uses dictionary-based matching with confidence scoring.
 *
 * Usage:
 *   var result = HeaderDetector.detectHeaderRow(sheet);
 *   // result = { rowIndex: 3, confidence: 85, headers: ["Product Name", ...] }
 *   // or      = { rowIndex: -1, confidence: 0, headers: [] }
 */
var HeaderDetector = (function () {
  'use strict';

  /**
   * Internal dictionary mapping known header keywords to categories.
   * Keys are lowercase. Multiple synonyms per category.
   * Specificity: higher-value terms carry more weight.
   */
  var DICTIONARY = {
    // Identity
    'product name': 10, 'product': 10, 'item': 10, 'item name': 10,
    'description': 8, 'name': 8, 'sku': 10, 'barcode': 10, 'code': 6,

    // Category / Brand
    'category': 10, 'group': 7, 'product category': 10,
    'brand': 10, 'company': 7, 'manufacturer': 7,

    // Pricing
    'price': 8, 'selling price': 10, 'rate': 6, 'mrp': 9,
    'purchase price': 10, 'cost price': 9, 'cost': 6, 'wholesale price': 9,

    // Stock
    'stock': 10, 'quantity': 9, 'qty': 9, 'inventory': 8, 'count': 6,

    // Location
    'rack': 10, 'shelf': 10, 'location': 8, 'column': 7, 'row': 7,
    'bin': 7, 'aisle': 7,

    // Sizing
    'size': 8, 'unit': 8, 'selling unit': 10, 'base unit': 10, 'uom': 8,

    // Status
    'status': 9, 'active': 6, 'type': 5,

    // Other
    'minimum order': 9, 'moq': 9, 'lead time': 8,
    'supplier': 8, 'notes': 5, 'remark': 5, 'remarks': 5
  };

  /** Thresholds and weights */
  var HIGH_CONFIDENCE_THRESHOLD = 0.45;
  var MEDIUM_CONFIDENCE_THRESHOLD = 0.30;
  var POSITION_BONUS_MAX = 5;
  var EMPTY_ROW_PENALTY = 3;
  var DATA_PENALTY_WEIGHT = 2;
  var GENERIC_HEADER_WORDS = [
    'name', 'item', 'code', 'number', 'type', 'status',
    'value', 'total', 'date', 'time', 'id'
  ];

  /**
   * Normalize a cell value to a trimmed lowercase string.
   * Returns empty string for null, undefined, or blank cells.
   */
  function normalize(val) {
    if (val === null || val === undefined) return '';
    var s = String(val).trim().toLowerCase();
    return s;
  }

  /**
   * Extract all rows from a SheetJS worksheet as arrays of cell values.
   * Returns array of row arrays (each row = array of cell values).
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
   * Match a single cell value against the dictionary.
   * Returns { matched: boolean, score: number, term: string|null }
   */
  function matchCell(rawVal) {
    var val = normalize(rawVal);
    if (!val) return { matched: false, score: 0, term: null };

    // Exact match (highest priority)
    if (DICTIONARY.hasOwnProperty(val)) {
      return { matched: true, score: DICTIONARY[val], term: val };
    }

    // Substring search: check if val contains a dictionary key
    // or if a dictionary key is contained in val
    var bestScore = 0;
    var bestTerm = null;
    var keys = Object.keys(DICTIONARY);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (val.indexOf(key) !== -1 || key.indexOf(val) !== -1) {
        if (DICTIONARY[key] > bestScore) {
          bestScore = DICTIONARY[key];
          bestTerm = key;
        }
      }
    }

    if (bestTerm) {
      return { matched: true, score: bestScore, term: bestTerm };
    }

    return { matched: false, score: 0, term: null };
  }

  /**
   * Count the number of empty or null cells in a row.
   */
  function countEmpty(row) {
    var n = 0;
    for (var i = 0; i < row.length; i++) {
      var v = normalize(row[i]);
      if (!v) n++;
    }
    return n;
  }

  /**
   * Count cells that contain numeric or decimal data (likely values, not headers).
   */
  function countDataCells(row) {
    var n = 0;
    for (var i = 0; i < row.length; i++) {
      var v = normalize(row[i]);
      if (!v) continue;
      if (/^\d+(\.\d+)?$/.test(v)) n++;
    }
    return n;
  }

  /**
   * Check if a cell looks like a report title / decorative text.
   * Titles tend to be long sentences or contain certain phrases.
   */
  function isTitleLike(val) {
    var v = normalize(val);
    if (!v) return false;
    if (v.length > 40) return true;
    var titlePhrases = [
      'report', 'generated', 'prepared', 'created', 'exported',
      'inventory report', 'stock report', 'product report',
      'date', 'print', 'page', 'confidential', 'internal',
      'summary', 'monthly', 'weekly', 'daily', 'annual',
      'store', 'shop', 'hardware', 'supermarket', 'mart'
    ];
    for (var i = 0; i < titlePhrases.length; i++) {
      if (v.indexOf(titlePhrases[i]) !== -1) return true;
    }
    return false;
  }

  /**
   * Score a single row for header-ness.
   *
   * Score components:
   *   + matched dictionary keyword scores (from DICTIONARY values)
   *   + position bonus (earlier rows get small bonus)
   *   - data cell penalty (rows with many numeric cells are likely data)
   *   - title-like penalty (report titles, metadata)
   *   - empty row penalty
   *
   * Returns: { score, matchCount, headerWords[] }
   */
  function scoreRow(row, rowIndex, totalRows) {
    var headerWords = [];
    var totalMatchScore = 0;
    var matchCount = 0;
    var emptyCount = 0;
    var dataCount = 0;
    var titlePenalty = 0;
    var nonEmptyCells = 0;

    for (var i = 0; i < row.length; i++) {
      var raw = row[i];
      var val = normalize(raw);

      if (!val) {
        emptyCount++;
        continue;
      }

      nonEmptyCells++;
      var m = matchCell(raw);

      if (m.matched) {
        matchCount++;
        totalMatchScore += m.score;
        headerWords.push(m.term);
      } else {
        // Check if this non-matching cell looks like data
        if (/^\d+(\.\d+)?$/.test(val)) {
          dataCount++;
        }
        // Check if it looks like a title
        if (isTitleLike(raw)) {
          titlePenalty += 2;
        }
      }
    }

    // If the row is entirely empty, skip it
    if (nonEmptyCells === 0) {
      return { score: -EMPTY_ROW_PENALTY, matchCount: 0, headerWords: [] };
    }

    // Base score: sum of matched keyword values
    var score = totalMatchScore;

    // Bonus for rows with many header matches
    if (matchCount >= 3) {
      score += matchCount * 2;
    }

    // Penalty for data-like cells (more data cells = less likely header)
    if (dataCount > 0) {
      score -= dataCount * DATA_PENALTY_WEIGHT;
    }

    // Penalty for title-like content
    score -= titlePenalty;

    // Penalty for rows that are mostly empty
    var fillRatio = nonEmptyCells / row.length;
    if (fillRatio < 0.25) {
      score -= 3;
    }

    // Small position bonus: earlier rows slightly favored (but not dominant)
    var posBonus = Math.max(0, POSITION_BONUS_MAX - Math.floor(rowIndex / 10));
    score += posBonus;

    return {
      score: score,
      matchCount: matchCount,
      headerWords: headerWords
    };
  }

  /**
   * Convert a numeric score to a confidence percentage.
   * Sigmoid-ish mapping: more matches = higher confidence, diminishing returns.
   */
  function computeConfidence(score) {
    if (score <= 0) return 0;
    // Simple scaling: each point ≈ 4%, capped at 98%
    var pct = Math.round(score * 4);
    return Math.min(pct, 98);
  }

  /**
   * Main detection function.
   *
   * Scans every non-empty row, scores each, and returns the best match.
   *
   * @param {object} sheet - SheetJS worksheet object
   * @returns {{ rowIndex: number, confidence: number, headers: string[] }}
   *   rowIndex  - 0-based row index, or -1 if no header detected
   *   confidence - 0-98 percentage score
   *   headers   - array of matched header terms (for future column mapping)
   */
  function detectHeaderRow(sheet) {
    var rows = extractRows(sheet);
    if (!rows.length) {
      return { rowIndex: -1, confidence: 0, headers: [] };
    }

    var bestRow = -1;
    var bestScore = -Infinity;
    var bestMatchCount = 0;
    var bestHeaders = [];

    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      // Skip rows with fewer than 2 non-empty cells (not enough to be a header row)
      var nonEmpty = 0;
      for (var c = 0; c < row.length; c++) {
        if (normalize(row[c])) nonEmpty++;
      }
      if (nonEmpty < 2) continue;

      var result = scoreRow(row, r, rows.length);
      if (result.score > bestScore) {
        bestScore = result.score;
        bestRow = r;
        bestMatchCount = result.matchCount;
        bestHeaders = result.headerWords;
      }
    }

    if (bestRow === -1 || bestScore <= 0) {
      return { rowIndex: -1, confidence: 0, headers: [] };
    }

    var confidence = computeConfidence(bestScore);

    // Below medium threshold: do not guess
    if (confidence < MEDIUM_CONFIDENCE_THRESHOLD * 100) {
      return { rowIndex: -1, confidence: 0, headers: [] };
    }

    return {
      rowIndex: bestRow,
      confidence: confidence,
      headers: bestHeaders
    };
  }

  // Public API
  return {
    detectHeaderRow: detectHeaderRow,

    // Expose for testing / future use (not part of main contract)
    _matchCell: matchCell,
    _DICTIONARY: DICTIONARY
  };
})();
