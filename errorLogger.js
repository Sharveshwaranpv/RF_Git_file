// ============================================================
//  ERRORLOGGER.JS  —  Centralized Error Logging Infrastructure
//  Single source of truth for technical error recording.
//  NOT an Audit Log — technical errors only.
//
//  Forwards entries to LogManager for persistence.
//  Retains in-memory buffer as fallback when LogManager unavailable.
// ============================================================

const ErrorLogger = (function () {
  'use strict';

  // ── IN-MEMORY BUFFER (fallback when LogManager unavailable) ──
  var _buffer = [];
  var _MAX_BUFFER = 500;

  // ── LOGMANAGER REFERENCE ──────────────────────────────────
  var _logManager = null;

  // ── SEVERITY LEVELS ───────────────────────────────────────
  var SEVERITY = {
    INFO:     'info',
    WARNING:  'warning',
    ERROR:    'error',
    CRITICAL: 'critical'
  };

  // Maps severity → console method
  var _consoleMap = {
    info:     'info',
    warning:  'warn',
    error:    'error',
    critical: 'error'
  };

  // ── INTERNAL HELPERS ──────────────────────────────────────

  function _timestamp() {
    return new Date().toISOString();
  }

  function _buildEntry(severity, message, context) {
    var entry = {
      id:        'err_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      timestamp: _timestamp(),
      severity:  severity,
      message:   String(message || ''),
      stack:     (context && context.stack) || _captureStack(),
      module:    (context && context.module) || '',
      function:  (context && context.fn) || '',
      context:   _cleanContext(context)
    };
    return entry;
  }

  function _captureStack() {
    try {
      var err = new Error();
      // Remove "Error" header and the two ErrorLogger frames
      var lines = (err.stack || '').split('\n').slice(3);
      return lines.join('\n').trim() || '';
    } catch (_) {
      return '';
    }
  }

  function _cleanContext(ctx) {
    if (!ctx || typeof ctx !== 'object') return undefined;
    // Strip internal fields that were promoted to top-level
    var clean = {};
    var skip = new Set(['stack', 'module', 'fn']);
    for (var key in ctx) {
      if (Object.prototype.hasOwnProperty.call(ctx, key) && !skip.has(key)) {
        clean[key] = ctx[key];
      }
    }
    return Object.keys(clean).length > 0 ? clean : undefined;
  }

  function _formatConsole(entry) {
    var parts = [];
    parts.push('[' + entry.severity.toUpperCase() + ']');
    parts.push('Time: ' + entry.timestamp);
    if (entry.module)   parts.push('Module: ' + entry.module);
    if (entry.function) parts.push('Function: ' + entry.function);
    parts.push('Message: ' + entry.message);
    if (entry.context)  parts.push('Context: ' + JSON.stringify(entry.context));
    if (entry.stack)    parts.push('Stack: ' + entry.stack);
    return parts.join('\n');
  }

  // ── TRANSPORT ─────────────────────────────────────────────
  // Outputs to console. LogManager handles persistence separately.
  function _transport(entry) {
    try {
      var method = _consoleMap[entry.severity] || 'log';
      console[method](_formatConsole(entry));
    } catch (_) {
      // Never crash the application
    }
  }

  function _record(entry) {
    try {
      // Always output to console
      _transport(entry);

      // Forward to LogManager for persistence
      if (_logManager) {
        _logManager.storeError(entry);
      } else {
        // Fallback: keep in local buffer until LogManager is available
        _buffer.push(entry);
        if (_buffer.length > _MAX_BUFFER) _buffer.shift();
      }
    } catch (_) {
      // Never crash the application
    }
  }

  // ── LOGMANAGER REGISTRATION ───────────────────────────────

  function setLogManager(manager) {
    _logManager = manager;

    // Flush any buffered entries to LogManager
    if (_logManager && _buffer.length > 0) {
      for (var i = 0; i < _buffer.length; i++) {
        _logManager.storeError(_buffer[i]);
      }
      _buffer.length = 0;
    }
  }

  // ── PUBLIC API ────────────────────────────────────────────

  function info(message, context) {
    _record(_buildEntry(SEVERITY.INFO, message, context));
  }

  function warn(message, context) {
    _record(_buildEntry(SEVERITY.WARNING, message, context));
  }

  function error(message, context) {
    _record(_buildEntry(SEVERITY.ERROR, message, context));
  }

  function critical(message, context) {
    _record(_buildEntry(SEVERITY.CRITICAL, message, context));
  }

  function getLogs() {
    if (_logManager) return _logManager.getErrorLogs();
    return _buffer.slice();
  }

  function clearLogs() {
    _buffer.length = 0;
    if (_logManager) _logManager.clearErrorLogs();
  }

  // ── PUBLIC INTERFACE ──────────────────────────────────────
  return {
    info:        info,
    warn:        warn,
    error:       error,
    critical:    critical,
    getLogs:     getLogs,
    clearLogs:   clearLogs,
    setLogManager: setLogManager,
    SEVERITY:    SEVERITY
  };
})();
