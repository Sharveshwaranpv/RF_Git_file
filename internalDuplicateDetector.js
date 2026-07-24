/**
 * Internal Duplicate Detector
 * IC_Task-11: Internal Duplicate Detection
 *
 * Detects duplicate products INSIDE the imported spreadsheet.
 * Does NOT compare against the existing Product database.
 *
 * Uses Product Name as the sole matching key (expandable in future).
 * Groups rows with identical normalized product names into duplicate groups.
 *
 * Usage:
 *   var result = InternalDuplicateDetector.detectInternalDuplicates(dataset);
 *   // result = {
 *   //   totalGroups: 2,
 *   //   totalDuplicateRows: 5,
 *   //   groups: [{ groupId, productName, normalized, rowNumbers, records, occurrences, analysisStatus }]
 *   // }
 */
var InternalDuplicateDetector = (function () {
  'use strict';

  /**
   * Normalize a product name for comparison.
   * - Trim leading/trailing whitespace
   * - Collapse multiple spaces into one
   * - Lowercase
   *
   * Returns empty string for null/undefined/blank values.
   */
  function normalizeName(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  /**
   * Detect internal duplicates within the dataset.
   *
   * Strategy: hash-based grouping — O(n) single pass.
   * Each record's normalized product name is used as a hash key.
   * Records with the same key are grouped together.
   * Groups with only one record are excluded from the result.
   *
   * @param {Array} dataset — Array of record objects from DatasetAnalysisEngine
   *   Each record: { rowNum, product, original, validationStatus, analysisStatus, metadata }
   *
   * @returns {{
   *   totalGroups: number,
   *   totalDuplicateRows: number,
   *   groups: Array<Object>
   * }}
   */
  function detectInternalDuplicates(dataset) {
    if (!dataset || !dataset.length) {
      return { totalGroups: 0, totalDuplicateRows: 0, groups: [] };
    }

    // Phase 1: Build hash map of normalized name → [records]
    var groups = {};
    var order = []; // preserve first-seen order for stable output

    for (var i = 0; i < dataset.length; i++) {
      var record = dataset[i];
      var name = record.product ? record.product.productName : null;
      var normalized = normalizeName(name);

      // Skip records with empty/null product names
      if (!normalized) continue;

      if (!groups[normalized]) {
        groups[normalized] = [];
        order.push(normalized);
      }
      groups[normalized].push(record);
    }

    // Phase 2: Filter to only groups with 2+ records
    var result = [];
    var totalDupRows = 0;

    for (var g = 0; g < order.length; g++) {
      var key = order[g];
      var members = groups[key];

      if (members.length < 2) continue;

      // Build row numbers and original records list
      var rowNumbers = [];
      var records = [];
      for (var m = 0; m < members.length; m++) {
        rowNumbers.push(members[m].rowNum);
        records.push(members[m]);
      }

      // Use the first record's product name as the display name
      var displayName = members[0].product ? members[0].product.productName : key;

      result.push({
        groupId: result.length + 1,
        productName: displayName,
        normalized: key,
        rowNumbers: rowNumbers,
        records: records,
        occurrences: members.length,
        analysisStatus: 'pending'
      });

      totalDupRows += members.length;
    }

    return {
      totalGroups: result.length,
      totalDuplicateRows: totalDupRows,
      groups: result
    };
  }

  return {
    detectInternalDuplicates: detectInternalDuplicates,
    _normalizeName: normalizeName
  };
})();
