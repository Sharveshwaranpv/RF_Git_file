// ============================================================
//  SANITIZATIONSERVICE.JS  —  Centralized Input Sanitization
//  Cleans user-provided data before storage, processing,
//  search, or display. Separate from validation.
// ============================================================

const SanitizationService = (function () {
  'use strict';

  // ── PRIMITIVE SANITIZERS ──────────────────────────────────

  function trim(value) {
    if (typeof value !== 'string') return value;
    return value.trim();
  }

  function collapseSpaces(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/\s+/g, ' ').trim();
  }

  function removeControlChars(value) {
    if (typeof value !== 'string') return value;
    // eslint-disable-next-line no-control-regex
    return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  }

  function normalizeUnicode(value) {
    if (typeof value !== 'string') return value;
    try {
      return value.normalize('NFC');
    } catch (_) {
      return value;
    }
  }

  function escapeHtml(value) {
    if (typeof value !== 'string') return value;
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };
    return value.replace(/[&<>"']/g, function (c) { return map[c]; });
  }

  function removeHtml(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/<[^>]*>/g, '');
  }

  function removeScriptContent(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/<script[\s\S]*?<\/script>/gi, '')
                .replace(/javascript\s*:/gi, '')
                .replace(/on\w+\s*=\s*["'][^"']*["']/gi, '');
  }

  function normalizeLineEndings(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  }

  function normalizeEmail(value) {
    if (typeof value !== 'string') return value;
    return value.trim().toLowerCase();
  }

  function normalizeSearch(value) {
    if (typeof value !== 'string') return value;
    return value.trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function toNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = Number(value);
    return isNaN(n) ? null : n;
  }

  function toInteger(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = parseInt(value, 10);
    return isNaN(n) ? null : n;
  }

  function toDateString(value) {
    if (value === null || value === undefined || value === '') return null;
    try {
      var d = new Date(value);
      if (isNaN(d.getTime())) return null;
      return d.toISOString().slice(0, 10);
    } catch (_) {
      return null;
    }
  }

  function toAlpha(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/[^a-zA-Z\s]/g, '');
  }

  function toAlphanumeric(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/[^a-zA-Z0-9\s\-_.]/g, '');
  }

  function stripId(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/[^a-zA-Z0-9\-_]/g, '');
  }

  function forceString(value) {
    if (value === null || value === undefined) return '';
    return String(value);
  }

  function forceNonNegative(value) {
    var n = toNumber(value);
    return n === null ? 0 : Math.max(0, n);
  }

  // ── PIPELINE ──────────────────────────────────────────────

  function sanitize(value, sanitizers) {
    var result = value;
    for (var i = 0; i < sanitizers.length; i++) {
      try {
        var fn = sanitizers[i];
        if (typeof fn === 'function') {
          result = fn(result);
        }
      } catch (e) {
        if (typeof ErrorLogger !== 'undefined') {
          ErrorLogger.error('SanitizationService.sanitize', {
            fn: fn.name || 'anonymous',
            error: e.message
          });
        }
        // Continue — never interrupt flow
      }
    }
    return result;
  }

  function sanitizeAll(fields) {
    var result = {};
    for (var key in fields) {
      if (Object.prototype.hasOwnProperty.call(fields, key)) {
        var spec = fields[key];
        if (spec && typeof spec === 'object' && Array.isArray(spec.sanitizers)) {
          result[key] = sanitize(spec.value, spec.sanitizers);
        } else if (Array.isArray(spec)) {
          result[key] = sanitize(fields[key + '_value'], spec);
        } else {
          result[key] = spec;
        }
      }
    }
    return result;
  }

  // ── DOMAIN SANITIZERS ─────────────────────────────────────

  var _textPipeline = [forceString, normalizeUnicode, removeControlChars, collapseSpaces, trim];
  var _htmlPipeline = [forceString, normalizeUnicode, removeScriptContent, removeHtml, removeControlChars, collapseSpaces, trim];
  var _searchPipeline = [forceString, normalizeUnicode, removeControlChars, normalizeSearch];
  var _namePipeline = [forceString, normalizeUnicode, removeControlChars, collapseSpaces, trim];
  var _emailPipeline = [forceString, normalizeUnicode, removeControlChars, collapseSpaces, normalizeEmail];
  var _phonePipeline = [forceString, normalizeUnicode, removeControlChars, function (v) { return v.replace(/[\s\-().]/g, ''); }];
  var _idPipeline = [forceString, stripId];
  var _notesPipeline = [forceString, normalizeUnicode, normalizeLineEndings, removeControlChars, trim];
  var _numericPipeline = [forceNonNegative];

  function sanitizeProductName(value) {
    return sanitize(value, [forceString, normalizeUnicode, removeControlChars, collapseSpaces, trim]);
  }

  function sanitizePersonName(value) {
    return sanitize(value, [forceString, normalizeUnicode, removeControlChars, collapseSpaces, trim]);
  }

  function sanitizeCategory(value) {
    return sanitize(value, [forceString, normalizeUnicode, removeControlChars, collapseSpaces, trim]);
  }

  function sanitizeRack(value) {
    return sanitize(value, [forceString, normalizeUnicode, removeControlChars, function (v) { return v.replace(/\s/g, ''); }, trim]);
  }

  function sanitizePhone(value) {
    return sanitize(value, [forceString, normalizeUnicode, removeControlChars, function (v) { return v.replace(/[\s\-().]/g, '').trim(); }]);
  }

  function sanitizeEmail(value) {
    return sanitize(value, [forceString, normalizeUnicode, removeControlChars, collapseSpaces, normalizeEmail]);
  }

  function sanitizeNotes(value) {
    return sanitize(value, [forceString, normalizeUnicode, normalizeLineEndings, removeControlChars, trim]);
  }

  function sanitizeDescription(value) {
    return sanitize(value, [forceString, normalizeUnicode, normalizeLineEndings, removeControlChars, collapseSpaces, trim]);
  }

  function sanitizeSearch(value) {
    return sanitize(value, [forceString, normalizeUnicode, removeControlChars, normalizeSearch]);
  }

  function sanitizeId(value) {
    return sanitize(value, [forceString, stripId]);
  }

  function sanitizeNumeric(value) {
    return sanitize(value, [forceNonNegative]);
  }

  function sanitizeForDisplay(value) {
    return sanitize(value, _htmlPipeline);
  }

  function sanitizeForStorage(value) {
    return sanitize(value, _textPipeline);
  }

  // ── PUBLIC API ────────────────────────────────────────────

  return {
    // Primitive sanitizers
    trim:                trim,
    collapseSpaces:      collapseSpaces,
    removeControlChars:  removeControlChars,
    normalizeUnicode:    normalizeUnicode,
    escapeHtml:          escapeHtml,
    removeHtml:          removeHtml,
    removeScriptContent: removeScriptContent,
    normalizeLineEndings: normalizeLineEndings,
    normalizeEmail:      normalizeEmail,
    normalizeSearch:     normalizeSearch,
    toNumber:            toNumber,
    toInteger:           toInteger,
    toDateString:        toDateString,
    toAlpha:             toAlpha,
    toAlphanumeric:      toAlphanumeric,
    stripId:             stripId,
    forceString:         forceString,
    forceNonNegative:    forceNonNegative,

    // Pipeline
    sanitize:    sanitize,
    sanitizeAll: sanitizeAll,

    // Domain sanitizers
    sanitizeProductName:  sanitizeProductName,
    sanitizePersonName:   sanitizePersonName,
    sanitizeCategory:     sanitizeCategory,
    sanitizeRack:         sanitizeRack,
    sanitizePhone:        sanitizePhone,
    sanitizeEmail:        sanitizeEmail,
    sanitizeNotes:        sanitizeNotes,
    sanitizeDescription:  sanitizeDescription,
    sanitizeSearch:       sanitizeSearch,
    sanitizeId:           sanitizeId,
    sanitizeNumeric:      sanitizeNumeric,
    sanitizeForDisplay:   sanitizeForDisplay,
    sanitizeForStorage:   sanitizeForStorage,
  };

})();
