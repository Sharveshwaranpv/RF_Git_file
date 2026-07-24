// ============================================================
//  PURCHASENUMBERSERVICE.JS  —  Purchase Number Generator
//  Centralized service for generating and validating Purchase Numbers.
//
//  Format: PUR-YYYY-000001
//  Examples: PUR-2026-000001, PUR-2026-000002
//
//  The numeric sequence restarts each calendar year.
//
//  Public API:
//    generatePurchaseNumber()
//    peekNextPurchaseNumber()
//    validatePurchaseNumber(purchaseNumber)
// ============================================================

const PurchaseNumberService = (function () {
  'use strict';

  // ── Constants ─────────────────────────────────────────

  var PREFIX = 'PUR';
  var SEPARATOR = '-';
  var NUMBER_LENGTH = 6;

  // ── Service Access ─────────────────────────────────────

  function _getPurchaseService() {
    return typeof PurchaseService !== 'undefined' ? PurchaseService : null;
  }

  function _getErrorLogger() {
    return typeof ErrorLogger !== 'undefined' ? ErrorLogger : null;
  }

  // ── Helpers ───────────────────────────────────────────

  /**
   * Get the current year.
   *
   * @returns {string} Current year (e.g., '2026')
   */
  function _getCurrentYear() {
    return new Date().getFullYear().toString();
  }

  /**
   * Format a sequence number with leading zeros.
   *
   * @param {number} num — Sequence number
   * @returns {string} Formatted number (e.g., '000001')
   */
  function _formatSequence(num) {
    var str = num.toString();
    while (str.length < NUMBER_LENGTH) {
      str = '0' + str;
    }
    return str;
  }

  /**
   * Build a purchase number from year and sequence.
   *
   * @param {string} year — Year (e.g., '2026')
   * @param {number} sequence — Sequence number
   * @returns {string} Purchase number (e.g., 'PUR-2026-000001')
   */
  function _buildNumber(year, sequence) {
    return PREFIX + SEPARATOR + year + SEPARATOR + _formatSequence(sequence);
  }

  /**
   * Parse a purchase number into year and sequence.
   *
   * @param {string} purchaseNumber — Purchase number to parse
   * @returns {Object|null} {year, sequence} or null if invalid
   */
  function _parseNumber(purchaseNumber) {
    if (!purchaseNumber || typeof purchaseNumber !== 'string') return null;

    var parts = purchaseNumber.split(SEPARATOR);
    if (parts.length !== 3) return null;
    if (parts[0] !== PREFIX) return null;

    var year = parts[1];
    var sequence = parseInt(parts[2], 10);

    if (!/^\d{4}$/.test(year)) return null;
    if (isNaN(sequence) || sequence < 1) return null;

    return { year: year, sequence: sequence };
  }

  // ── Uniqueness Check ──────────────────────────────────

  /**
   * Check if a purchase number already exists.
   *
   * @param {string} purchaseNumber — Purchase number to check
   * @returns {boolean} True if exists
   */
  function _numberExists(purchaseNumber) {
    var ps = _getPurchaseService();
    if (!ps) return false;

    var all = ps.getAll();
    for (var i = 0; i < all.length; i++) {
      if (all[i].purchaseNumber === purchaseNumber) {
        return true;
      }
    }
    return false;
  }

  /**
   * Get the highest sequence number for a given year.
   *
   * @param {string} year — Year (e.g., '2026')
   * @returns {number} Highest sequence number (0 if none)
   */
  function _getHighestSequence(year) {
    var ps = _getPurchaseService();
    if (!ps) return 0;

    var all = ps.getAll();
    var highest = 0;
    var prefix = PREFIX + SEPARATOR + year + SEPARATOR;

    for (var i = 0; i < all.length; i++) {
      var num = all[i].purchaseNumber;
      if (num && num.indexOf(prefix) === 0) {
        var seq = parseInt(num.substring(prefix.length), 10);
        if (!isNaN(seq) && seq > highest) {
          highest = seq;
        }
      }
    }

    return highest;
  }

  // ── PUBLIC APIs ────────────────────────────────────────

  /**
   * Generate a unique purchase number.
   * Format: PUR-YYYY-000001
   * Sequence restarts each calendar year.
   *
   * @returns {string} Generated purchase number
   */
  function generatePurchaseNumber() {
    var year = _getCurrentYear();
    var sequence = _getHighestSequence(year) + 1;
    var purchaseNumber = _buildNumber(year, sequence);

    // Ensure uniqueness (handle edge case of gaps)
    while (_numberExists(purchaseNumber)) {
      sequence++;
      purchaseNumber = _buildNumber(year, sequence);
    }

    return purchaseNumber;
  }

  /**
   * Peek at the next purchase number without generating it.
   * Useful for preview/display purposes.
   *
   * @returns {string} Next purchase number
   */
  function peekNextPurchaseNumber() {
    var year = _getCurrentYear();
    var sequence = _getHighestSequence(year) + 1;
    return _buildNumber(year, sequence);
  }

  /**
   * Validate a purchase number format.
   * Format: PUR-YYYY-000001
   *
   * @param {string} purchaseNumber — Purchase number to validate
   * @returns {Object} Validation result {valid, format, year, sequence, error}
   */
  function validatePurchaseNumber(purchaseNumber) {
    if (!purchaseNumber) {
      return {
        valid: false,
        error: 'Purchase number is required'
      };
    }

    var parsed = _parseNumber(purchaseNumber);

    if (!parsed) {
      return {
        valid: false,
        error: 'Invalid format. Expected: PUR-YYYY-000001'
      };
    }

    return {
      valid: true,
      format: purchaseNumber,
      year: parsed.year,
      sequence: parsed.sequence
    };
  }

  // ── Public API ────────────────────────────────────────

  return {
    generatePurchaseNumber: generatePurchaseNumber,
    peekNextPurchaseNumber: peekNextPurchaseNumber,
    validatePurchaseNumber: validatePurchaseNumber
  };
})();
