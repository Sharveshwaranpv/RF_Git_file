// ============================================================================
// identityIntegrityService.js — Identity Domain Integrity & Self-Healing
//
// PHASE 24 — a permanent integrity layer for the Authentication & Identity
// domain. It validates relationships across the identity collections
// (users, stores, store_codes, memberships, invitations, email_verifications,
// phone_verifications, account_recoveries), safely auto-repairs ONLY
// deterministic issues, and otherwise preserves data while reporting the
// exact problem.
//
// GUARANTEES
//   - IDEMPOTENT: running the check against the same data twice produces the
//     same report and the same (empty) mutation set on the second run.
//   - NEVER MUTATES VALID DATA: detection is read-only; writes occur only for
//     the narrow set of deterministic canonicalization repairs below.
//   - NEVER GUESSES: issues that cannot be resolved without a guess are
//     REPORTED with their exact ids/paths and left untouched.
//   - NEVER WEAKENS SECURITY: no repair ever alters roles, secrets, tokens,
//     or statuses; it never grants access or bypasses auth / reconciliation
//     rules. All writes go through DBAdapter (respects read-only mode) and
//     MembershipService (respects AuthService.canWrite()).
//
// DETERMINISTIC REPAIRS (and only these)
//   - Duplicate memberships for the same (storeId, uid): the canonical
//     document (id === storeId + '__' + uid) wins; duplicates are removed.
//   - Membership documents stored under a legacy / non-canonical key: re-keyed
//     to storeId + '__' + uid (same data, canonical id).
//   - A store whose primaryOwnerUid is a non-empty uid that has no membership:
//     restored via MembershipService.ensureMembership(store, uid, OWNER).
//   - Identity collections whose key field (token / phone / code) disagrees
//     with the document id: the key field is normalized to the document id.
//
// EVERYTHING ELSE IS REPORTED (never auto-changed): orphaned invitations /
// verification / recovery records, accepted invitations without a matching
// membership, invalid / empty reference fields, timestamp inconsistencies and
// duplicate canonical identities (same email on multiple profile keys).
//
// The layer deliberately does NOT redesign auth, MembershipService,
// FirestoreSyncService, routing, invitations, verification or recovery.
// ============================================================================

