// ============================================================
//  DBADAPTER.JS  —  Unified Database Abstraction Layer (Phase 2)
//  Backend: localStorage (sync, always available) + Firestore (async, optional).
//  All services use this adapter. No service knows the backend.
//  Path format: "collectionName" or "collectionName/docId"
//
//  Phase 2: Firestore async methods added for Firebase migration.
//  Existing sync API is UNCHANGED — no service-layer code breaks.
//  Phase 17: for the identity domain Firestore is the source of
//  truth; localStorage remains a cache/offline fallback. Other
//  domains still treat localStorage as the source of truth.
// ============================================================

const DBAdapter = (function () {
  const STORAGE_PREFIX = 'rackfinder_v3_';

  // Firestore state (set by FirebaseConfig.init)
  let _firestoreAvailable = false;
  let _db = null;


  function connectFirestore(firestoreInstance) {
    _db = firestoreInstance;
    _firestoreAvailable = !!firestoreInstance;
    if (_firestoreAvailable) {
      console.log('[DBAdapter] Firestore connected');
    }
  }

  function isFirestoreAvailable() {
    return _firestoreAvailable && !!_db;
  }

  // ── READ-ONLY BACKSTOP ─────────────────────────────────
  // Final line of defense: even if a mutator is invoked directly from
  // DevTools (bypassing UI and service checks), no business data may be
  // persisted by a read-only (DEMO) user. Only meta collections that
  // exist purely for logging/auditing are exempt.
  const META_COLLECTIONS = new Set(['error', 'audit']);
  let _readOnlyWarned = false;

  // Optional bridge attached by FirestoreSyncService. Successful local
  // writes/removes are mirrored to Firestore (fire-and-forget, swallowed)
  // so Firestore stays authoritative. Absent/offline → inert no-op.
  let _syncBridge = null;

  function setSyncBridge(bridge) {
    _syncBridge = bridge || null;
  }

  function _emitWriteBridge(collection, id, data) {
    if (!_syncBridge || typeof _syncBridge.write !== 'function') return;
    try { _syncBridge.write(collection, id, data); } catch (e) { /* non-fatal */ }
  }

  function _emitRemoveBridge(collection, id) {
    if (!_syncBridge || typeof _syncBridge.remove !== 'function') return;
    try { _syncBridge.remove(collection, id); } catch (e) { /* non-fatal */ }
  }

  function _isReadOnly() {
    return typeof AuthService !== 'undefined' &&
      typeof AuthService.isReadOnly === 'function' &&
      AuthService.isReadOnly();
  }

  function _deniedReadOnly(collection) {
    if (!_isReadOnly()) return false;
    if (collection && META_COLLECTIONS.has(collection)) return false;
    if (!_readOnlyWarned) {
      _readOnlyWarned = true;
      console.warn('[DBAdapter] Read-only mode active — write to "' + (collection || '?') + '" blocked.');
    }
    return true;
  }


  function _key(path) {
    return STORAGE_PREFIX + path.replace(/\//g, '_');
  }

  function _getAll(path) {
    const key = _key(path);
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch (e) {
      ErrorLogger.error('getAll error', { module: 'DBAdapter', fn: '_getAll', stack: e.stack });
      return [];
    }
  }

  function _setAll(path, data) {
    const key = _key(path);
    try {
      localStorage.setItem(key, JSON.stringify(data));
      return true;
    } catch (e) {
      ErrorLogger.error('setAll error', { module: 'DBAdapter', fn: '_setAll', stack: e.stack });
      return false;
    }
  }

  // ── CRUD OPERATIONS (sync — localStorage) ────────────────

  function read(collection, id) {
    const all = _getAll(collection);
    return all.find(doc => doc.id === id) || null;
  }

  function query(collection, filters) {
    filters = filters || {};
    let results = _getAll(collection);

    if (filters.where && Array.isArray(filters.where)) {
      filters.where.forEach(([field, op, value]) => {
        results = results.filter(doc => {
          const fieldValue = _getField(doc, field);
          switch (op) {
            case '==': return fieldValue === value;
            case '!=': return fieldValue !== value;
            case '>': return fieldValue > value;
            case '>=': return fieldValue >= value;
            case '<': return fieldValue < value;
            case '<=': return fieldValue <= value;
            case 'array-contains': return Array.isArray(fieldValue) && fieldValue.includes(value);
            case 'in': return Array.isArray(value) && value.includes(fieldValue);
            default: return true;
          }
        });
      });
    }

    if (filters.orderBy) {
      const [field, dir] = filters.orderBy;
      const direction = dir || 'asc';
      results.sort((a, b) => {
        const av = _getField(a, field);
        const bv = _getField(b, field);
        if (av < bv) return direction === 'desc' ? 1 : -1;
        if (av > bv) return direction === 'desc' ? -1 : 1;
        return 0;
      });
    }

    if (filters.limit && typeof filters.limit === 'number') {
      results = results.slice(0, filters.limit);
    }

    return results;
  }

  function write(collection, id, data) {
    if (_deniedReadOnly(collection)) return null;
    const all = _getAll(collection);
    const idx = all.findIndex(doc => doc.id === id);
    const now = new Date().toISOString();
    const doc = { ...data, id, updatedAt: now };

    if (idx >= 0) {
      all[idx] = { ...all[idx], ...doc };
    } else {
      doc.createdAt = doc.createdAt || now;
      all.push(doc);
    }

    _setAll(collection, all);
    const saved = idx >= 0 ? all[idx] : doc;
    _emitWriteBridge(collection, id, saved);
    return saved;
  }

  // Upsert a document while preserving its stored timestamps (createdAt /
  // updatedAt are kept unless the caller supplies them). Used by identity
  // reconciliation so canonicalization never rewrites audit history. Mirrors
  // to Firestore through the write-through bridge, like write().
  function upsertPreserve(collection, doc) {
    if (_deniedReadOnly(collection)) return null;
    if (!doc || !doc.id) return null;
    const all = _getAll(collection);
    const idx = all.findIndex(d => d.id === doc.id);
    if (idx >= 0) {
      all[idx] = Object.assign({}, all[idx], doc);
    } else {
      all.push(Object.assign({}, doc));
    }
    _setAll(collection, all);
    const saved = idx >= 0 ? all[idx] : doc;
    _emitWriteBridge(collection, doc.id, saved);
    return saved;
  }

  function remove(collection, id) {
    if (_deniedReadOnly(collection)) return false;
    const all = _getAll(collection);
    const filtered = all.filter(doc => doc.id !== id);
    if (filtered.length === all.length) return false;
    _setAll(collection, filtered);
    _emitRemoveBridge(collection, id);
    return true;
  }

  function batchWrite(operations) {
    try {
      operations.forEach(op => {
        if (_deniedReadOnly(op.collection)) return;
        write(op.collection, op.id, op.data);
      });
      return true;
    } catch (e) {
      ErrorLogger.error('batchWrite error', { module: 'DBAdapter', fn: 'batchWrite', stack: e.stack });
      return false;
    }
  }

  function seed(collection, documents) {
    if (_deniedReadOnly(collection)) return 0;
    _setAll(collection, documents);
    return documents.length;
  }

  function exportCollection(collection) {
    return _getAll(collection);
  }

  function clearAll() {
    if (_deniedReadOnly('__all__')) return;
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORAGE_PREFIX)) {
        keys.push(key);
      }
    }
    keys.forEach(k => localStorage.removeItem(k));
  }


  function _getField(obj, field) {
    return field.split('.').reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), obj);
  }

  // These methods return Promises. They do NOT replace the sync
  // methods above — they are used for initial data load and
  // periodic sync. localStorage remains the fallback.

  /**
   * Read all documents from a Firestore collection.
   * Returns { docs: [], source: 'firestore' } on success.
   * Returns null on failure (caller falls back to localStorage).
   */
  async function readCollectionFromFirestore(collection) {
    if (!_firestoreAvailable || !_db) return null;

    try {
      const snapshot = await _db.collection(collection).get();
      const docs = [];
      snapshot.forEach(doc => {
        docs.push({ id: doc.id, ...doc.data() });
      });
      return { docs, source: 'firestore' };
    } catch (e) {
      ErrorLogger.warn(`Firestore read failed for "${collection}"`, { module: 'DBAdapter', fn: 'readCollectionFromFirestore' });
      return null;
    }
  }

  /**
   * Write a single document to Firestore.
   * Returns true on success, false on failure.
   */
  async function writeToFirestore(collection, id, data) {
    if (!_firestoreAvailable || !_db) return false;
    if (_deniedReadOnly(collection)) return false;

    try {
      await _db.collection(collection).doc(id).set(data, { merge: true });
      return true;
    } catch (e) {
      ErrorLogger.warn(`Firestore write failed for "${collection}/${id}"`, { module: 'DBAdapter', fn: 'writeToFirestore' });
      return false;
    }
  }

  /**
   * Seed an entire collection to Firestore (batch write).
   * Useful for initial migration. Returns count of docs written.
   */
  async function seedCollectionToFirestore(collection, documents) {
    if (!_firestoreAvailable || !_db) return 0;
    if (_deniedReadOnly(collection)) return 0;

    // Firestore batch limit is 500 — chunk if needed
    const BATCH_SIZE = 500;
    let written = 0;

    for (let i = 0; i < documents.length; i += BATCH_SIZE) {
      const batch = _db.batch();
      const chunk = documents.slice(i, i + BATCH_SIZE);

      chunk.forEach(doc => {
        const ref = _db.collection(collection).doc(doc.id);
        batch.set(ref, doc);
      });

      try {
        await batch.commit();
        written += chunk.length;
      } catch (e) {
        ErrorLogger.warn('Firestore batch write failed', { module: 'DBAdapter', fn: 'seedCollectionToFirestore' });
        break;
      }
    }

    return written;
  }

  /**
   * Migrate a localStorage collection to Firestore.
   * Reads from localStorage, writes to Firestore.
   * Returns { localCount, firestoreCount }.
   */
  async function migrateCollectionToFirestore(collection) {
    const localDocs = _getAll(collection);
    if (localDocs.length === 0) return { localCount: 0, firestoreCount: 0 };

    const firestoreCount = await seedCollectionToFirestore(collection, localDocs);
    return { localCount: localDocs.length, firestoreCount };
  }

  return {
    // Sync (localStorage — always works)
    read,
    query,
    write,
    upsertPreserve,
    remove,
    batchWrite,
    seed,
    exportCollection,
    clearAll,

    // Firestore (async — optional)
    connectFirestore,
    isFirestoreAvailable,
    readCollectionFromFirestore,
    writeToFirestore,
    seedCollectionToFirestore,
    migrateCollectionToFirestore,

    // Firestore write-through bridge (Phase 17)
    setSyncBridge,
  };
})();
