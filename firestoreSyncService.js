// ============================================================
//  FIRESTORESYNCSERVICE.JS  —  Production Firestore Migration
//  (Phase 17)  — Authentication & Identity domain
//
//  Completes the backend migration for the identity domain:
//    stores, store_codes, memberships, invitations,
//    email_verifications, phone_verifications, account_recoveries,
//    users (profiles)
//
//  Firestore becomes the authoritative store for these collections
//  once connected. LocalStorage remains the synchronous local cache
//  and offline fallback so existing public APIs and the headless
//  regression harness keep working untouched.
//
//  Safety guarantees of the migration (migrateCollection / migrate):
//    • idempotent — safe to run repeatedly
//    • never duplicates records (docs are keyed by their existing id)
//    • never overwrites a valid Firestore record (existing docs skipped)
//    • preserves identifiers and timestamps
//    • preserves relationships (storeId/uid/token/email are copied verbatim)
//
//  The write-through bridge mirrors successful local writes to
//  Firestore, keeping it authoritative. Every Firestore call is
//  fire-and-forget and swallowed — this service can never throw
//  into callers or produce console errors.
//
//  Phase 22 hardened hydration: Firestore→local hydration is strictly
//  additive — it refreshes records Firestore holds and adds records the
//  local cache lacks, but NEVER deletes or overwrites a local identity
//  record because Firestore lacks it. Partial datasets, failed or
//  permission-denied writes, offline reads and interrupted migrations
//  therefore cannot destroy valid identity data.
//
//  A Firestore-like driver is injectable for tests (the headless
//  harness has no Firebase connection); when no driver is connected
//  every operation is a graceful no-op.
// ============================================================

