// ============================================================
//  STORESERVICE.JS  —  Store Identity Service (ADR-001 §6 / ADR-002)
//  storeId is immutable; storeCode is the human-readable
//  PPP-XXXX identifier. Owner of the first store in a fresh
//  install becomes the primary Owner (ADR-001 §3).
//  Implemented layout (Phase 17/21): flat top-level 'stores'
//  collection keyed by storeId, plus a flat 'store_codes'
//  collection keyed by code.
//
//  Phase 19: seeds/creates stores and generates unique codes.
//  Store selection and role resolution are wired in app.js.
// ============================================================

const StoreService = (function () {
  'use strict';

  const COLLECTION = 'stores';
  const CODES_COLLECTION = 'store_codes';
  const DEFAULT_STORE_ID = 'store_001';

  // ADR-001 §6: Crockford base32 minus I,L,O,U,0,1
  const _STORE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTVWXYZ23456789';
  const _SUFFIX_LENGTH = 4;
  const _MAX_COLLISION_GUARD = 10;

  function _randomSuffix(length) {
    let out = '';
    for (let i = 0; i < length; i++) {
      out += _STORE_CODE_ALPHABET[Math.floor(Math.random() * _STORE_CODE_ALPHABET.length)];
    }
    return out;
  }

  function _generateStoreId() {
    return 'str_' + Math.random().toString(36).substr(2, 9);
  }


  function _normalizePrefix(prefix) {
    return String(prefix || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  }

  function generateStoreCode(prefix, suffixLength) {
    const length = suffixLength || _SUFFIX_LENGTH;
    let code = _buildCode(prefix, length);
    let guard = 0;
    // Collision guard: a generated code that already exists is re-rolled
    // (fresh suffix), not returned as-is. Bounded by _MAX_COLLISION_GUARD.
    while (DBAdapter.read(CODES_COLLECTION, code) && guard < _MAX_COLLISION_GUARD) {
      code = _buildCode(prefix, length);
      guard++;
    }
    return code;
  }

  function _buildCode(prefix, suffixLength) {
    return _normalizePrefix(prefix) + '-' + _randomSuffix(suffixLength);
  }

  function _reserveCode(code) {
    if (!code) return;
    if (DBAdapter.read(CODES_COLLECTION, code)) return;
    DBAdapter.write(CODES_COLLECTION, code, {
      code,
      storeId: null,
      createdAt: new Date().toISOString()
    });
  }


  function getStore(storeId) {
    if (!storeId) return null;
    return DBAdapter.read(COLLECTION, storeId);
  }

  function getStores() {
    return DBAdapter.query(COLLECTION, {}) || [];
  }


  function createStore({ id, code, name, ownerUid, currency, currencySymbol }) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;

    id = id || _generateStoreId();
    code = code || generateStoreCode((name || '').match(/[A-Za-z]/g) ? name : 'STR');

    const store = Schema.Store({
      id,
      code,
      name: name || 'My Hardware Store',
      primaryOwnerUid: ownerUid || null,
      currency,
      currencySymbol,
      createdAt: null,
      updatedAt: null
    });

    DBAdapter.write(COLLECTION, store.id, store);
    _reserveCode(code);

    // ADR-001 §3: first user of a new store is its primary Owner.
    if (ownerUid && typeof MembershipService !== 'undefined') {
      MembershipService.ensureMembership(store.id, ownerUid, MembershipService.ROLES.OWNER);
    }

    return store;
  }

  // Seeds the single default store of the current install.
  // Used by the boot sequence so the membership/auth layers
  // always have a store to attach to.
  function ensureDefaultStore() {
    const existing = getStore(DEFAULT_STORE_ID);
    if (existing) return existing;

    const store = Schema.Store({
      id: DEFAULT_STORE_ID,
      code: generateStoreCode('STR'),
      name: 'My Hardware Store',
      createdAt: null,
      updatedAt: null
    });

    DBAdapter.write(COLLECTION, store.id, store);
    _reserveCode(store.code);
    return store;
  }

  return {
    DEFAULT_STORE_ID,
    COLLECTION,
    getStore,
    getStores,
    createStore,
    ensureDefaultStore,
    generateStoreCode
  };
})();
