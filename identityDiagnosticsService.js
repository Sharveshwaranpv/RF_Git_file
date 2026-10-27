// ============================================================================
// identityDiagnosticsService.js — Identity Domain Observability & Diagnostics
//
// PHASE 25 — a permanent, READ-ONLY health-report layer for the Authentication
// & Identity domain. It observes and reports only: it never mutates data,
// never triggers repairs, never performs synchronization, never alters routing
// or authentication, and never exposes secrets.
//
// INVARIANTS
//   - READ-ONLY: only DBAdapter read/export calls and AuthService /
//     MembershipService / StoreService / FirestoreSyncService getters. No
//     write/seed/remove, no connect/disconnect, no reconcile/hydrate calls.
//   - NO SECRETS: never includes tokens, OTPs, recovery codes, API keys or
//     other sensitive identity data. Document ids for token-bearing
//     collections (invitations, email_verifications, phone_verifications,
//     account_recoveries, store_codes) are redacted as <redacted>.
//   - SAFE TO REPEAT: deterministic output; repeated execution never changes
//     any state.
//
// REPORT SHAPE
//   report() → {
//     readonly: true, domain: 'identity', generatedAt,
//     summary: { total, healthy, warning, error, informational },
//     sections: {
//       authentication, currentUser, currentStore, memberships, stores,
//       invitations, emailVerifications, phoneVerifications, accountRecoveries,
//       synchronization, hydration, reconciliation, integrity
//     },
//     metadata: { counts, inconsistencies, lastIntegrityCheck,
//       lastReconciliation, lastHydration, readiness }
//   }
//
// Each section carries a status ('healthy' | 'warning' | 'error' |
// 'informational') plus findings of the shape { level, message }. Metadata
// carries counts, detected inconsistencies, last-check timestamps/results and
// readiness indicators.
// ============================================================================

