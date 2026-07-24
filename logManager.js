// ============================================================
//  LOGMANAGER.JS  —  Centralized Log Management
//  Single source of truth for all log storage, retrieval,
//  cleanup, and retention policies.
//
//  ErrorLogger and AuditService forward entries here.
//  LogManager handles all storage communication.
// ============================================================

const LogManager = (function () {
  'use strict';

  // ── RETENTION CONFIGURATION ─────────────────────────────
  // Days. Change here — no business logic modification needed.
  const LOG_RETENTION = {
    error:  90,
    audit:  365
  };

  // ── STORAGE COLLECTIONS ────────────────────────────────
  const COLLECTIONS = {
    error:  'errorLogs',
    audit:  'auditLogs'
  };

  // ── CLEANUP STATE ──────────────────────────────────────
  const CLEANUP_KEY = 'rackfinder_logmanager_last_cleanup';
  const _MAX_BUFFER = 2000;

  // ── IN-MEMORY BUFFERS ─────────────────────────────────
  // Used before DBAdapter is available, and as fast read cache.
  var _errorBuffer = [];
  var _auditBuffer = [];

  // ── DBADAPTER REFERENCE ────────────────────────────────
  var _dbReady = false;

  // ── TIMESTAMP HELPER ───────────────────────────────────

  function _today() {
    return new Date().toISOString().slice(0, 10);
  }

  function _daysAgo(days) {
    var d = new Date();
    d.setDate(d.getDate() - days);
    return d.toISOString();
  }

  // ── STORE ──────────────────────────────────────────────

  function storeError(entry) {
    try {
      _errorBuffer.push(entry);
      if (_errorBuffer.length > _MAX_BUFFER) _errorBuffer.shift();

      if (_dbReady && typeof DBAdapter !== 'undefined') {
        DBAdapter.write(COLLECTIONS.error, entry.id || ('err_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6)), entry);
      }
    } catch (_) {
      // Never crash
    }
  }

  function storeAudit(entry) {
    try {
      _auditBuffer.push(entry);
      if (_auditBuffer.length > _MAX_BUFFER) _auditBuffer.shift();

      if (_dbReady && typeof DBAdapter !== 'undefined') {
        DBAdapter.write(COLLECTIONS.audit, entry.id, entry);
      }
    } catch (_) {
      // Never crash
    }
  }

  // ── READ ───────────────────────────────────────────────

  function getErrorLogs(filters) {
    if (_dbReady && typeof DBAdapter !== 'undefined') {
      return _queryLogs(COLLECTIONS.error, filters);
    }
    return _filterBuffer(_errorBuffer, filters);
  }

  function getAuditLogs(filters) {
    if (_dbReady && typeof DBAdapter !== 'undefined') {
      return _queryLogs(COLLECTIONS.audit, filters);
    }
    return _filterBuffer(_auditBuffer, filters);
  }

  function getRecentErrorLogs(limit) {
    var logs = getErrorLogs();
    return limit ? logs.slice(0, limit) : logs;
  }

  function getRecentAuditLogs(limit) {
    var logs = getAuditLogs();
    return limit ? logs.slice(0, limit) : logs;
  }

  function _queryLogs(collection, filters) {
    var where = [];
    if (filters) {
      if (filters.severity) where.push(['severity', '==', filters.severity]);
      if (filters.action) where.push(['action', '==', filters.action]);
      if (filters.entityType) where.push(['entityType', '==', filters.entityType]);
      if (filters.entityId) where.push(['entityId', '==', filters.entityId]);
      if (filters.module) where.push(['module', '==', filters.module]);
      if (filters.since) where.push(['timestamp', '>=', filters.since]);
    }
    return DBAdapter.query(collection, {
      where: where,
      orderBy: ['timestamp', 'desc']
    });
  }

  function _filterBuffer(buffer, filters) {
    if (!filters) return buffer.slice().reverse();
    return buffer.filter(function (entry) {
      if (filters.severity && entry.severity !== filters.severity) return false;
      if (filters.action && entry.action !== filters.action) return false;
      if (filters.entityType && entry.entityType !== filters.entityType) return false;
      if (filters.entityId && entry.entityId !== filters.entityId) return false;
      if (filters.module && entry.module !== filters.module) return false;
      if (filters.since && entry.timestamp < filters.since) return false;
      return true;
    }).slice().reverse();
  }

  // ── CLEANUP ────────────────────────────────────────────

  function _getLastCleanupDate() {
    try {
      return localStorage.getItem(CLEANUP_KEY) || null;
    } catch (_) {
      return null;
    }
  }

  function _setLastCleanupDate(date) {
    try {
      localStorage.setItem(CLEANUP_KEY, date);
    } catch (_) {
      // Non-critical
    }
  }

  function _cleanupExpired(collection, retentionDays) {
    if (!_dbReady || typeof DBAdapter === 'undefined') return 0;
    var cutoff = _daysAgo(retentionDays);
    var all = DBAdapter.query(collection, { orderBy: ['timestamp', 'asc'] });
    var expired = all.filter(function (entry) {
      return (entry.timestamp || entry.createdAt || '') < cutoff;
    });
    expired.forEach(function (entry) {
      DBAdapter.remove(collection, entry.id);
    });
    return expired.length;
  }

  function cleanup() {
    var today = _today();
    var lastCleanup = _getLastCleanupDate();
    if (lastCleanup === today) return;

    try {
      var errorCount = _cleanupExpired(COLLECTIONS.error, LOG_RETENTION.error);
      var auditCount = _cleanupExpired(COLLECTIONS.audit, LOG_RETENTION.audit);
      _setLastCleanupDate(today);

      if (errorCount > 0 || auditCount > 0) {
        console.log('[LogManager] Cleanup: removed ' + errorCount + ' error logs, ' + auditCount + ' audit logs');
      }
    } catch (_) {
      // Cleanup failure is non-critical
    }
  }

  // ── INITIALIZATION ─────────────────────────────────────

  function init() {
    // Connect to DBAdapter if available
    if (typeof DBAdapter !== 'undefined') {
      _dbReady = true;

      // Hydrate buffers from persistent storage
      try {
        _errorBuffer = DBAdapter.query(COLLECTIONS.error, { orderBy: ['timestamp', 'desc'] }).slice(0, _MAX_BUFFER);
        _auditBuffer = DBAdapter.query(COLLECTIONS.audit, { orderBy: ['timestamp', 'desc'] }).slice(0, _MAX_BUFFER);
      } catch (_) {
        // Non-critical
      }

      // Run daily cleanup
      cleanup();
    }

    // Register with ErrorLogger if available
    if (typeof ErrorLogger !== 'undefined' && ErrorLogger.setLogManager) {
      ErrorLogger.setLogManager(LogManager);
    }
  }

  // ── CLEAR ──────────────────────────────────────────────

  function clearErrorLogs() {
    _errorBuffer.length = 0;
    if (_dbReady && typeof DBAdapter !== 'undefined') {
      DBAdapter.seed(COLLECTIONS.error, []);
    }
  }

  function clearAuditLogs() {
    _auditBuffer.length = 0;
    if (_dbReady && typeof DBAdapter !== 'undefined') {
      DBAdapter.seed(COLLECTIONS.audit, []);
    }
  }

  function clearAll() {
    clearErrorLogs();
    clearAuditLogs();
  }

  // ── RETENTION CONFIG ───────────────────────────────────

  function getRetentionConfig() {
    return Object.assign({}, LOG_RETENTION);
  }

  function setRetentionConfig(config) {
    if (config && typeof config === 'object') {
      if (typeof config.error === 'number' && config.error > 0) LOG_RETENTION.error = config.error;
      if (typeof config.audit === 'number' && config.audit > 0) LOG_RETENTION.audit = config.audit;
    }
  }

  // ── PUBLIC API ─────────────────────────────────────────

  return {
    storeError:        storeError,
    storeAudit:        storeAudit,
    getErrorLogs:      getErrorLogs,
    getAuditLogs:      getAuditLogs,
    getRecentErrorLogs:  getRecentErrorLogs,
    getRecentAuditLogs:  getRecentAuditLogs,
    cleanup:           cleanup,
    clearErrorLogs:    clearErrorLogs,
    clearAuditLogs:    clearAuditLogs,
    clearAll:          clearAll,
    getRetentionConfig: getRetentionConfig,
    setRetentionConfig: setRetentionConfig,
    init:              init,
    COLLECTIONS:       COLLECTIONS
  };
})();
