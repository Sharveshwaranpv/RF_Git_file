// ============================================================
//  MEMBERSHIPSERVICE.JS  —  Store Membership Service (ADR-001 §4)
//  A user's role is per-store, never global:
//    localStorage : collection 'memberships'
//    Firestore    : flat 'memberships' collection, document keyed
//                   by the composite id `storeId + '__' + uid`
//  Exactly one primary Owner per store; last-owner protection
//  is enforced here, at the service layer.
//
//  Phase 19: memberships are authoritative for the running
//  session role (Firestore source of truth; localStorage cache).
//  Phase 21: membership uids are canonical Firebase Authentication
//  UIDs after reconcileIdentity(); membershipId(_id) is exported as
//  the single key-construction helper.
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

  function isOwner(storeId, uid) {
    return getActiveRole(storeId, uid) === ROLES.OWNER;
  }

  function isAdminOrHigher(storeId, uid) {
    const role = getActiveRole(storeId, uid);
    return role === ROLES.OWNER || role === ROLES.ADMIN;
  }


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

  return {
    ROLES,
    membershipId: _id,
    getMembership,
    getMembershipsForStore,
    getMembershipsForUser,
    getActiveRole,
    getOwnerCount,
    isOwner,
    isAdminOrHigher,
    ensureMembership,
    setRole,
    removeMembership
  };
})();
