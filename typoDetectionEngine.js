/**
 * Typo Detection Engine
 * IC_Task-14: Intelligent Typo & Similar Product Detection
 *
 * Identifies products likely referring to the same item but not exact matches.
 * Never automatically merges — flags for future user review.
 *
 * False positives are more dangerous than false negatives.
 *
 * Usage:
 *   var result = TypoDetectionEngine.detectSimilarProducts(dataset);
 *   // result = { groups: [...], summary: {...} }
 */
var TypoDetectionEngine = (function () {
  'use strict';

  /** Confidence thresholds (score ranges 0–100) */
  var CONFIDENCE = {
    HIGH: 'HIGH',
    MEDIUM: 'MEDIUM',
    LOW: 'LOW'
  };

  var THRESHOLDS = {
    HIGH: 80,
    MEDIUM: 55
  };

  /** Minimum similarity score to create a group */
  var MIN_SCORE = 40;

  /**
   * Normalize a product name for comparison.
   * Reuses the same normalization strategy used throughout the Import Center.
   */
  function normalizeName(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  /**
   * Tokenize a normalized name into words.
   * Splits on spaces, filters empty tokens.
   */
  function tokenize(normalized) {
    if (!normalized) return [];
    return normalized.split(' ').filter(function (t) { return t.length > 0; });
  }

  // ─────────────────────────────────────────────
  // Similarity algorithms
  // ─────────────────────────────────────────────

  /**
   * Levenshtein edit distance between two strings.
   * Returns the minimum number of single-character edits.
   */
  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;

    var matrix = [];
    for (var i = 0; i <= b.length; i++) matrix[i] = [i];
    for (var j = 0; j <= a.length; j++) matrix[0][j] = j;

    for (var i = 1; i <= b.length; i++) {
      for (var j = 1; j <= a.length; j++) {
        var cost = b.charAt(i - 1) === a.charAt(j - 1) ? 0 : 1;
        matrix[i][j] = Math.min(
          matrix[i - 1][j] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j - 1] + cost
        );
      }
    }
    return matrix[b.length][a.length];
  }

  /**
   * Character-level similarity (0–100).
   * Based on Levenshtein distance normalized by max length.
   */
  function charSimilarity(a, b) {
    if (a === b) return 100;
    if (!a.length || !b.length) return 0;
    var dist = levenshtein(a, b);
    var maxLen = Math.max(a.length, b.length);
    return Math.round((1 - dist / maxLen) * 100);
  }

  /**
   * Token overlap similarity (Jaccard-like).
   * Measures how many tokens are shared between two names.
   * Returns 0–100.
   */
  function tokenSimilarity(tokensA, tokensB) {
    if (!tokensA.length || !tokensB.length) return 0;

    var setA = {};
    var setB = {};
    var i;
    for (i = 0; i < tokensA.length; i++) setA[tokensA[i]] = true;
    for (i = 0; i < tokensB.length; i++) setB[tokensB[i]] = true;

    var intersection = 0;
    var union = {};

    for (i = 0; i < tokensA.length; i++) {
      union[tokensA[i]] = true;
      if (setB[tokensA[i]]) intersection++;
    }
    for (i = 0; i < tokensB.length; i++) {
      union[tokensB[i]] = true;
    }

    var unionSize = Object.keys(union).length;
    if (unionSize === 0) return 0;
    return Math.round((intersection / unionSize) * 100);
  }

  /**
   * Detect abbreviation expansions.
   * e.g., "20mm" vs "20 mm", "6a" vs "6 amp"
   */
  var ABBREVIATIONS = {
    'mm': ['mm', 'mm'],
    'cm': ['cm', 'cm'],
    'amp': ['amp', 'a'],
    'amps': ['amps', 'a'],
    'inch': ['inch', 'in'],
    'kg': ['kg', 'kgs'],
    'gm': ['gm', 'g'],
    'ltr': ['ltr', 'l'],
    'pcs': ['pcs', 'pc'],
    'nos': ['nos', 'no']
  };

  /**
   * Tokenize with abbreviation expansion.
   * "20mm" → ["20", "mm"]  — if "mm" is in ABBREVIATIONS
   * "6a" → ["6", "a"]       — then "a" maps to "amp"
   *
   * Also splits compound tokens: "6a" → ["6", "a"] if trailing chars are abbreviations.
   */
  function tokenizeExpanded(normalized) {
    var rawTokens = tokenize(normalized);
    var expanded = [];

    for (var i = 0; i < rawTokens.length; i++) {
      var t = rawTokens[i];

      // Check if token can be split: digit prefix + abbreviation suffix
      // e.g., "6a" → ["6", "a"], "20mm" → ["20", "mm"]
      var splitMatch = t.match(/^(\d+)([a-zA-Z]+)$/);
      if (splitMatch) {
        var numPart = splitMatch[1];
        var suffix = splitMatch[2].toLowerCase();

        // Check if suffix is an abbreviation
        var expandedSuffix = expandAbbreviation(suffix);
        expanded.push(numPart);
        expanded.push(expandedSuffix || suffix);
        continue;
      }

      // Check if whole token is an abbreviation
      var expandedForm = expandAbbreviation(t);
      expanded.push(expandedForm || t);
    }
    return expanded;
  }

  /**
   * Expand a single token if it matches an abbreviation.
   * Returns the canonical form or null if not found.
   */
  function expandAbbreviation(token) {
    var abbrKeys = Object.keys(ABBREVIATIONS);
    for (var a = 0; a < abbrKeys.length; a++) {
      var variants = ABBREVIATIONS[abbrKeys[a]];
      for (var v = 0; v < variants.length; v++) {
        if (variants[v] === token) {
          return abbrKeys[a]; // canonical form
        }
      }
    }
    return null;
  }

  /**
   * Combined similarity score (0–100) for two product names.
   *
   * Weights:
   *   - Token overlap:  50%  (most important — shared words)
   *   - Char similarity: 30%  (handles reordering, minor edits)
   *   - Expansion bonus: 20%  (bonus when abbreviations match)
   */
  function computeSimilarityScore(nameA, nameB) {
    var normA = normalizeName(nameA);
    var normB = normalizeName(nameB);

    if (!normA || !normB) return 0;
    if (normA === normB) return 100;

    var tokensA = tokenize(normA);
    var tokensB = tokenize(normB);
    var expandedA = tokenizeExpanded(normA);
    var expandedB = tokenizeExpanded(normB);

    // Token overlap on expanded tokens
    var tokenScore = tokenSimilarity(expandedA, expandedB);

    // Character-level similarity on normalized names
    var charScore = charSimilarity(normA, normB);

    // Abbreviation expansion bonus
    var expScore = tokenSimilarity(tokensA, tokensB);
    var expansionBonus = Math.max(0, tokenScore - expScore);

    // Weighted combination
    var raw = (tokenScore * 0.50) + (charScore * 0.30) + (expansionBonus * 0.20);

    return Math.round(Math.min(raw, 100));
  }

  /**
   * Assign confidence level based on score.
   */
  function confidenceLevel(score) {
    if (score >= THRESHOLDS.HIGH) return CONFIDENCE.HIGH;
    if (score >= THRESHOLDS.MEDIUM) return CONFIDENCE.MEDIUM;
    return CONFIDENCE.LOW;
  }

  /**
   * Generate a human-readable detection reason.
   */
  function detectionReason(score, tokensA, tokensB, normA, normB) {
    var shared = [];
    var setB = {};
    for (var i = 0; i < tokensB.length; i++) setB[tokensB[i]] = true;
    for (var i = 0; i < tokensA.length; i++) {
      if (setB[tokensA[i]]) shared.push(tokensA[i]);
    }

    if (normA === normB) return 'Normalized names are identical.';
    if (shared.length > 0) {
      return 'Share common words: "' + shared.join('", "') + '".';
    }
    return 'Names have high character-level similarity.';
  }

  // ─────────────────────────────────────────────
  // Public API
  // ─────────────────────────────────────────────

  /**
   * Detect similar products within the dataset.
   *
   * Strategy: compare every pair once (O(n²/2)) using hash-pre-filter
   * to skip pairs with zero token overlap for better performance.
   *
   * @param {Array} dataset — Array of records from DatasetAnalysisEngine
   * @returns {{
   *   groups: Array<Object>,
   *   summary: { totalGroups, totalCompared, totalPotentialTypos }
   * }}
   */
  function detectSimilarProducts(dataset) {
    if (!dataset || dataset.length < 2) {
      return {
        groups: [],
        summary: { totalGroups: 0, totalCompared: 0, totalPotentialTypos: 0 }
      };
    }

    // Build normalized names and tokens for each record
    var items = [];
    for (var i = 0; i < dataset.length; i++) {
      var record = dataset[i];
      var name = record.product ? record.product.productName : null;
      var norm = normalizeName(name);
      if (!norm) continue;
      items.push({
        index: items.length,
        record: record,
        normalized: norm,
        tokens: tokenizeExpanded(norm)
      });
    }

    if (items.length < 2) {
      return {
        groups: [],
        summary: { totalGroups: 0, totalCompared: 0, totalPotentialTypos: 0 }
      };
    }

    // Pre-filter: build a token → item indices map for quick co-occurrence check
    var tokenIndex = {};
    for (var i = 0; i < items.length; i++) {
      var toks = items[i].tokens;
      for (var t = 0; t < toks.length; t++) {
        if (!tokenIndex[toks[t]]) tokenIndex[toks[t]] = [];
        tokenIndex[toks[t]].push(i);
      }
    }

    // Find candidate pairs: items that share at least one token
    var candidates = {};
    var tokKeys = Object.keys(tokenIndex);
    for (var t = 0; t < tokKeys.length; t++) {
      var indices = tokenIndex[tokKeys[t]];
      for (var a = 0; a < indices.length; a++) {
        for (var b = a + 1; b < indices.length; b++) {
          var key = Math.min(indices[a], indices[b]) + ':' + Math.max(indices[a], indices[b]);
          candidates[key] = true;
        }
      }
    }

    // Score each candidate pair
    var groups = [];
    var compared = 0;
    var now = new Date().toISOString();

    var candKeys = Object.keys(candidates);
    for (var c = 0; c < candKeys.length; c++) {
      var parts = candKeys[c].split(':');
      var idxA = parseInt(parts[0], 10);
      var idxB = parseInt(parts[1], 10);
      compared++;

      var score = computeSimilarityScore(items[idxA].normalized, items[idxB].normalized);

      // Skip exact matches — handled by IC_Task-11 (InternalDuplicateDetector)
      if (score >= 100) continue;

      if (score >= MIN_SCORE) {
        groups.push({
          groupId: groups.length + 1,
          productA: items[idxA].record.product ? items[idxA].record.product.productName : '',
          productB: items[idxB].record.product ? items[idxB].record.product.productName : '',
          rowNumberA: items[idxA].record.rowNum,
          rowNumberB: items[idxB].record.rowNum,
          similarityScore: score,
          confidence: confidenceLevel(score),
          detectionReason: detectionReason(score, items[idxA].tokens, items[idxB].tokens,
                                          items[idxA].normalized, items[idxB].normalized),
          detectionTimestamp: now,
          metadata: {}
        });
      }
    }

    // Sort by score descending for most relevant first
    groups.sort(function (a, b) { return b.similarityScore - a.similarityScore; });
    for (var g = 0; g < groups.length; g++) groups[g].groupId = g + 1;

    return {
      groups: groups,
      summary: {
        totalGroups: groups.length,
        totalCompared: compared,
        totalPotentialTypos: groups.length
      }
    };
  }

  return {
    detectSimilarProducts: detectSimilarProducts,
    computeSimilarityScore: computeSimilarityScore,
    CONFIDENCE: CONFIDENCE,
    _normalizeName: normalizeName,
    _levenshtein: levenshtein,
    _tokenSimilarity: tokenSimilarity,
    _charSimilarity: charSimilarity
  };
})();