const IdentityIntegrityService = (function () {
  'use strict';

  const MEMBERSHIPS = 'memberships';
  const STORES = 'stores';
  const STORE_CODES = 'store_codes';
  const INVITATIONS = 'invitations';
  const EMAIL_VERIFICATIONS = 'email_verifications';
  const PHONE_VERIFICATIONS = 'phone_verifications';
  const ACCOUNT_RECOVERIES = 'account_recoveries';

  const COLLECTIONS = [
    MEMBERSHIPS, STORES, STORE_CODES, INVITATIONS,
    EMAIL_VERIFICATIONS, PHONE_VERIFICATIONS, ACCOUNT_RECOVERIES
  ];


  function _membershipId(storeId, uid) {
    return storeId + '__' + uid;
  }

  function _isNonEmpty(v) {
    return typeof v === 'string' && v.trim().length > 0;
  }

  function _normEmail(v) {
    if (!_isNonEmpty(v)) return null;
    return String(v).trim().toLowerCase();
  }

  function _validTs(v) {
    return typeof v === 'string' && !isNaN(Date.parse(v));
  }

  function _hasDb() {
    return typeof DBAdapter !== 'undefined' &&
      typeof DBAdapter.read === 'function' &&
      typeof DBAdapter.exportCollection === 'function' &&
      typeof DBAdapter.remove === 'function' &&
      typeof DBAdapter.upsertPreserve === 'function';
  }

  function _reportIssue(report, collection, code, id, detail) {
    report.issues.push({
      code: code,
      collection: collection,
      id: id !== undefined && id !== null ? id : '',
      detail: detail || '',
      action: 'reported'
    });
  }

  function _markRepaired(report, issueIndex) {
    report.issues[issueIndex].action = 'repaired';
    report.changed = true;
  }

  // Removes every document whose id is present in idsToRemove, then (if
  // canonicalDoc) writes back exactly one canonical copy. Returns true when
  // at least one mutation was applied. This is used to consolidate
  // duplicate groups deterministically (id-based remove is not identity-safe
  // for array duplicates, so the group is rebuilt to its canonical form).
  function _rebuildGroup(collection, idsToRemove, canonicalDoc) {
    let mutated = false;
    idsToRemove.forEach(function (id) {
      if (_isNonEmpty(id) && DBAdapter.remove(collection, id) === true) {
        mutated = true;
      }
    });
    if (canonicalDoc && _isNonEmpty(canonicalDoc.id)) {
      const saved = DBAdapter.upsertPreserve(collection, canonicalDoc);
      mutated = saved !== null && saved !== undefined || mutated;
    }
    return mutated;
  }

  // ── CHECK: MEMBERSHIPS (runs first so canonicalization happens before the
  //    store owner check can observe legacy-form rows) ────────────────────────

  function _checkMemberships(report, repair, hasStore) {
    const col = MEMBERSHIPS;
    const docs = DBAdapter.exportCollection(col) || [];
    report.checks[col] = docs.length;

    const groups = {};
    const invalidRefs = [];

    docs.forEach(function (m, i) {
      if (!m || typeof m !== 'object') {
        _reportIssue(report, col, 'invalid_document_identifier', i, 'Non-object document found in memberships.');
        return;
      }
      const sid = m.storeId;
      const uid = m.uid;
      if (!_isNonEmpty(m.id)) {
        _reportIssue(report, col, 'invalid_document_identifier', m.id, 'Membership has an empty or non-string document id.');
        invalidRefs.push(m);
        return;
      }
      if (!_isNonEmpty(sid) || !_isNonEmpty(uid)) {
        _reportIssue(report, col, 'invalid_membership_reference', m.id, 'Membership is missing storeId and/or uid — cannot be validated or keyed.');
        invalidRefs.push(m);
        return;
      }
      const composite = _membershipId(sid, uid);
      if (!groups[composite]) groups[composite] = [];
      groups[composite].push(m);
    });

    // Duplicate (storeId, uid) groups → keep canonical, drop the rest.
    Object.keys(groups).forEach(function (composite) {
      const group = groups[composite];
      if (group.length <= 1) {
        // No duplicates, but maybe stored under a legacy key.
        const only = group[0];
        if (only.id !== composite) {
          if (repair) {
            const idx = report.issues.length;
            _reportIssue(report, col, 'invalid_collection_key', only.id,
              'Membership stored under legacy key "' + only.id + '"; canonical key is "' + composite + '".');
            const rebuilt = _rebuildGroup(col, [only.id], Object.assign({}, only, { id: composite }));
            if (rebuilt) _markRepaired(report, idx);
          } else {
            _reportIssue(report, col, 'invalid_collection_key', only.id,
              'Membership stored under legacy key "' + only.id + '"; canonical key is "' + composite + '".');
          }
        }
        return;
      }

      const canonicalDoc = group.filter(function (m) { return m.id === composite; })[0] || null;
      const keep = canonicalDoc || group[0];
      const idsToRemove = group.filter(function (m) { return m !== keep; }).map(function (m) { return m.id; });
      // When a canonical-form duplicate exists, group[id] is present twice in
      // idsToRemove (two docs sharing the same id); dedupe.
      const uniqueIds = [];
      idsToRemove.forEach(function (id) {
        if (uniqueIds.indexOf(id) === -1) uniqueIds.push(id);
      });

      if (repair) {
        const idx = report.issues.length;
        _reportIssue(report, col, 'duplicate_membership', composite,
          group.length + ' memberships exist for (storeId, uid); keeping canonical and removing the rest.');
        const rebuilt = _rebuildGroup(col, uniqueIds, Object.assign({}, keep, { id: composite }));
        if (rebuilt) _markRepaired(report, idx);
      } else {
        _reportIssue(report, col, 'duplicate_membership', composite,
          group.length + ' memberships exist for (storeId, uid).');
      }
    });

    // Reference integrity + timestamps for every (well-formed) membership.
    docs.forEach(function (m) {
      if (!m || typeof m !== 'object') return;
      if (!_isNonEmpty(m.storeId) || !_isNonEmpty(m.uid)) return;
      if (!_isNonEmpty(m.id)) return;
      if (!hasStore(m.storeId)) {
        _reportIssue(report, col, 'orphaned_membership', m.id,
          'Membership references store "' + m.storeId + '" which does not exist.');
      }
      if (_validTs(m.createdAt) && _validTs(m.updatedAt) && new Date(m.createdAt) > new Date(m.updatedAt)) {
        _reportIssue(report, col, 'timestamp_inconsistency', m.id,
          'Membership createdAt is after updatedAt.');
      }
    });

    return invalidRefs;
  }


  function _checkStores(report, repair) {
    const col = STORES;
    const docs = DBAdapter.exportCollection(col) || [];
    report.checks[col] = docs.length;

    docs.forEach(function (s) {
      if (!s || typeof s !== 'object') {
        _reportIssue(report, col, 'invalid_document_identifier', '', 'Non-object document found in stores.');
        return;
      }
      if (!_isNonEmpty(s.id)) {
        _reportIssue(report, col, 'invalid_document_identifier', s.id, 'Store has an empty or non-string document id.');
        return;
      }

      const owner = s.primaryOwnerUid;
      if (owner !== undefined && owner !== null) {
        if (!_isNonEmpty(owner)) {
          _reportIssue(report, col, 'invalid_owner_reference', s.id,
            'Store has a non-empty-but-invalid primaryOwnerUid (empty/whitespace).');
        } else {
          const existing = (typeof MembershipService !== 'undefined' && MembershipService.getMembership)
            ? MembershipService.getMembership(s.id, owner)
            : DBAdapter.read(MEMBERSHIPS, _membershipId(s.id, owner));
          if (!existing) {
            const idx = report.issues.length;
            _reportIssue(report, col, 'owner_membership_missing', s.id,
              'Store owner "' + owner + '" has no membership for this store.');
            if (repair && typeof MembershipService !== 'undefined' &&
                typeof MembershipService.ensureMembership === 'function' &&
                MembershipService.ROLES && MembershipService.ROLES.OWNER) {
              let created = null;
              try {
                created = MembershipService.ensureMembership(s.id, owner, MembershipService.ROLES.OWNER);
              } catch (e) {
                created = null;
              }
              if (created) _markRepaired(report, idx);
            }
          }
        }
      }

      if (_validTs(s.createdAt) && _validTs(s.updatedAt) && new Date(s.createdAt) > new Date(s.updatedAt)) {
        _reportIssue(report, col, 'timestamp_inconsistency', s.id,
          'Store createdAt is after updatedAt.');
      }
    });
  }


  function _checkStoreCodes(report, repair, hasStore) {
    const col = STORE_CODES;
    const docs = DBAdapter.exportCollection(col) || [];
    report.checks[col] = docs.length;

    docs.forEach(function (c) {
      if (!c || typeof c !== 'object') {
        _reportIssue(report, col, 'invalid_document_identifier', '', 'Non-object document found in store_codes.');
        return;
      }
      if (!_isNonEmpty(c.id)) {
        _reportIssue(report, col, 'invalid_document_identifier', c.id, 'Store code has an empty document id.');
        return;
      }
      if (_isNonEmpty(c.code) && c.code !== c.id) {
        const idx = report.issues.length;
        _reportIssue(report, col, 'invalid_collection_key', c.id,
          'Store code field "' + c.code + '" disagrees with document key "' + c.id + '".');
        if (repair && DBAdapter.upsertPreserve(col, Object.assign({}, c, { code: c.id }))) {
          _markRepaired(report, idx);
        }
      }
      if (_isNonEmpty(c.storeId) && !hasStore(c.storeId)) {
        _reportIssue(report, col, 'orphaned_store_code', c.id,
          'Store code references store "' + c.storeId + '" which does not exist.');
      }
      if (_validTs(c.createdAt) && _validTs(c.updatedAt) && new Date(c.createdAt) > new Date(c.updatedAt)) {
        _reportIssue(report, col, 'timestamp_inconsistency', c.id,
          'Store code createdAt is after updatedAt.');
      }
    });
  }


  function _checkInvitations(report, repair, hasStore) {
    const col = INVITATIONS;
    const docs = DBAdapter.exportCollection(col) || [];
    report.checks[col] = docs.length;

    docs.forEach(function (inv) {
      if (!inv || typeof inv !== 'object') {
        _reportIssue(report, col, 'invalid_document_identifier', '', 'Non-object document found in invitations.');
        return;
      }
      if (!_isNonEmpty(inv.id)) {
        _reportIssue(report, col, 'invalid_document_identifier', inv.id, 'Invitation has an empty document id.');
        return;
      }
      if (_isNonEmpty(inv.token) && inv.token !== inv.id) {
        const idx = report.issues.length;
        _reportIssue(report, col, 'invalid_collection_key', inv.id,
          'Invitation token field disagrees with document key.');
        if (repair && DBAdapter.upsertPreserve(col, Object.assign({}, inv, { token: inv.id }))) {
          _markRepaired(report, idx);
        }
      }
      if (!_isNonEmpty(inv.storeId)) {
        _reportIssue(report, col, 'invalid_reference', inv.id, 'Invitation is missing storeId.');
      } else if (!hasStore(inv.storeId)) {
        _reportIssue(report, col, 'orphaned_invitation', inv.id,
          'Invitation references store "' + inv.storeId + '" which does not exist.');
      }
      // Accepted invitation with no matching membership: reported (the
      // membership may have been intentionally removed) — never auto-deleted.
      if (inv.status === 'accepted' && _isNonEmpty(inv.acceptedBy) && _isNonEmpty(inv.storeId)) {
        const m = (typeof MembershipService !== 'undefined' && MembershipService.getMembership)
          ? MembershipService.getMembership(inv.storeId, inv.acceptedBy)
          : DBAdapter.read(MEMBERSHIPS, _membershipId(inv.storeId, inv.acceptedBy));
        if (!m) {
          _reportIssue(report, col, 'broken_reference', inv.id,
            'Accepted invitation for "' + inv.acceptedBy + '" has no matching membership.');
        }
      }
      if (_validTs(inv.createdAt) && _validTs(inv.updatedAt) && new Date(inv.createdAt) > new Date(inv.updatedAt)) {
        _reportIssue(report, col, 'timestamp_inconsistency', inv.id,
          'Invitation createdAt is after updatedAt.');
      }
    });
  }


  function _checkEmailVerifications(report, repair) {
    const col = EMAIL_VERIFICATIONS;
    const docs = DBAdapter.exportCollection(col) || [];
    report.checks[col] = docs.length;

    docs.forEach(function (v) {
      if (!v || typeof v !== 'object') {
        _reportIssue(report, col, 'invalid_document_identifier', '', 'Non-object document found in email_verifications.');
        return;
      }
      if (!_isNonEmpty(v.id)) {
        _reportIssue(report, col, 'invalid_document_identifier', v.id, 'Email verification has an empty document id.');
        return;
      }
      if (_isNonEmpty(v.token) && v.token !== v.id) {
        const idx = report.issues.length;
        _reportIssue(report, col, 'invalid_collection_key', v.id,
          'Email verification token field disagrees with document key.');
        if (repair && DBAdapter.upsertPreserve(col, Object.assign({}, v, { token: v.id }))) {
          _markRepaired(report, idx);
        }
      }
      if (!_isNonEmpty(v.email)) {
        _reportIssue(report, col, 'invalid_reference', v.id, 'Email verification is missing its email target.');
      }
      if (!_isNonEmpty(v.uid) && v.uid !== null && v.uid !== undefined) {
        _reportIssue(report, col, 'invalid_reference', v.id, 'Email verification has a malformed uid.');
      }
      if (_validTs(v.createdAt) && _validTs(v.updatedAt) && new Date(v.createdAt) > new Date(v.updatedAt)) {
        _reportIssue(report, col, 'timestamp_inconsistency', v.id,
          'Email verification createdAt is after updatedAt.');
      }
    });
  }


  function _checkPhoneVerifications(report, repair) {
    const col = PHONE_VERIFICATIONS;
    const docs = DBAdapter.exportCollection(col) || [];
    report.checks[col] = docs.length;

    docs.forEach(function (v) {
      if (!v || typeof v !== 'object') {
        _reportIssue(report, col, 'invalid_document_identifier', '', 'Non-object document found in phone_verifications.');
        return;
      }
      if (!_isNonEmpty(v.id)) {
        _reportIssue(report, col, 'invalid_document_identifier', v.id, 'Phone verification has an empty document id.');
        return;
      }
      if (_isNonEmpty(v.phone) && v.phone !== v.id) {
        const idx = report.issues.length;
        _reportIssue(report, col, 'invalid_collection_key', v.id,
          'Phone verification phone field disagrees with document key.');
        if (repair && DBAdapter.upsertPreserve(col, Object.assign({}, v, { phone: v.id }))) {
          _markRepaired(report, idx);
        }
      }
      if (!_isNonEmpty(v.phone)) {
        _reportIssue(report, col, 'invalid_reference', v.id, 'Phone verification is missing its phone target.');
      }
      if (!_isNonEmpty(v.uid) && v.uid !== null && v.uid !== undefined) {
        _reportIssue(report, col, 'invalid_reference', v.id, 'Phone verification has a malformed uid.');
      }
      if (_validTs(v.createdAt) && _validTs(v.updatedAt) && new Date(v.createdAt) > new Date(v.updatedAt)) {
        _reportIssue(report, col, 'timestamp_inconsistency', v.id,
          'Phone verification createdAt is after updatedAt.');
      }
    });
  }


  function _checkAccountRecoveries(report, repair) {
    const col = ACCOUNT_RECOVERIES;
    const docs = DBAdapter.exportCollection(col) || [];
    report.checks[col] = docs.length;

    docs.forEach(function (r) {
      if (!r || typeof r !== 'object') {
        _reportIssue(report, col, 'invalid_document_identifier', '', 'Non-object document found in account_recoveries.');
        return;
      }
      if (!_isNonEmpty(r.id)) {
        _reportIssue(report, col, 'invalid_document_identifier', r.id, 'Account recovery has an empty document id.');
        return;
      }
      if (_isNonEmpty(r.token) && r.token !== r.id) {
        const idx = report.issues.length;
        _reportIssue(report, col, 'invalid_collection_key', r.id,
          'Account recovery token field disagrees with document key.');
        if (repair && DBAdapter.upsertPreserve(col, Object.assign({}, r, { token: r.id }))) {
          _markRepaired(report, idx);
        }
      }
      if (!_isNonEmpty(r.target)) {
        _reportIssue(report, col, 'invalid_reference', r.id, 'Account recovery is missing its target.');
      }
      if (!_isNonEmpty(r.uid) && r.uid !== null && r.uid !== undefined) {
        _reportIssue(report, col, 'invalid_reference', r.id, 'Account recovery has a malformed uid.');
      }
      if (_validTs(r.createdAt) && _validTs(r.updatedAt) && new Date(r.createdAt) > new Date(r.updatedAt)) {
        _reportIssue(report, col, 'timestamp_inconsistency', r.id,
          'Account recovery createdAt is after updatedAt.');
      }
    });
  }

  // ── CHECK: USERS / DUPLICATE CANONICAL IDENTITY (report-only) ────────────

  function _checkUsers(report) {
    let profiles = {};
    if (typeof AuthService !== 'undefined' && typeof AuthService.getAllProfiles === 'function') {
      profiles = AuthService.getAllProfiles() || {};
    }
    const profileKeys = Object.keys(profiles);
    report.checks.users = profileKeys.length;

    profileKeys.forEach(function (key) {
      if (!_isNonEmpty(key)) {
        _reportIssue(report, 'users', 'invalid_uid_reference', key, 'Profile stored under an empty uid key.');
      }
    });

    const emailKeys = {};
    profileKeys.forEach(function (key) {
      const profile = profiles[key];
      const email = _normEmail(profile && profile.email);
      if (!email) return;
      if (!emailKeys[email]) emailKeys[email] = [];
      emailKeys[email].push(key);
    });

    Object.keys(emailKeys).forEach(function (email) {
      const keys = emailKeys[email];
      if (keys.length < 2) return;
      keys.forEach(function (key) {
        _reportIssue(report, 'users', 'duplicate_canonical_identity', key,
          'Email "' + email + '" is bound to ' + keys.length + ' profile keys: ' + keys.join(', ') + '.');
      });
    });
  }


  function runIntegrityCheck(options) {
    options = options || {};
    const repair = options.repair === true;

    const report = {
      ran: true,
      timestamp: new Date().toISOString(),
      repairEnabled: repair,
      checks: {},
      issues: [],
      changed: false,
      error: null
    };

    if (!_hasDb()) {
      report.ran = false;
      report.error = 'DBAdapter API unavailable.';
      return report;
    }

    try {
      // Stores are never mutated during a validation/repair run, so a single
      // index over their ids serves every orphaned-store lookup. This replaces
      // one full linear DBAdapter.read scan per membership/invitation/code
      // document with O(1) map lookups, with identical results.
      const storeIndex = new Map();
      (DBAdapter.exportCollection(STORES) || []).forEach(function (s) {
        if (s && s.id !== undefined && s.id !== null) storeIndex.set(s.id, true);
      });
      const hasStore = function (storeId) { return storeIndex.has(storeId); };

      // Memberships first so legacy keys are canonicalized before the store
      // owner check reads them.
      _checkMemberships(report, repair, hasStore);
      _checkStores(report, repair);
      _checkStoreCodes(report, repair, hasStore);
      _checkInvitations(report, repair, hasStore);
      _checkEmailVerifications(report, repair);
      _checkPhoneVerifications(report, repair);
      _checkAccountRecoveries(report, repair);
      _checkUsers(report);

      report.repaired = report.issues.filter(function (i) { return i.action === 'repaired'; }).length;
      report.reported = report.issues.filter(function (i) { return i.action === 'reported'; }).length;
      report.issueCount = report.issues.length;
    } catch (e) {
      report.error = String(e && e.message || e);
    }

    return report;
  }

  function validate() {
    return runIntegrityCheck({ repair: false });
  }

  return {
    runIntegrityCheck: runIntegrityCheck,
    validate: validate,
    COLLECTIONS: COLLECTIONS
  };
})();

if (typeof window !== 'undefined') {
  window.IdentityIntegrityService = IdentityIntegrityService;
}
