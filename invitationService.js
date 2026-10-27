// ============================================================
//  INVITATIONSERVICE.JS  —  Store Invitation Service (ADR-001 §4)
//  Staff/Admin join a store by invitation, not by global profile
//  edits. Each invitation is a high-entropy, expiring token bound
//  to a target email and an ADMIN/STAFF role (OWNER is never
//  assigned through invitations — ADR-001 §5).
//
//    localStorage : collection 'invitations'  (token is the id)
//    Firestore    : flat 'invitations' collection, document keyed
//                   by the token (Phase 17/21 layout)
//
//  Phase 18: only an Owner/Admin of the target store may create
//  or revoke; acceptance requires the invited email and is blocked
//  for read-only (DEMO) sessions.
//
//  Phase 8: email delivery is delegated to EmailService. Invitation
//  creation prepares the invitation email through EmailService's
//  templates (subject / text / html) and hands it to the active
//  provider (mock by default). No email content logic lives here.
// ============================================================

const InvitationService = (function () {
  'use strict';

  const COLLECTION = 'invitations';

  // ADR-001 §6: Crockford base32 minus I,L,O,U,0,1 (same as store codes)
  const _TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTVWXYZ23456789';
  const _TOKEN_LENGTH = 20;
  const _MAX_COLLISION_GUARD = 10;
  const DEFAULT_EXPIRY_DAYS = 7;

  // Invited roles are ADMIN or STAFF only. OWNER is never invited.
  const INVITABLE_ROLES = ['admin', 'staff'];

  // High-entropy secret: 20 chars × 32-symbol alphabet ≈ 100 bits.
  // Prefers Web Crypto (getRandomValues) when available; falls back
  // to Math.random for non-browser environments.

  function _randomIndex(max) {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues && typeof Uint32Array !== 'undefined') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  }

  function _randomSuffix(length) {
    let out = '';
    for (let i = 0; i < length; i++) {
      out += _TOKEN_ALPHABET[_randomIndex(_TOKEN_ALPHABET.length)];
    }
    return out;
  }

  function _generateToken() {
    let token;
    let guard = 0;
    do {
      token = 'INV-' + _randomSuffix(_TOKEN_LENGTH);
      guard++;
    } while (DBAdapter.read(COLLECTION, token) && guard < _MAX_COLLISION_GUARD);
    return token;
  }


  function _normalizeRole(role) {
    role = String(role || 'staff').toLowerCase();
    return INVITABLE_ROLES.indexOf(role) !== -1 ? role : null;
  }

  function _actor() {
    try {
      if (typeof AuthService !== 'undefined' && typeof AuthService.getCurrentUser === 'function') {
        return AuthService.getCurrentUser();
      }
    } catch (e) { /* non-fatal */ }
    return null;
  }

  function _isReadOnly() {
    return typeof AuthService !== 'undefined' &&
      typeof AuthService.isReadOnly === 'function' &&
      AuthService.isReadOnly();
  }

  // Owner/Admin of the TARGET store may create/revoke invitations for it.
  // Membership is authoritative and strictly store-scoped (ADR-001 §4): a
  // role in one store never authorizes managing invitations in another.
  // This closes a cross-store escalation where a global ADMIN of their own
  // store could invite into a store they do not belong to.
  function _canManageInvites(storeId, uid) {
    if (!storeId || !uid) return false;
    if (_isReadOnly()) return false;
    try {
      if (typeof MembershipService !== 'undefined' &&
        typeof MembershipService.isAdminOrHigher === 'function' &&
        MembershipService.isAdminOrHigher(storeId, uid)) {
        return true;
      }
    } catch (e) { /* non-fatal */ }
    return false;
  }

  function _isExpired(invitation, now) {
    if (!invitation || invitation.status !== Schema.INVITATION_STATUS.PENDING) return false;
    if (!invitation.expiresAt) return false;
    now = now || Date.now();
    const expiry = new Date(invitation.expiresAt).getTime();
    return !isNaN(expiry) && now >= expiry;
  }

  // Resolve human-readable context for the invitation email: store
  // name from the store document, inviter name from the acting user.
  function _emailContext(invitation) {
    let storeName = invitation.storeId;
    try {
      if (typeof StoreService !== 'undefined' && typeof StoreService.getStore === 'function') {
        const store = StoreService.getStore(invitation.storeId);
        if (store && store.name) storeName = store.name;
      }
    } catch (e) { /* non-fatal */ }

    let inviterName = '';
    try {
      const actor = _actor();
      if (actor && actor.displayName) inviterName = actor.displayName;
      else if (actor && actor.email) inviterName = actor.email;
      else if (actor && actor.uid) inviterName = actor.uid;
    } catch (e) { /* non-fatal */ }

    return {
      to: invitation.email,
      token: invitation.token,
      storeName: storeName,
      inviterName: inviterName,
      role: invitation.role,
      expiresAt: invitation.expiresAt
    };
  }

  // Dispatch the invitation email through EmailService. Never throws;
  // delivery is fire-and-forget so the invitation flow is unaffected.
  function _sendInvitationEmail(invitation) {
    try {
      if (typeof EmailService === 'undefined' || typeof EmailService.sendInvitationEmail !== 'function') return;
      EmailService.sendInvitationEmail(_emailContext(invitation));
    } catch (e) { /* non-fatal */ }
  }


  // Returns the invitation, lazily marking expired PENDING invites.
  function getInvitation(token) {
    if (!token) return null;
    const invitation = DBAdapter.read(COLLECTION, token);
    if (!invitation) return null;
    if (_isExpired(invitation)) {
      invitation.status = Schema.INVITATION_STATUS.EXPIRED;
      invitation.updatedAt = new Date().toISOString();
      DBAdapter.write(COLLECTION, invitation.token, invitation);
    }
    return invitation;
  }

  function getInvitationsForStore(storeId) {
    if (!storeId) return [];
    return (DBAdapter.query(COLLECTION, { where: [['storeId', '==', storeId]] }) || [])
      .map(function (inv) {
        if (_isExpired(inv)) {
          inv.status = Schema.INVITATION_STATUS.EXPIRED;
          inv.updatedAt = new Date().toISOString();
          DBAdapter.write(COLLECTION, inv.token, inv);
        }
        return inv;
      });
  }

  function getInvitationsForEmail(email) {
    if (!email) return [];
    return DBAdapter.query(COLLECTION, { where: [['email', '==', String(email).toLowerCase()]] }) || [];
  }

  function getPendingInvitationsForStore(storeId) {
    return getInvitationsForStore(storeId)
      .filter(function (inv) { return inv.status === Schema.INVITATION_STATUS.PENDING; });
  }


  /**
   * Create an invitation for the given email with role ADMIN or STAFF.
   * Only an Owner/Admin of the store may invite; read-only (DEMO)
   * sessions are always rejected.
   *
   * Returns the invitation document, or null when unauthorized/invalid.
   */
  function createInvitation({ storeId, email, role = 'staff', expiresInDays = DEFAULT_EXPIRY_DAYS, createdBy = null }) {
    if (_isReadOnly()) return null;
    if (!storeId || !email) return null;

    const actor = createdBy ? { uid: createdBy } : _actor();
    if (!_canManageInvites(storeId, actor && actor.uid)) return null;

    const normalizedRole = _normalizeRole(role);
    if (!normalizedRole) return null;

    const token = _generateToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (expiresInDays * 24 * 60 * 60 * 1000)).toISOString();

    const invitation = Schema.Invitation({
      token,
      storeId,
      email: String(email).toLowerCase(),
      role: normalizedRole,
      status: Schema.INVITATION_STATUS.PENDING,
      expiresAt,
      createdBy: actor ? actor.uid : null,
      createdAt: now,
      updatedAt: now
    });

    DBAdapter.write(COLLECTION, token, invitation);
    _sendInvitationEmail(invitation);
    return invitation;
  }


  /**
   * Revoke a PENDING invitation. Only an Owner/Admin of the store may
   * revoke; read-only (DEMO) sessions are always rejected.
   * Returns true on success.
   */
  function revokeInvitation(token, revokedBy = null) {
    if (_isReadOnly()) return false;
    const invitation = getInvitation(token);
    if (!invitation) return false;
    if (invitation.status !== Schema.INVITATION_STATUS.PENDING) return false;

    const actor = revokedBy ? { uid: revokedBy } : _actor();
    if (!_canManageInvites(invitation.storeId, actor && actor.uid)) return false;

    invitation.status = Schema.INVITATION_STATUS.REVOKED;
    invitation.revokedBy = actor ? actor.uid : null;
    invitation.revokedAt = new Date().toISOString();
    invitation.updatedAt = invitation.revokedAt;
    DBAdapter.write(COLLECTION, token, invitation);
    return true;
  }


  /**
   * Accept a PENDING invitation as the invited user.
   * Acceptance requires the accepting user's email to exactly match
   * the bound invitation email, the invited role to be ADMIN or STAFF
   * (OWNER is never granted through invitations), and the accepting
   * user to not already belong to the store. On success, creates the
   * store membership and marks the invitation ACCEPTED. Read-only
   * (DEMO) sessions are always rejected.
   *
   * Returns the created membership, or null when unauthorized/invalid.
   */
  function acceptInvitation(token, { uid, email = null } = {}) {
    if (_isReadOnly()) return null;
    if (!token || !uid) return null;

    const invitation = getInvitation(token);
    if (!invitation) return null;
    if (invitation.status !== Schema.INVITATION_STATUS.PENDING) return null;

    // The invited role is re-validated on acceptance: only ADMIN or
    // STAFF may ever result from an invitation — OWNER is never granted.
    const role = _normalizeRole(invitation.role);
    if (!role) return null;

    // Acceptance requires the accepting user's email to exactly match
    // the bound invitation email. No email means no acceptance.
    if (!invitation.email || !email || String(email).toLowerCase() !== invitation.email) return null;

    // A user who already belongs to the store never accepts an
    // invitation — the invitation stays PENDING and unchanged.
    if (MembershipService.getMembership(invitation.storeId, uid)) return null;

    const membership = MembershipService.ensureMembership(
      invitation.storeId, uid, role
    );
    if (!membership) return null;

    invitation.status = Schema.INVITATION_STATUS.ACCEPTED;
    invitation.acceptedBy = uid;
    invitation.acceptedAt = new Date().toISOString();
    invitation.updatedAt = invitation.acceptedAt;
    DBAdapter.write(COLLECTION, token, invitation);

    return membership;
  }

  return {
    COLLECTION,
    DEFAULT_EXPIRY_DAYS,
    INVITABLE_ROLES,
    createInvitation,
    getInvitation,
    getInvitationsForStore,
    getInvitationsForEmail,
    getPendingInvitationsForStore,
    revokeInvitation,
    acceptInvitation
  };
})();
