// ============================================================
//  MEMBERSHIPSERVICE.JS  —  Store Membership Service (ADR-001 §4)
//  A user's role is per-store, never global:
//    localStorage : collection 'memberships'
//    Firestore    : stores/{storeId}/memberships/{uid}
//  Exactly one primary Owner per store; last-owner protection
//  is enforced here, at the service layer.
//
//  Phase 1: inert data layer. AuthService still owns role
//  resolution for the running session until Phase 2 wires it here.
// ============================================================

const MembershipService = (function () {
  'use strict';

  const COLLECTION = 'memberships';

  // ADR-001 §2: OWNER > ADMIN > STAFF (superset roles).
  // DEMO is NOT a membership role — it is a read-only session mode.
  const ROLES = {
    OWNER: 'owner',
    ADMIN: 'admin',
    STAFF: 'staff'
  };

  function _id(storeId, uid) {
    return storeId + '__' + uid;
  }

  function _normalizeRole(role) {
    role = role || ROLES.STAFF;
    return ROLES[String(role).toUpperCase()] || role;
  }

  // ── READ ────────────────────────────────────────────────

  function getMembership(storeId, uid) {
    if (!storeId || !uid) return null;
    return DBAdapter.read(COLLECTION, _id(storeId, uid));
  }

  function getMembershipsForStore(storeId) {
    if (!storeId) return [];
    return DBAdapter.query(COLLECTION, { where: [['storeId', '==', storeId]] }) || [];
  }

  function getMembershipsForUser(uid) {
    if (!uid) return [];
    return DBAdapter.query(COLLECTION, { where: [['uid', '==', uid]] }) || [];
  }

  function getActiveRole(storeId, uid) {
    const m = getMembership(storeId, uid);
    return (m && m.isActive !== false) ? m.role : null;
  }

  function getOwnerCount(storeId) {
    return getMembershipsForStore(storeId)
      .filter(m => m.role === ROLES.OWNER && m.isActive !== false).length;
  }

  function getPrimaryOwnerUid(storeId) {
    const store = DBAdapter.read('stores', storeId);
    return (store && store.primaryOwnerUid) || null;
  }

  function isOwner(storeId, uid) {
    return getActiveRole(storeId, uid) === ROLES.OWNER;
  }

  function isAdminOrHigher(storeId, uid) {
    const role = getActiveRole(storeId, uid);
    return role === ROLES.OWNER || role === ROLES.ADMIN;
  }

  // ── WRITE ───────────────────────────────────────────────

  function ensureMembership(storeId, uid, role) {
    if (!storeId || !uid) return null;
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;

    const existing = getMembership(storeId, uid);
    if (existing) return existing;

    const membership = Schema.StoreMembership({
      id: _id(storeId, uid),
      storeId,
      uid,
      role: _normalizeRole(role),
      createdAt: null,
      updatedAt: null
    });
    DBAdapter.write(COLLECTION, membership.id, membership);
    return membership;
  }

  // ADR-001 §5 last-owner protection: the final Owner of a store
  // can never be demoted or removed. Returns true on success.
  function setRole(storeId, uid, role) {
    if (!storeId || !uid) return false;
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return false;

    const membership = getMembership(storeId, uid);
    if (!membership) return false;

    role = _normalizeRole(role);
    if (membership.role === ROLES.OWNER && role !== ROLES.OWNER && getOwnerCount(storeId) <= 1) {
      return false;
    }

    const updated = { ...membership, role, updatedAt: new Date().toISOString() };
    DBAdapter.write(COLLECTION, membership.id, updated);
    return true;
  }

  function removeMembership(storeId, uid) {
    if (!storeId || !uid) return false;
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return false;

    const membership = getMembership(storeId, uid);
    if (!membership) return false;
    if (membership.role === ROLES.OWNER && getOwnerCount(storeId) <= 1) {
      return false;
    }

    return DBAdapter.remove(COLLECTION, membership.id);
  }

  // ── PUBLIC API ──────────────────────────────────────────
  return {
    ROLES,
    getMembership,
    getMembershipsForStore,
    getMembershipsForUser,
    getActiveRole,
    getOwnerCount,
    getPrimaryOwnerUid,
    isOwner,
    isAdminOrHigher,
    ensureMembership,
    setRole,
    removeMembership
  };
})();
