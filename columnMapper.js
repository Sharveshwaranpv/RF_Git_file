/**
 * Column Mapper Module
 * IC_Task-5: Automatic Column Mapping
 *
 * Maps spreadsheet header columns to StorePilot product fields.
 * Uses a configurable synonym dictionary with confidence scoring.
 *
 * Usage:
 *   var result = ColumnMapper.mapColumns(headerRow);
 *   // result = {
 *   //   mapping: { "Product Name": { header, field, confidence, required }, ... },
 *   //   unmapped: [{ column: "F", header: "Random Column", index: 5 }, ...],
 *   //   missingRequired: ["SKU", ...]
 *   // }
 */
var ColumnMapper = (function () {
  'use strict';

  /**
   * Synonym dictionary.
   * Keys = StorePilot field names.
   * Values = array of recognized header synonyms (lowercase).
   * First entry in each array is the canonical label.
   *
   * To extend: simply add a new entry or append synonyms.
   * No if-else chains to maintain.
   */
  var DICTIONARY = {
    'Product Name': [
      'product name', 'product', 'item', 'item name',
      'description', 'product description', 'material', 'name'
    ],
    'Category': [
      'category', 'group', 'product group', 'department'
    ],
    'Sub Category': [
      'sub category', 'subcategory', 'sub group', 'subgroup'
    ],
    'Brand': [
      'brand', 'company', 'manufacturer', 'make'
    ],
    'Description': [
      'description', 'product description', 'notes', 'remark', 'remarks'
    ],
    'SKU': [
      'sku', 'product code', 'item code', 'part number'
    ],
    'Barcode': [
      'barcode', 'upc', 'ean', 'qr code', 'code'
    ],
    'Purchase Price': [
      'purchase price', 'cost', 'buying price', 'cost price', 'buy price'
    ],
    'Selling Price': [
      'selling price', 'price', 'sales price', 'rate', 'unit price', 'retail price'
    ],
    'MRP': [
      'mrp', 'maximum retail price', 'list price'
    ],
    'Current Stock': [
      'current stock', 'qty', 'quantity', 'stock', 'available qty', 'inventory', 'on hand'
    ],
    'Minimum Stock': [
      'minimum stock', 'min stock', 'reorder level', 'reorder point', 'safety stock'
    ],
    'Base Unit': [
      'base unit', 'inventory unit', 'stock unit', 'uom'
    ],
    'Selling Unit': [
      'selling unit', 'sales unit', 'unit', 'unit of measure'
    ],
    'Rack': [
      'rack', 'shelf', 'location', 'bin', 'aisle'
    ],
    'Row': [
      'row'
    ],
    'Column': [
      'column', 'col'
    ],
    'Status': [
      'status', 'state', 'active', 'enabled'
    ],
    'Supplier': [
      'supplier', 'vendor', 'source'
    ],
    'Notes': [
      'notes', 'remark', 'remarks', 'comment', 'comments'
    ]
  };

  /**
   * Required fields: fields that ideally should be present for a valid import.
   * Future tasks will use this to flag missing fields.
   */
  var REQUIRED_FIELDS = ['Product Name', 'Selling Price'];

  /** Confidence thresholds */
  var EXACT_MATCH_CONFIDENCE = 98;
  var STRONG_SUBSTRING_CONFIDENCE = 85;
  var PARTIAL_MATCH_CONFIDENCE = 65;
  var WEAK_MATCH_CONFIDENCE = 40;
  var MINIMUM_CONFIDENCE = 30;
  var MIN_HEADER_LENGTH = 3;

  // ─────────────────────────────────────────────
  // Normalization helpers
  // ─────────────────────────────────────────────

  /**
   * Normalize a header value for matching.
   * - Lowercase
   * - Replace underscores and hyphens with spaces
   * - Collapse multiple spaces
   * - Trim leading/trailing whitespace
   */
  function normalizeHeader(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .toLowerCase()
      .replace(/[_\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Convert a column index (0-based) to a spreadsheet column letter.
   * 0 → A, 1 → B, ..., 25 → Z, 26 → AA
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

  /**
   * Check if a normalized header is generic and should not be automatically matched
   * via substring/fuzzy checks to business fields.
   */
  function isGenericHeader(normalized) {
    if (!normalized) return true;
    var genericPatterns = [
      /^column\d*[a-z]?$/i,
      /^field\d*$/i,
      /^unnamed\d*$/i,
      /^sheet\d*$/i,
      /^data\d*$/i,
      /^value\d*$/i
    ];
    for (var i = 0; i < genericPatterns.length; i++) {
      if (genericPatterns[i].test(normalized)) {
        return true;
      }
    }
    return false;
  }

  // ─────────────────────────────────────────────
  // Matching engine
  // ─────────────────────────────────────────────

  /**
   * Check if a normalized header exactly matches a dictionary term.
   */
  function isExactMatch(normalized, terms) {
    for (var i = 0; i < terms.length; i++) {
      if (normalized === terms[i]) return true;
    }
    return false;
  }

  /**
   * Check if a normalized header is a substring of a dictionary term
   * or vice versa (bidirectional substring match).
   */
  function isSubstringMatch(normalized, terms) {
    for (var i = 0; i < terms.length; i++) {
      if (normalized.indexOf(terms[i]) !== -1) return true;
      if (terms[i].indexOf(normalized) !== -1) return true;
    }
    return false;
  }

  /**
   * Score a single header against all fields in the dictionary.
   * Returns array of { field, confidence } sorted by confidence descending.
   *
   * Scoring:
   *   - Exact match in dictionary:    +10 base, +7 substring bonus, +3 exact bonus
   *   - Strong substring match:       +7 base, +7 bonus
   *   - Partial substring match:      +5 base, +5 bonus
   *   - Weak substring match:         +3 base, +3 bonus
   *   - No match:                      0
   */
  function scoreHeader(normalized) {
    if (!normalized) return [];

    var candidates = [];
    var fields = Object.keys(DICTIONARY);

    for (var f = 0; f < fields.length; f++) {
      var field = fields[f];
      var terms = DICTIONARY[field];
      var bestScore = 0;
      var isExact = false;

      // Check each synonym for this field
      for (var t = 0; t < terms.length; t++) {
        var term = terms[t];

        if (normalized === term) {
          // Exact match — highest confidence
          var score = 10 + 7 + 3; // base + substring bonus + exact bonus
          if (score > bestScore) {
            bestScore = score;
            isExact = true;
          }
        } else if (normalized.length >= MIN_HEADER_LENGTH &&
                   (normalized.indexOf(term) !== -1 || term.indexOf(normalized) !== -1)) {
          // Substring match — score based on term length (longer = more specific)
          var termLen = term.length;
          var subScore;
          if (termLen >= 12) {
            subScore = 7 + 7; // strong: long specific term
          } else if (termLen >= 7) {
            subScore = 5 + 5; // partial: medium term
          } else {
            subScore = 3 + 3; // weak: short/generic term
          }
          if (subScore > bestScore) {
            bestScore = subScore;
            isExact = false; // explicitly reset if substring is higher than previous
          }
        }
      }

      if (bestScore > 0) {
        candidates.push({ field: field, score: bestScore, isExact: isExact });
      }
    }

    // Sort descending by score (best match first)
    candidates.sort(function (a, b) { return b.score - a.score; });

    return candidates;
  }

  /**
   * Convert a numeric score to a confidence percentage (0–98).
   */
  function toConfidence(score) {
    if (score <= 0) return 0;
    var pct = Math.round(score * 5);
    return Math.min(pct, EXACT_MATCH_CONFIDENCE);
  }

  // ─────────────────────────────────────────────
  // Public API
  // ─────────────────────────────────────────────

  /**
   * Map spreadsheet header columns to StorePilot product fields.
   *
   * @param {Array} headerRow - Array of cell values from the detected header row
   * @returns {{
   *   mapping: Object.<string, { header: string, field: string, confidence: number, required: boolean }>,
   *   unmapped: Array<{ column: string, header: string, index: number }>,
   *   missingRequired: string[]
   * }}
   */
  function mapColumns(headerRow) {
    var mapping = {};
    var unmapped = [];
    var usedFields = {};   // track which StorePilot fields are already mapped
    var mappedColumns = {}; // track which columns are mapped

    if (!headerRow || !headerRow.length) {
      // No header row: all required fields are missing
      return {
        mapping: {},
        unmapped: [],
        missingRequired: REQUIRED_FIELDS.slice()
      };
    }

    // Phase 1: Score every column and filter candidates for generic headers
    var allPairs = [];
    for (var i = 0; i < headerRow.length; i++) {
      var raw = headerRow[i];
      var normalized = normalizeHeader(raw);
      if (!normalized) continue;

      var candidates = scoreHeader(normalized);
      var generic = isGenericHeader(normalized);

      for (var c = 0; c < candidates.length; c++) {
        var cand = candidates[c];
        // If the header is generic, only allow exact matches (score = 20)
        if (generic && !cand.isExact) {
          continue;
        }

        allPairs.push({
          colIndex: i,
          rawHeader: raw,
          colLetter: colLetter(i),
          field: cand.field,
          score: cand.score,
          confidence: toConfidence(cand.score)
        });
      }
    }

    // Phase 2: Sort all pairs by score descending, then by column index (to keep it deterministic)
    allPairs.sort(function (a, b) {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.colIndex - b.colIndex;
    });

    // Phase 3: Map columns uniquely based on sorted priority pairs
    for (var p = 0; p < allPairs.length; p++) {
      var pair = allPairs[p];
      if (!mappedColumns[pair.colIndex] && !usedFields[pair.field] && pair.confidence >= MINIMUM_CONFIDENCE) {
        mappedColumns[pair.colIndex] = true;
        usedFields[pair.field] = true;

        mapping[pair.field] = {
          header: String(pair.rawHeader).trim(),
          field: pair.field,
          confidence: pair.confidence,
          required: REQUIRED_FIELDS.indexOf(pair.field) !== -1
        };
      }
    }

    // Phase 4: Identify unmapped columns
    for (var i = 0; i < headerRow.length; i++) {
      var raw = headerRow[i];
      var normalized = normalizeHeader(raw);
      if (!normalized) continue; // Skip completely empty columns

      if (!mappedColumns[i]) {
        unmapped.push({
          column: colLetter(i),
          header: String(raw).trim(),
          index: i
        });
      }
    }

    // Determine missing required fields
    var missingRequired = [];
    for (var r = 0; r < REQUIRED_FIELDS.length; r++) {
      if (!usedFields[REQUIRED_FIELDS[r]]) {
        missingRequired.push(REQUIRED_FIELDS[r]);
      }
    }

    return {
      mapping: mapping,
      unmapped: unmapped,
      missingRequired: missingRequired
    };
  }

  // ─────────────────────────────────────────────
  // Public interface
  // ─────────────────────────────────────────────

  return {
    mapColumns: mapColumns,

    // Expose for future extensibility / testing
    _DICTIONARY: DICTIONARY,
    _REQUIRED_FIELDS: REQUIRED_FIELDS,
    _normalizeHeader: normalizeHeader,
    _colLetter: colLetter,
    _scoreHeader: scoreHeader,
    _toConfidence: toConfidence
  };
})();
