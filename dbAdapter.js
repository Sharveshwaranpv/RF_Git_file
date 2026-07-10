// ============================================================
//  DBADAPTER.JS  —  Unified Database Abstraction Layer (Phase 1)
//  Swappable backend: localStorage (now) → Firebase (Phase 2).
//  All services use this adapter. No service knows the backend.
//  Path format: "collectionName" or "collectionName/docId"
// ============================================================

const DBAdapter = (function () {
  // ── CONFIG ────────────────────────────────────────────────
  const STORAGE_PREFIX = 'rackfinder_v3_';

  // ── INTERNAL HELPERS ──────────────────────────────────────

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
      console.error('[DBAdapter] getAll error:', e);
      return [];
    }
  }

  function _setAll(path, data) {
    const key = _key(path);
    try {
      localStorage.setItem(key, JSON.stringify(data));
      return true;
    } catch (e) {
      console.error('[DBAdapter] setAll error:', e);
      return false;
    }
  }

  // ── CRUD OPERATIONS ───────────────────────────────────────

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
    return idx >= 0 ? all[idx] : doc;
  }

  function remove(collection, id) {
    const all = _getAll(collection);
    const filtered = all.filter(doc => doc.id !== id);
    if (filtered.length === all.length) return false;
    _setAll(collection, filtered);
    return true;
  }

  function batchWrite(operations) {
    try {
      operations.forEach(op => {
        write(op.collection, op.id, op.data);
      });
      return true;
    } catch (e) {
      console.error('[DBAdapter] batchWrite error:', e);
      return false;
    }
  }

  function seed(collection, documents) {
    _setAll(collection, documents);
    return documents.length;
  }

  function exportCollection(collection) {
    return _getAll(collection);
  }

  function clearAll() {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORAGE_PREFIX)) {
        keys.push(key);
      }
    }
    keys.forEach(k => localStorage.removeItem(k));
  }

  // ── NESTED FIELD ACCESSOR ─────────────────────────────────

  function _getField(obj, field) {
    return field.split('.').reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), obj);
  }

  // ── PUBLIC API ────────────────────────────────────────────
  return {
    read,
    query,
    write,
    remove,
    batchWrite,
    seed,
    exportCollection,
    clearAll,
  };
})();