const FirestoreSyncService = (function () {
  'use strict';

  // Identity-domain collections (Authentication & Identity only).
  const IDENTITY_COLLECTIONS = [
    'stores',
    'store_codes',
    'memberships',
    'invitations',
    'email_verifications',
    'phone_verifications',
    'account_recoveries'
  ];

  let _driver = null;          // Firestore db instance (or injectable driver)
  let _connected = false;


  function connect(db) {
    _driver = db || null;
    _connected = !!_driver;
    if (_connected && typeof console !== 'undefined' && console.info) {
      console.info('[FirestoreSync] Firestore connected — identity migration enabled');
    }
    return _connected;
  }

  function isConnected() {
    return _connected;
  }


  function _isIdentity(collection) {
    return collection === 'users' || IDENTITY_COLLECTIONS.indexOf(collection) !== -1;
  }

  // Reads the local documents for a collection through DBAdapter
  // (the synchronous cache). Falls back to an empty array.
  function _localDocs(collection) {
    try {
      if (collection === 'users') {
        // User profiles live in AuthService, not a DBAdapter collection.
        const profiles = (typeof AuthService !== 'undefined' && AuthService.getAllProfiles)
          ? AuthService.getAllProfiles() || {} : {};
        return Object.keys(profiles).map(function (uid) {
          const p = profiles[uid] || {};
          return { id: uid, role: p.role || 'staff', displayName: p.displayName || '' };
        });
      }
      return (typeof DBAdapter !== 'undefined' && DBAdapter.exportCollection)
        ? (DBAdapter.exportCollection(collection) || []) : [];
    } catch (e) {
      return [];
    }
  }

  async function _docExists(db, collection, id) {
    try {
      const snap = await db.collection(collection).doc(id).get();
      return !!(snap && snap.exists);
    } catch (e) {
      return false;
    }
  }

  async function _setDoc(db, collection, id, data) {
    try {
      await db.collection(collection).doc(id).set(data, { merge: true });
      return true;
    } catch (e) {
      return false;
    }
  }


  // Idempotent migration of one collection. Never overwrites an existing
  // Firestore document, never duplicates, preserves ids + timestamps.
  async function migrateCollection(collection, driver) {
    const db = driver || _driver;
    if (!db) return { collection: collection, migrated: 0, skipped: 0, total: 0 };

    const docs = _localDocs(collection);
    let migrated = 0;
    let skipped = 0;

    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      if (!doc) continue;
      // Preserve identifiers: prefer the stored `id`, fall back to the
      // token key used by invitation/recovery documents.
      const docId = (doc.id !== undefined && doc.id !== null) ? String(doc.id)
        : (doc.token !== undefined && doc.token !== null) ? String(doc.token) : null;
      if (!docId) continue;
      if (await _docExists(db, collection, docId)) {
        skipped++;
        continue;
      }
      // Preserve timestamps as stored locally.
      if (await _setDoc(db, collection, docId, doc)) migrated++;
    }

    return { collection: collection, migrated: migrated, skipped: skipped, total: docs.length };
  }

  // Migrate every identity-domain collection. Returns per-collection stats.
  async function migrate(driver) {
    const db = driver || _driver;
    if (!db) return { ran: false, results: [] };

    const results = [];
    for (let i = 0; i < IDENTITY_COLLECTIONS.length; i++) {
      results.push(await migrateCollection(IDENTITY_COLLECTIONS[i], db));
    }
    results.push(await migrateCollection('users', db));
    return { ran: true, results: results };
  }

  // Pulls the authoritative Firestore documents into the local cache so
  // offline reads observe them. Hydration is STRICTLY ADDITIVE against
  // the local cache (Phase 22): it never deletes a local identity record
  // and never overwrites one simply because Firestore lacks it. A
  // snapshot only ever (a) refreshes records Firestore still holds and
  // (b) adds records the local cache does not have yet. Records present
  // locally but absent from the snapshot are preserved unchanged, so
  // partial datasets, failed / permission-denied writes, offline reads,
  // interrupted migrations and incremental retries can never destroy
  // valid identity data. "Missing from Firestore" is never treated as
  // "deleted". Repeated hydration of the same snapshot is idempotent.
  // Never re-mirrors (seed has no bridge).

  // Merges a local document with its authoritative Firestore counterpart.
  // Firestore fields win on conflict; local timestamps survive when the
  // snapshot omits them.
  function _mergeHydrated(localDoc, remoteDoc) {
    const merged = Object.assign({}, localDoc, remoteDoc);
    if (localDoc && remoteDoc) {
      if (!remoteDoc.createdAt && localDoc.createdAt) merged.createdAt = localDoc.createdAt;
      if (!remoteDoc.updatedAt && localDoc.updatedAt) merged.updatedAt = localDoc.updatedAt;
    }
    return merged;
  }

  async function hydrateCollection(collection, driver) {
    const db = driver || _driver;
    const stats = { collection: collection, hydrated: 0, refreshed: 0, preserved: 0 };
    if (!db) return stats;

    let remote = [];
    try {
      const snap = await db.collection(collection).get();
      snap.forEach(function (d) {
        remote.push(Object.assign({ id: d.id }, d.data ? d.data() : {}));
      });
    } catch (e) {
      remote = []; // offline / read-denied → nothing to apply, local cache untouched
    }

    let local = [];
    try {
      local = (typeof DBAdapter !== 'undefined' && DBAdapter.exportCollection)
        ? (DBAdapter.exportCollection(collection) || []).slice() : [];
    } catch (e) {
      local = [];
    }

    // Start from the full local cache, then refresh / add records the
    // snapshot carries. Nothing local is dropped.
    const byId = new Map();
    let localCount = 0;
    local.forEach(function (doc) {
      if (doc && doc.id !== undefined && doc.id !== null) {
        byId.set(String(doc.id), doc);
        localCount++;
      }
    });

    remote.forEach(function (doc) {
      if (!doc || doc.id === undefined || doc.id === null) return;
      const id = String(doc.id);
      const existing = byId.get(id);
      if (existing) {
        byId.set(id, _mergeHydrated(existing, doc));
        stats.refreshed++;
      } else {
        byId.set(id, doc);
      }
      stats.hydrated++;
    });

    stats.preserved = localCount - stats.refreshed;

    if (byId.size && typeof DBAdapter !== 'undefined' && DBAdapter.seed) {
      try { DBAdapter.seed(collection, Array.from(byId.values())); } catch (e2) { /* non-fatal */ }
    }
    return stats;
  }

  async function hydrate(driver) {
    const db = driver || _driver;
    if (!db) return { ran: false, results: [] };
    const results = [];
    for (let i = 0; i < IDENTITY_COLLECTIONS.length; i++) {
      results.push(await hydrateCollection(IDENTITY_COLLECTIONS[i], db));
    }
    return { ran: true, results: results };
  }

  // Registered as DBAdapter's sync bridge so every successful identity
  // write/remove is mirrored to Firestore. Fire-and-forget + swallowed.

  function mirrorLocalWrite(collection, id, data) {
    if (!_connected || !_isIdentity(collection)) return;
    const db = _driver;
    const docId = String(id);
    Promise.resolve().then(async function () {
      await _setDoc(db, collection, docId, data);
    }).catch(function () { /* swallow — bridge never throws */ });
  }

  function mirrorLocalRemove(collection, id) {
    if (!_connected || !_isIdentity(collection)) return;
    const db = _driver;
    const docId = String(id);
    Promise.resolve().then(async function () {
      try {
        await db.collection(collection).doc(docId).delete();
      } catch (e) { /* swallow */ }
    }).catch(function () { /* swallow */ });
  }

  // Attach the write-through bridge to DBAdapter (single funnel). The
  // bridge is installed regardless of connectivity; it no-ops until a
  // driver is connected, keeping the sync layer inert in offline/e2e.
  function attachToDB(dbAdapter) {
    if (dbAdapter && typeof dbAdapter.setSyncBridge === 'function') {
      try {
        dbAdapter.setSyncBridge({
          write: mirrorLocalWrite,
          remove: mirrorLocalRemove
        });
      } catch (e) { /* non-fatal */ }
    }
  }

  // Ensures the runtime cache reflects authoritative Firestore identity data
  // before routing decisions read it. Idempotent per session: the one-time
  // local→Firestore backfill (migrate) runs first, then the additive
  // Firestore→local hydration (Phase 22) refreshes the cache without ever
  // dropping a local identity record the snapshot lacks. Offline or
  // already-requested → graceful, no duplicate work.

  let _sourceTruthReady = null;

  function ensureSourceOfTruth() {
    if (!_connected) return Promise.resolve(false);
    if (_sourceTruthReady) return _sourceTruthReady;
    _sourceTruthReady = (async function () {
      try {
        await migrate();
        await hydrate();
        return true;
      } catch (e) {
        _sourceTruthReady = null; // allow a retry on transient failure
        return false;
      }
    })();
    return _sourceTruthReady;
  }

  // One-time deterministic migration from legacy identifiers to the
  // canonical Firebase Authentication UID. Never guesses: a legacy uid is
  // only mapped when a record bound to the authenticated email conclusively
  // carries that uid. Every evidence source is email-bound:
  //   • profiles            — email or displayName exactly matches the email
  //   • invitations         — ACCEPTED for the email (acceptedBy = the user)
  //   • email verifications — record for the email (uid / requestedBy)
  //   • account recoveries  — record for the target email (uid / requestedBy)
  //
  // Phone verification records, store ownership and memberships carry no
  // global email binding, so they are SCANNED but never used as evidence —
  // deriving identity from them would be a guess. The canonical Firebase UID
  // is never overwritten and no identity is ever invented.
  //
  // Applies the mapping to memberships (uid + document key), store ownership,
  // invitation actors and verification/recovery records, preserving
  // timestamps, roles, invitations and relationships. Idempotent:
  // already-canonical records are skipped and duplicates are prevented — a
  // canonical membership wins, the legacy duplicate is removed.
  //
  // Phase 23: every verified email-bound source is now harvested (including
  // account_recovery.uid) and the report exposes why reconciliation ran or
  // was skipped (reason + per-source evidence/record counts) so a genuinely
  // unreconcilable legacy user is reported transparently — with all records
  // preserved and nothing mutated.

  function _normalizeEmail(v) {
    return v ? String(v).trim().toLowerCase() : '';
  }

  function _mirrorFirestoreRemove(collection, id) {
    if (!_connected || !_isIdentity(collection)) return;
    const db = _driver;
    Promise.resolve().then(async function () {
      try { await db.collection(collection).doc(String(id)).delete(); } catch (e) { /* swallow */ }
    }).catch(function () { /* swallow */ });
  }

  function _mirrorFirestoreWrite(collection, id, data) {
    if (!_connected || !_isIdentity(collection)) return;
    const db = _driver;
    Promise.resolve().then(async function () {
      try { await _setDoc(db, collection, String(id), data); } catch (e) { /* swallow */ }
    }).catch(function () { /* swallow */ });
  }

  function reconcileIdentity({ firebaseUid = null, email = null } = {}) {
    const report = {
      firebaseUid: firebaseUid,
      email: email || null,
      mappedUids: [],
      memberships: 0,
      stores: 0,
      invitations: 0,
      verificationRecords: 0,
      profiles: 0,
      duplicatesPrevented: 0,
      reconciled: false,
      reason: null,
      evidenceSources: null,
      recordsScanned: null,
      evidenceDetail: null
    };
    if (!firebaseUid || !email) {
      report.reason = 'missing_identity_context';
      return report;
    }

    const emailMeta = _normalizeEmail(email);
    const map = {};
    const evidence = function (legacyUid) {
      if (legacyUid && legacyUid !== firebaseUid && !map[legacyUid]) map[legacyUid] = firebaseUid;
    };

    // ── 1. Build the deterministic legacy → Firebase UID mapping ──
    // Per-source counters so the caller can see exactly what was examined
    // and where evidence (if any) was found.
    const recordsScanned = {
      profiles: 0,
      invitations: 0,
      emailVerifications: 0,
      accountRecoveries: 0,
      phoneVerifications: 0,
      stores: 0,
      memberships: 0
    };
    const evidenceSources = {
      profiles: 0,
      invitations: 0,
      emailVerifications: 0,
      accountRecoveries: 0
    };

    let profiles = {};
    try {
      if (typeof AuthService !== 'undefined' && AuthService.getAllProfiles) profiles = AuthService.getAllProfiles() || {};
    } catch (e) { profiles = {}; }

    Object.keys(profiles).forEach(function (k) {
      recordsScanned.profiles++;
      const p = profiles[k] || {};
      if (emailMeta && _normalizeEmail(p.email || p.displayName) === emailMeta) {
        evidence(k);
        evidenceSources.profiles++;
      }
    });

    try {
      (DBAdapter.exportCollection('invitations') || []).forEach(function (inv) {
        if (!inv) return;
        recordsScanned.invitations++;
        // Only an ACCEPTED invitation links the invitee to the bound email.
        // createdBy/revokedBy are never evidence — a store manager may invite
        // someone else, so the creator is not conclusively the invitee.
        if (emailMeta && _normalizeEmail(inv.email) === emailMeta && inv.acceptedBy) {
          evidence(inv.acceptedBy);
          evidenceSources.invitations++;
        }
      });
    } catch (e) { /* non-fatal */ }

    try {
      (DBAdapter.exportCollection('email_verifications') || []).forEach(function (v) {
        if (!v) return;
        recordsScanned.emailVerifications++;
        if (emailMeta && _normalizeEmail(v.email) === emailMeta) {
          if (v.uid) { evidence(v.uid); evidenceSources.emailVerifications++; }
          if (v.requestedBy) { evidence(v.requestedBy); evidenceSources.emailVerifications++; }
        }
      });
    } catch (e) { /* non-fatal */ }

    try {
      (DBAdapter.exportCollection('account_recoveries') || []).forEach(function (r) {
        if (!r) return;
        recordsScanned.accountRecoveries++;
        // A recovery record is bound to its verified target: both `uid` and
        // `requestedBy` name the account owner of that target (Phase 12
        // writes requestedBy = uid), so both are conclusive when the target
        // is the authenticated email.
        if (emailMeta && _normalizeEmail(r.target) === emailMeta) {
          if (r.uid) { evidence(r.uid); evidenceSources.accountRecoveries++; }
          if (r.requestedBy) { evidence(r.requestedBy); evidenceSources.accountRecoveries++; }
        }
      });
    } catch (e) { /* non-fatal */ }

    // Scanned but never evidence: no global email/phone→Firebase binding
    // exists for these, so deriving identity from them would be a guess.
    try {
      recordsScanned.phoneVerifications = (DBAdapter.exportCollection('phone_verifications') || []).filter(function (p) { return !!p; }).length;
    } catch (e) { /* non-fatal */ }
    try {
      recordsScanned.stores = (DBAdapter.exportCollection('stores') || []).filter(function (s) { return !!s; }).length;
    } catch (e) { /* non-fatal */ }
    try {
      recordsScanned.memberships = (DBAdapter.exportCollection('memberships') || []).filter(function (m) { return !!m; }).length;
    } catch (e) { /* non-fatal */ }

    report.recordsScanned = recordsScanned;
    report.evidenceSources = evidenceSources;

    const legacyUids = Object.keys(map);
    if (!legacyUids.length) {
      // Genuinely insufficient evidence: preserve every record, mutate
      // nothing, and explain exactly why reconciliation was skipped.
      report.reason = 'no_deterministic_evidence';
      report.evidenceDetail = 'No record bound to the authenticated email (' + emailMeta + ') carries a legacy uid. ' +
        'Profiles, invitations, email verifications and account recoveries were examined. ' +
        'Phone verifications, store ownership and memberships carry no global email binding and cannot prove identity. ' +
        'No data was changed.';
      return report;
    }
    report.reconciled = true;
    report.mappedUids = legacyUids;

    const isMapped = function (uid) { return !!uid && map[uid] !== undefined; };

    const membershipId = function (storeId, uid) {
      if (typeof MembershipService !== 'undefined' && MembershipService.membershipId) return MembershipService.membershipId(storeId, uid);
      return storeId + '__' + uid;
    };

    // ── 2. Memberships (uid + document key) ──
    try {
      const memberships = (DBAdapter.exportCollection('memberships') || []).slice();
      memberships.forEach(function (m) {
        if (!m || !m.uid || m.uid === firebaseUid || !isMapped(m.uid)) return;
        const canonicalId = membershipId(m.storeId, firebaseUid);
        if (DBAdapter.read('memberships', canonicalId)) {
          DBAdapter.remove('memberships', m.id);
          report.duplicatesPrevented++;
          return;
        }
        DBAdapter.upsertPreserve('memberships', Object.assign({}, m, { id: canonicalId, uid: firebaseUid }));
        DBAdapter.remove('memberships', m.id);
        report.memberships++;
      });
    } catch (e) { /* non-fatal */ }

    // ── 3. Store ownership ──
    try {
      (DBAdapter.exportCollection('stores') || []).forEach(function (s) {
        if (!s || !isMapped(s.primaryOwnerUid) || s.primaryOwnerUid === firebaseUid) return;
        DBAdapter.upsertPreserve('stores', Object.assign({}, s, { primaryOwnerUid: firebaseUid }));
        report.stores++;
      });
    } catch (e) { /* non-fatal */ }

    // ── 4. Invitation actors ──
    try {
      (DBAdapter.exportCollection('invitations') || []).forEach(function (inv) {
        if (!inv) return;
        const updated = Object.assign({}, inv);
        if (isMapped(updated.createdBy)) updated.createdBy = firebaseUid;
        if (isMapped(updated.acceptedBy)) updated.acceptedBy = firebaseUid;
        if (isMapped(updated.revokedBy)) updated.revokedBy = firebaseUid;
        if (updated.createdBy !== inv.createdBy || updated.acceptedBy !== inv.acceptedBy || updated.revokedBy !== inv.revokedBy) {
          DBAdapter.upsertPreserve('invitations', updated);
          report.invitations++;
        }
      });
    } catch (e) { /* non-fatal */ }

    // ── 5. Verification / recovery records (informational uid/requestedBy) ──
    ['email_verifications', 'phone_verifications', 'account_recoveries'].forEach(function (collection) {
      try {
        (DBAdapter.exportCollection(collection) || []).forEach(function (rec) {
          if (!rec) return;
          const updated = Object.assign({}, rec);
          if (isMapped(updated.uid)) updated.uid = firebaseUid;
          if (isMapped(updated.requestedBy)) updated.requestedBy = firebaseUid;
          if (updated.uid !== rec.uid || updated.requestedBy !== rec.requestedBy) {
            DBAdapter.upsertPreserve(collection, updated);
            report.verificationRecords++;
          }
        });
      } catch (e) { /* non-fatal */ }
    });

    // ── 6. Profiles (legacy key → canonical Firebase UID) ──
    legacyUids.forEach(function (legacyUid) {
      if (!profiles[legacyUid]) return;
      const renamed = (typeof AuthService !== 'undefined' && AuthService.renameProfileKey)
        ? AuthService.renameProfileKey(legacyUid, firebaseUid) : false;
      if (renamed) {
        report.profiles++;
        let canonicalRole = 'staff';
        try {
          const canonical = (typeof AuthService !== 'undefined' && AuthService.getUserProfile)
            ? AuthService.getUserProfile(firebaseUid) : null;
          if (canonical && canonical.role) canonicalRole = canonical.role;
        } catch (e) { /* non-fatal */ }
        _mirrorFirestoreWrite('users', firebaseUid, { id: firebaseUid, role: canonicalRole });
        _mirrorFirestoreRemove('users', legacyUid);
      }
    });

    return report;
  }

  return {
    IDENTITY_COLLECTIONS: IDENTITY_COLLECTIONS,
    connect: connect,
    isConnected: isConnected,
    migrateCollection: migrateCollection,
    migrate: migrate,
    hydrateCollection: hydrateCollection,
    hydrate: hydrate,
    ensureSourceOfTruth: ensureSourceOfTruth,
    reconcileIdentity: reconcileIdentity,
    mirrorLocalWrite: mirrorLocalWrite,
    mirrorLocalRemove: mirrorLocalRemove,
    attachToDB: attachToDB
  };
})();
