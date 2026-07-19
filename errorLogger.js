// ============================================================
//  ERRORLOGGER.JS  —  Centralized Error Logging Infrastructure
//  Single source of truth for technical error recording.
//  NOT an Audit Log — technical errors only.
// ============================================================

const ErrorLogger = (function () {
  'use strict';

  // ── IN-MEMORY BUFFER ──────────────────────────────────────
  // Retains recent logs for future transport integration.
  const _buffer = [];
  const _MAX_BUFFER = 500;

  // ── SEVERITY LEVELS ───────────────────────────────────────
  const SEVERITY = {
    INFO:     'info',
    WARNING:  'warning',
    ERROR:    'error',
    CRITICAL: 'critical'
  };

  // Maps severity → console method
  const _consoleMap = {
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
    const entry = {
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
      const err = new Error();
      // Remove "Error" header and the two ErrorLogger frames
      const lines = (err.stack || '').split('\n').slice(3);
      return lines.join('\n').trim() || '';
    } catch (_) {
      return '';
    }
  }

  function _cleanContext(ctx) {
    if (!ctx || typeof ctx !== 'object') return undefined;
    // Strip internal fields that were promoted to top-level
    const clean = {};
    const skip = new Set(['stack', 'module', 'fn']);
    for (const key of Object.keys(ctx)) {
      if (!skip.has(key)) clean[key] = ctx[key];
    }
    return Object.keys(clean).length > 0 ? clean : undefined;
  }

  function _formatConsole(entry) {
    const parts = [];
    parts.push(`[${entry.severity.toUpperCase()}]`);
    parts.push(`Time: ${entry.timestamp}`);
    if (entry.module)   parts.push(`Module: ${entry.module}`);
    if (entry.function) parts.push(`Function: ${entry.function}`);
    parts.push(`Message: ${entry.message}`);
    if (entry.context)  parts.push(`Context: ${JSON.stringify(entry.context)}`);
    if (entry.stack)    parts.push(`Stack: ${entry.stack}`);
    return parts.join('\n');
  }

  // ── TRANSPORT ─────────────────────────────────────────────
  // Swap this single function to redirect all logs to an
  // external service (Crashlytics, Sentry, LogRocket, etc.)
  function _transport(entry) {
    try {
      const method = _consoleMap[entry.severity] || 'log';
      console[method](_formatConsole(entry));
    } catch (_) {
      // Never crash the application
    }
  }

  function _record(entry) {
    try {
      _buffer.push(entry);
      if (_buffer.length > _MAX_BUFFER) _buffer.shift();
      _transport(entry);
    } catch (_) {
      // Never crash the application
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
    return _buffer.slice();
  }

  function clearLogs() {
    _buffer.length = 0;
  }

  // ── PUBLIC INTERFACE ──────────────────────────────────────
  return {
    info,
    warn,
    error,
    critical,
    getLogs,
    clearLogs,
    SEVERITY
  };
})();