const IdentityDiagnosticsService = (function () {
  'use strict';

  const SENSITIVE_COLLECTIONS = [
    'invitations', 'email_verifications', 'phone_verifications',
    'account_recoveries', 'store_codes'
  ];

  const IDENTITY_COLLECTIONS = [
    'memberships', 'stores', 'store_codes', 'invitations',
    'email_verifications', 'phone_verifications', 'account_recoveries'
  ];

  // Phase 26: execution-efficiency counters for the diagnostics core only
  // (they are never included in the report payload). Exposed read-only via
  // getLastRunStats() so regression tests can assert scan/lookup reduction
  // without timing-sensitive benchmarks.
  const _lastRunStats = { coreCollectionExports: 0, coreReads: 0, integrityValidations: 0 };


  function _hasDb() {
    return typeof DBAdapter !== 'undefined' &&
      typeof DBAdapter.read === 'function' &&
      typeof DBAdapter.exportCollection === 'function' &&
      typeof DBAdapter.query === 'function';
  }

  function _isNonEmpty(v) {
    return typeof v === 'string' && v.trim().length > 0;
  }

  function _section(findings, forced) {
    let worst = forced || 'healthy';
    if (!forced) {
      (findings || []).forEach(function (f) {
        if (f.level === 'error') worst = 'error';
        else if (f.level === 'warning' && worst !== 'error') worst = 'warning';
        else if (f.level === 'info' && worst === 'healthy') worst = 'informational';
      });
    }
    return { status: worst, findings: findings || [] };
  }

  // Redacts document ids that are secrets (tokens / codes / phones used as
  // keys). Non-sensitive ids (memberships, stores, users) are kept so the
  // report is actionable without leaking secrets.
  function _safeId(collection, id) {
    if (SENSITIVE_COLLECTIONS.indexOf(collection) !== -1) return '<redacted>';
    return id !== undefined && id !== null ? String(id) : '';
  }

  function _countBy(arr, field) {
    const out = {};
    (arr || []).forEach(function (d) {
      const key = d && d[field] !== undefined && d[field] !== null ? String(d[field]) : '(none)';
      out[key] = (out[key] || 0) + 1;
    });
    return out;
  }

  function _safeSummary(total, healthy, warning, error, informational) {
    return { total: total, healthy: healthy, warning: warning, error: error, informational: informational };
  }

  // Loads every identity collection EXACTLY ONCE and builds a shared index.
  // All section builders and metadata consume this single snapshot, so a
  // report never re-scans a collection (previously each collection was
  // exported up to twice plus one linear read per relationship lookup).
  function _loadAllCollections(stats) {
    const data = {};
    IDENTITY_COLLECTIONS.forEach(function (name) {
      data[name] = DBAdapter.exportCollection(name) || [];
      if (stats) stats.coreCollectionExports++;
    });
    const storeIdIndex = new Map();
    (data.stores || []).forEach(function (s) {
      if (s && s.id !== undefined && s.id !== null) storeIdIndex.set(s.id, true);
    });
    data.storeIdIndex = storeIdIndex;
    return data;
  }

  // Equivalent to DBAdapter.read('stores', id) !== null but O(1) against the
  // shared index (Map uses SameValueZero, matching read's strict ===).
  function _storeExists(data, storeId) {
    return !!storeId && data.storeIdIndex.has(storeId);
  }

  // Equivalent to DBAdapter.read('stores', storeId): first document whose id
  // strictly matches, or null.
  function _getStore(data, storeId) {
    if (!storeId) return null;
    const list = data.stores || [];
    for (let i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === storeId) return list[i];
    }
    return null;
  }


  function _authenticationSection(report, user) {
    const findings = [];
    const auth = typeof AuthService !== 'undefined' ? AuthService : null;
    const userLoggedIn = !!(auth && auth.isAuthenticated && auth.isAuthenticated());
    const isDemo = !!(auth && auth.isDemo && auth.isDemo());
    const isReadOnly = !!(auth && auth.isReadOnly && auth.isReadOnly());
    const role = user ? user.role : null;

    if (!auth) {
      findings.push({ level: 'error', message: 'AuthService is unavailable.' });
      report.sections.authentication = Object.assign(
        { userLoggedIn: false, isDemo: false, isReadOnly: false, role: null },
        _section(findings)
      );
      return;
    }
    if (!userLoggedIn) {
      findings.push({ level: 'info', message: 'No user is signed in (valid pre-login state).' });
    } else if (!role) {
      findings.push({ level: 'warning', message: 'Signed-in user has no role assigned.' });
    }
    if (isDemo) {
      findings.push({ level: 'info', message: 'Running in demo mode (read-only).' });
    } else if (isReadOnly) {
      findings.push({ level: 'info', message: 'Running in read-only mode.' });
    }

    report.sections.authentication = Object.assign(
      { userLoggedIn: userLoggedIn, isDemo: isDemo, isReadOnly: isReadOnly, role: role },
      _section(findings)
    );
  }

  function _currentUserSection(report, user, profiles) {
    const findings = [];
    const section = { uid: null, role: null, hasEmail: false, profileExists: false };

    if (!user) {
      findings.push({ level: 'info', message: 'No current user.' });
      report.sections.currentUser = Object.assign(section, _section(findings));
      return;
    }

    section.uid = user.uid || null;
    section.role = user.role || null;
    section.hasEmail = _isNonEmpty(user.email);

    if (section.uid && profiles && profiles[section.uid]) {
      section.profileExists = true;
    } else if (section.uid) {
      findings.push({ level: 'warning', message: 'Current user has no profile record.' });
    }

    if (!section.hasEmail) {
      findings.push({ level: 'warning', message: 'Current user has no email on the session.' });
    }
    report.sections.currentUser = Object.assign(section, _section(findings));
  }

  function _currentStoreSection(report, user, data) {
    const findings = [];
    let storeId = null;
    if (typeof AuthService !== 'undefined' && typeof AuthService.getSessionStoreId === 'function') {
      storeId = AuthService.getSessionStoreId() || null;
    }
    if (!storeId && typeof window !== 'undefined' && typeof window._getActiveStoreId === 'function') {
      try { storeId = window._getActiveStoreId() || null; } catch (e) { storeId = null; }
    }

    const section = { storeId: storeId, storeExists: false, isDefault: false };
    let store = null;
    if (storeId) {
      try {
        store = _getStore(data, storeId);
      } catch (e) {
        store = null;
      }
    }
    if (storeId && store) {
      section.storeExists = true;
      section.isDefault = storeId === (StoreService.DEFAULT_STORE_ID || 'store_001');
    } else if (storeId) {
      findings.push({ level: 'warning', message: 'Active store "' + storeId + '" has no store document.' });
    } else if (user) {
      findings.push({ level: 'info', message: 'No active store resolved for the signed-in user.' });
    } else {
      findings.push({ level: 'info', message: 'No active store (not signed in).' });
    }

    report.sections.currentStore = Object.assign(section, _section(findings));
  }

  function _membershipsSection(report, user, data) {
    const findings = [];
    const docs = data.memberships || [];
    const total = docs.length;
    const byRole = _countBy(docs, 'role');
    const byStore = _countBy(docs, 'storeId');

    let forCurrentUser = 0;
    if (user && user.uid) {
      forCurrentUser = docs.filter(function (m) {
        return m && m.uid === user.uid;
      }).length;
    }
    if (user && user.uid && forCurrentUser === 0) {
      findings.push({ level: 'warning', message: 'Signed-in user has no memberships.' });
    }

    const orphaned = [];
    docs.forEach(function (m) {
      if (m && m.storeId && !_storeExists(data, m.storeId)) {
        orphaned.push(_safeId('memberships', m.id));
      }
    });
    if (orphaned.length) {
      findings.push({ level: 'warning', message: orphaned.length + ' membership(s) reference a missing store.' });
    }

    report.sections.memberships = Object.assign(
      { total: total, byRole: byRole, byStore: byStore, forCurrentUser: forCurrentUser },
      _section(findings)
    );
  }

  function _storesSection(report, data) {
    const findings = [];
    const docs = data.stores || [];
    const total = docs.length;
    const ownerless = docs.filter(function (s) {
      return !s || !_isNonEmpty(s.primaryOwnerUid);
    }).length;

    if (total === 0) {
      findings.push({ level: 'warning', message: 'No store documents exist.' });
    }
    if (ownerless > 0) {
      findings.push({ level: 'warning', message: ownerless + ' store(s) have no primary owner.' });
    }
    if (typeof StoreService !== 'undefined' && StoreService.DEFAULT_STORE_ID) {
      if (!_storeExists(data, StoreService.DEFAULT_STORE_ID)) {
        findings.push({ level: 'info', message: 'Default store "' + StoreService.DEFAULT_STORE_ID + '" is not present.' });
      }
    }

    report.sections.stores = Object.assign(
      { total: total, ownerless: ownerless },
      _section(findings)
    );
  }

  function _tokenCollectionSection(report, name, docs, statusField, data) {
    const findings = [];
    const total = docs.length;
    const byStatus = _countBy(docs, statusField);

    const orphaned = docs.filter(function (d) {
      return d && _isNonEmpty(d.storeId) && !_storeExists(data, d.storeId);
    }).length;
    if (orphaned) {
      findings.push({ level: 'warning', message: orphaned + ' record(s) reference a missing store.' });
    }
    const missingTarget = docs.filter(function (d) {
      return d && !_isNonEmpty(d.email) && !_isNonEmpty(d.phone) && !_isNonEmpty(d.target);
    }).length;
    if (missingTarget) {
      findings.push({ level: 'warning', message: missingTarget + ' record(s) have no target (email/phone/recovery target).' });
    }

    report.sections[name] = Object.assign(
      { total: total, byStatus: byStatus },
      _section(findings)
    );
  }

  function _synchronizationSection(report) {
    const findings = [];
    const fss = typeof FirestoreSyncService !== 'undefined' ? FirestoreSyncService : null;
    const connected = !!(fss && fss.isConnected && fss.isConnected());

    if (!fss) {
      findings.push({ level: 'warning', message: 'FirestoreSyncService is unavailable.' });
    } else if (!connected) {
      findings.push({ level: 'warning', message: 'Not connected to Firestore — running on the local cache only.' });
    }

    report.sections.synchronization = Object.assign(
      { connected: connected },
      _section(findings)
    );
  }

  function _hydrationSection(report) {
    const findings = [];
    const fss = typeof FirestoreSyncService !== 'undefined' ? FirestoreSyncService : null;
    const available = !!(fss && typeof fss.hydrateCollection === 'function' && typeof fss.ensureSourceOfTruth === 'function');

    findings.push({ level: 'info', message: 'Hydration is driven by ensureSourceOfTruth at sign-in; no persisted result exists.' });
    if (!available) {
      findings.push({ level: 'warning', message: 'Hydration APIs are unavailable.' });
    } else {
      findings.push({ level: 'info', message: 'Hydration APIs are available; diagnostics does not invoke them (read-only).' });
    }

    report.sections.hydration = Object.assign(
      { hydratedCollections: IDENTITY_COLLECTIONS.length, available: available },
      _section(findings, 'informational')
    );
  }

  function _reconciliationSection(report) {
    const findings = [];
    const fss = typeof FirestoreSyncService !== 'undefined' ? FirestoreSyncService : null;
    const available = !!(fss && typeof fss.reconcileIdentity === 'function');

    if (!available) {
      findings.push({ level: 'warning', message: 'reconcileIdentity is unavailable.' });
    } else {
      findings.push({ level: 'info', message: 'reconcileIdentity is available; diagnostics does not invoke it (read-only).' });
    }
    findings.push({ level: 'info', message: 'No persisted reconciliation result exists; reconciliation is stateless.' });

    report.sections.reconciliation = Object.assign(
      { available: available },
      _section(findings, 'informational')
    );
  }

  function _integritySection(report, stats) {
    const findings = [];
    let integrity = null;
    if (typeof IdentityIntegrityService !== 'undefined' && typeof IdentityIntegrityService.validate === 'function') {
      if (stats) stats.integrityValidations++;
      try {
        integrity = IdentityIntegrityService.validate();
      } catch (e) {
        integrity = { ran: false, error: String(e && e.message || e), issues: [] };
      }
    }

    if (!integrity) {
      findings.push({ level: 'warning', message: 'IdentityIntegrityService is unavailable.' });
      report.sections.integrity = Object.assign({ available: false, issueCount: 0 }, _section(findings, 'warning'));
      return integrity;
    }

    if (integrity.error) {
      findings.push({ level: 'error', message: 'Integrity check failed: ' + integrity.error });
    } else if (integrity.issueCount > 0) {
      findings.push({ level: 'warning', message: integrity.issueCount + ' integrity issue(s) detected (none auto-repaired).' });
    }

    (integrity.issues || []).slice(0, 20).forEach(function (issue) {
      findings.push({
        level: issue.action === 'repaired' ? 'info' : 'warning',
        message: issue.code + ' in ' + issue.collection + ' [' + _safeId(issue.collection, issue.id) + ']' +
          (issue.action === 'repaired' ? ' (repaired)' : ' (reported)')
      });
    });

    report.sections.integrity = Object.assign(
      { available: true, issueCount: (integrity.issues || []).length, repaired: integrity.repaired || 0, reported: integrity.reported || 0 },
      _section(findings)
    );
    return integrity;
  }


  function _buildMetadata(report, user, profiles, integrity, data) {
    const inconsistencies = [];
    Object.keys(report.sections).forEach(function (key) {
      const section = report.sections[key];
      (section.findings || []).forEach(function (f) {
        if (f.level === 'warning' || f.level === 'error') {
          inconsistencies.push(key + ': ' + f.message);
        }
      });
    });

    const fss = typeof FirestoreSyncService !== 'undefined' ? FirestoreSyncService : null;
    const readiness = {
      authInitialized: !!user,
      syncConfigured: !!(fss && fss.isConnected && fss.isConnected()),
      reconciliationAvailable: !!(fss && typeof fss.reconcileIdentity === 'function'),
      integrityAvailable: !!(typeof IdentityIntegrityService !== 'undefined' && typeof IdentityIntegrityService.validate === 'function'),
      storageAvailable: _hasDb()
    };

    const counts = {
      users: Object.keys(profiles || {}).length,
      stores: (data.stores || []).length,
      storeCodes: (data.store_codes || []).length,
      memberships: (data.memberships || []).length,
      invitations: (data.invitations || []).length,
      emailVerifications: (data.email_verifications || []).length,
      phoneVerifications: (data.phone_verifications || []).length,
      accountRecoveries: (data.account_recoveries || []).length
    };

    report.metadata = {
      counts: counts,
      inconsistencies: inconsistencies,
      lastIntegrityCheck: {
        timestamp: report.generatedAt,
        source: 'live-validation',
        issueCount: integrity && integrity.issues ? integrity.issues.length : null,
        changed: integrity ? (integrity.changed === true) : null,
        error: integrity ? integrity.error : null
      },
      lastReconciliation: {
        status: 'informational',
        note: 'reconcileIdentity is stateless; no persisted result to report and read-only diagnostics does not invoke it.',
        available: readiness.reconciliationAvailable
      },
      lastHydration: {
        status: 'informational',
        note: 'Hydration runs as part of ensureSourceOfTruth at sign-in; no persisted result to report and read-only diagnostics does not invoke it.',
        hydratedCollections: IDENTITY_COLLECTIONS.length
      },
      readiness: readiness
    };
  }


  function report() {
    const out = {
      readonly: true,
      domain: 'identity',
      generatedAt: new Date().toISOString(),
      summary: null,
      sections: {},
      metadata: null,
      error: null
    };

    if (!_hasDb()) {
      out.error = 'DBAdapter read APIs unavailable.';
      out.summary = _safeSummary(0, 0, 0, 0, 0);
      return out;
    }

    let user = null;
    let profiles = {};
    try {
      if (typeof AuthService !== 'undefined' && typeof AuthService.getCurrentUser === 'function') {
        user = AuthService.getCurrentUser() || null;
      }
      if (typeof AuthService !== 'undefined' && typeof AuthService.getAllProfiles === 'function') {
        profiles = AuthService.getAllProfiles() || {};
      }
    } catch (e) {
      out.error = String(e && e.message || e);
      out.summary = _safeSummary(0, 0, 0, 0, 0);
      return out;
    }

    // Phase 26: load every identity collection exactly once into a shared
    // snapshot; all sections and metadata read from it.
    const stats = { coreCollectionExports: 0, coreReads: 0, integrityValidations: 0 };
    const data = _loadAllCollections(stats);

    _authenticationSection(out, user);
    _currentUserSection(out, user, profiles);
    _currentStoreSection(out, user, data);
    _membershipsSection(out, user, data);
    _storesSection(out, data);
    _tokenCollectionSection(out, 'invitations', data.invitations || [], 'status', data);
    _tokenCollectionSection(out, 'emailVerifications', data.email_verifications || [], 'status', data);
    _tokenCollectionSection(out, 'phoneVerifications', data.phone_verifications || [], 'status', data);
    _tokenCollectionSection(out, 'accountRecoveries', data.account_recoveries || [], 'status', data);
    _synchronizationSection(out);
    _hydrationSection(out);
    _reconciliationSection(out);
    const integrity = _integritySection(out, stats);
    _buildMetadata(out, user, profiles, integrity, data);

    // Aggregate summary counts.
    const statuses = Object.keys(out.sections).map(function (k) { return out.sections[k].status; });
    out.summary = _safeSummary(
      statuses.length,
      statuses.filter(function (s) { return s === 'healthy'; }).length,
      statuses.filter(function (s) { return s === 'warning'; }).length,
      statuses.filter(function (s) { return s === 'error'; }).length,
      statuses.filter(function (s) { return s === 'informational'; }).length
    );

    Object.assign(_lastRunStats, stats);
    return out;
  }

  // Read-only observation of the last report()'s execution efficiency. Not
  // part of the report payload and never affects report output.
  function getLastRunStats() {
    return {
      coreCollectionExports: _lastRunStats.coreCollectionExports,
      coreReads: _lastRunStats.coreReads,
      integrityValidations: _lastRunStats.integrityValidations
    };
  }

  return {
    report: report,
    getLastRunStats: getLastRunStats
  };
})();

if (typeof window !== 'undefined') {
  window.IdentityDiagnosticsService = IdentityDiagnosticsService;
}
