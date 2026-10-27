// ============================================================
//  ACCOUNTRECOVERYSERVICE.JS  —  Account Recovery Foundation
//  (Phase 12)
//  Recovery state lives separately from authentication: a top-level
//  'account_recoveries' collection keyed by a high-entropy, expiring
//  token. A request is only accepted for a VERIFIED email or phone
//  (verified through the Phase 10/11 services) and is dispatched via
//  EmailService (email) or SMSService (phone) — recovery is provider-
//  independent and never touches authentication state.
//
//  Status lifecycle: pending -> completed | expired | revoked.
//  Expiry + resend cooldown are configuration-driven with safe
//  defaults. Operations are idempotent: repeating a request never
//  duplicates an active recovery, and completing the same token twice
//  always resolves to the same result.
// ============================================================

const AccountRecoveryService = (function () {
  'use strict';

  const COLLECTION = 'account_recoveries';

  const RECOVERY_STATUS = {
    PENDING:    'pending',
    COMPLETED:  'completed',
    EXPIRED:    'expired',
    REVOKED:    'revoked'
  };

  const CHANNEL_EMAIL = 'email';
  const CHANNEL_PHONE = 'phone';

  // ADR-001 §6: Crockford base32 minus I,L,O,U,0,1 (same as invites).
  const _TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTVWXYZ23456789';
  const _TOKEN_LENGTH = 20;
  const _MAX_COLLISION_GUARD = 10;

  const DEFAULT_EXPIRY_MINUTES = 30;
  const DEFAULT_COOLDOWN_SECONDS = 60;

  // Expiry + cooldown are configuration-driven (APP_CONFIG.recovery)
  // with safe defaults so the service works when keys are absent.
  function _recoveryConfig() {
    const cfg = (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.recovery) || {};
    return {
      expiryMillis: Number(cfg.expiryMinutes) > 0
        ? Number(cfg.expiryMinutes) * 60 * 1000
        : DEFAULT_EXPIRY_MINUTES * 60 * 1000,
      cooldownMillis: Number(cfg.cooldownSeconds) > 0
        ? Number(cfg.cooldownSeconds) * 1000
        : DEFAULT_COOLDOWN_SECONDS * 1000
    };
  }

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
      token = 'RECOVERY-' + _randomSuffix(_TOKEN_LENGTH);
      guard++;
    } while (DBAdapter.read(COLLECTION, token) && guard < _MAX_COLLISION_GUARD);
    return token;
  }


  function _normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function _normalizePhone(phone) {
    return String(phone || '').replace(/\D/g, '');
  }

  function _isReadOnly() {
    return typeof AuthService !== 'undefined' &&
      typeof AuthService.isReadOnly === 'function' &&
      AuthService.isReadOnly();
  }

  function _isExpired(record, now) {
    if (!record || record.status !== RECOVERY_STATUS.PENDING) return false;
    if (!record.expiresAt) return false;
    now = now || Date.now();
    const expiry = new Date(record.expiresAt).getTime();
    return !isNaN(expiry) && now >= expiry;
  }

  // Lazily transition expired PENDING records on read (invitation-
  // style), so expiry is always reflected without background jobs.
  function _readRecord(token) {
    const record = DBAdapter.read(COLLECTION, token);
    if (!record) return null;
    if (_isExpired(record)) {
      record.status = RECOVERY_STATUS.EXPIRED;
      record.updatedAt = new Date().toISOString();
      DBAdapter.write(COLLECTION, record.token, record);
    }
    return record;
  }

  // Recovery requests require a previously VERIFIED target. Verified
  // status is sourced from the Phase 10/11 services — recovery never
  // trusts an unverified email/phone.
  function _isEmailVerified(email) {
    try {
      return typeof EmailVerificationService !== 'undefined' &&
        typeof EmailVerificationService.getVerificationStatus === 'function' &&
        EmailVerificationService.getVerificationStatus(email) === 'verified';
    } catch (e) { return false; }
  }

  function _isPhoneVerified(phone) {
    try {
      return typeof PhoneVerificationService !== 'undefined' &&
        typeof PhoneVerificationService.getSmsStatus === 'function' &&
        PhoneVerificationService.getSmsStatus(phone) === 'verified';
    } catch (e) { return false; }
  }

  // Latest record for a (type, target) pair across all statuses.
  function _findRecordForTarget(type, target) {
    const matches = DBAdapter.query(COLLECTION, {
      where: [['type', '==', type], ['target', '==', target]]
    }) || [];
    if (!matches.length) return null;
    matches.sort(function (x, y) {
      return new Date(y.createdAt || 0) - new Date(x.createdAt || 0);
    });
    return _readRecord(matches[0].token);
  }

  // Channel chosen by the record type. Non-blocking by contract —
  // delivery never affects the recovery flow.

  function _sendRecovery(record) {
    try {
      if (record.type === CHANNEL_EMAIL) {
        if (typeof EmailService === 'undefined' || typeof EmailService.sendRecoveryEmail !== 'function') return;
        EmailService.sendRecoveryEmail({ to: record.target, token: record.token, expiresAt: record.expiresAt });
      } else if (record.type === CHANNEL_PHONE) {
        if (typeof SMSService === 'undefined' || typeof SMSService.sendRecoverySms !== 'function') return;
        SMSService.sendRecoverySms({ to: record.target, token: record.token, expiresAt: record.expiresAt });
      }
    } catch (e) { /* non-fatal */ }
  }

  // Fresh pending record for a (type, target) pair. Prior records for
  // the same pair are purged so there is never more than one active
  // recovery request.
  function _createRecord({ type, target, uid = null, expiresInMinutes }) {
    const config = _recoveryConfig();
    const minutes = Number(expiresInMinutes) > 0 ? Number(expiresInMinutes) : DEFAULT_EXPIRY_MINUTES;
    const token = _generateToken();
    const now = new Date();

    const record = Schema.AccountRecovery({
      token,
      type,
      target,
      uid,
      status: RECOVERY_STATUS.PENDING,
      expiresAt: new Date(now.getTime() + (minutes * 60 * 1000)).toISOString(),
      requestedBy: uid,
      lastSentAt: now,
      createdAt: now,
      updatedAt: now
    });

    DBAdapter.query(COLLECTION, { where: [['type', '==', type], ['target', '==', target]] }).forEach(function (old) {
      DBAdapter.remove(COLLECTION, old.token);
    });
    DBAdapter.write(COLLECTION, token, record);
    return record;
  }


  /**
   * Request an account recovery for a verified email or phone.
   *
   *   - target not verified  -> rejected (email_not_verified /
   *                             phone_not_verified), nothing created
   *   - active PENDING       -> blocked by cooldown (no duplicate)
   *   - PENDING past cooldown -> rotates token and resends
   *   - expired / none       -> fresh recovery created and sent
   *
   * Recovery never modifies authentication directly.
   * Returns { ok, status, record, reason, sent }.
   */
  function requestRecovery({ type, target, uid = null, expiresInMinutes } = {}) {
    if (type !== CHANNEL_EMAIL && type !== CHANNEL_PHONE) {
      return { ok: false, status: null, record: null, reason: 'invalid_type', sent: false };
    }

    if (type === CHANNEL_EMAIL) target = _normalizeEmail(target);
    else target = _normalizePhone(target);
    if (!target) return { ok: false, status: null, record: null, reason: 'missing_target', sent: false };

    if (_isReadOnly()) return { ok: false, status: null, record: null, reason: 'read_only', sent: false };

    // Recovery requires a previously verified target.
    if (type === CHANNEL_EMAIL && !_isEmailVerified(target)) {
      return { ok: false, status: null, record: null, reason: 'email_not_verified', sent: false };
    }
    if (type === CHANNEL_PHONE && !_isPhoneVerified(target)) {
      return { ok: false, status: null, record: null, reason: 'phone_not_verified', sent: false };
    }

    const existing = _findRecordForTarget(type, target);

    // Active (non-expired) PENDING request — duplicate blocked unless
    // the cooldown has elapsed (then a resend is allowed).
    if (existing && existing.status === RECOVERY_STATUS.PENDING) {
      const lastSent = existing.lastSentAt
        ? new Date(existing.lastSentAt).getTime()
        : new Date(existing.createdAt).getTime();
      if (lastSent && Date.now() - lastSent < _recoveryConfig().cooldownMillis) {
        return { ok: true, status: RECOVERY_STATUS.PENDING, record: existing, reason: 'cooldown', sent: false };
      }
      const record = _createRecord({ type, target, uid, expiresInMinutes });
      _sendRecovery(record);
      return { ok: true, status: RECOVERY_STATUS.PENDING, record, reason: 'resent', sent: true };
    }

    const record = _createRecord({ type, target, uid, expiresInMinutes });
    _sendRecovery(record);
    return { ok: true, status: RECOVERY_STATUS.PENDING, record, reason: 'created', sent: true };
  }

  // Resend the recovery for a target. Delegates to requestRecovery,
  // which enforces the cooldown / expiry rules and never duplicates
  // an active request.
  function resendRecovery({ type, target, uid = null, expiresInMinutes } = {}) {
    return requestRecovery({ type, target, uid, expiresInMinutes });
  }


  /**
   * Complete a PENDING recovery. Idempotent: an already-completed
   * token resolves to the same completed record. This only advances
   * recovery state — it never modifies authentication directly (the
   * password reset itself is out of scope for this phase).
   *
   * Returns { ok, status, record, reason }.
   */
  function completeRecovery({ token } = {}) {
    if (!token) return { ok: false, status: null, record: null, reason: 'missing_token' };
    const record = _readRecord(token);
    if (!record) return { ok: false, status: null, record: null, reason: 'not_found' };

    if (record.status === RECOVERY_STATUS.COMPLETED) {
      return { ok: true, status: RECOVERY_STATUS.COMPLETED, record, reason: 'already_completed' };
    }
    if (record.status === RECOVERY_STATUS.EXPIRED) {
      return { ok: false, status: RECOVERY_STATUS.EXPIRED, record, reason: 'expired' };
    }
    if (record.status === RECOVERY_STATUS.REVOKED) {
      return { ok: false, status: RECOVERY_STATUS.REVOKED, record, reason: 'revoked' };
    }
    if (record.status !== RECOVERY_STATUS.PENDING) {
      return { ok: false, status: record.status, record, reason: 'invalid_status' };
    }
    if (_isExpired(record)) {
      record.status = RECOVERY_STATUS.EXPIRED;
      record.updatedAt = new Date().toISOString();
      DBAdapter.write(COLLECTION, record.token, record);
      return { ok: false, status: RECOVERY_STATUS.EXPIRED, record, reason: 'expired' };
    }

    record.status = RECOVERY_STATUS.COMPLETED;
    record.completedAt = new Date().toISOString();
    record.updatedAt = record.completedAt;
    DBAdapter.write(COLLECTION, record.token, record);
    return { ok: true, status: RECOVERY_STATUS.COMPLETED, record, reason: 'completed' };
  }

  /**
   * Revoke a PENDING recovery (e.g. user cancels). Non-active records
   * are left untouched.
   * Returns { ok, status, record, reason }.
   */
  function revokeRecovery({ token } = {}) {
    if (!token) return { ok: false, status: null, record: null, reason: 'missing_token' };
    const record = _readRecord(token);
    if (!record) return { ok: false, status: null, record: null, reason: 'not_found' };

    if (record.status !== RECOVERY_STATUS.PENDING) {
      return { ok: false, status: record.status, record, reason: 'not_pending' };
    }

    record.status = RECOVERY_STATUS.REVOKED;
    record.revokedAt = new Date().toISOString();
    record.updatedAt = record.revokedAt;
    DBAdapter.write(COLLECTION, record.token, record);
    return { ok: true, status: RECOVERY_STATUS.REVOKED, record, reason: 'revoked' };
  }


  function getRecoveryRecord(token) {
    return token ? _readRecord(token) : null;
  }

  // Observable status for a recovery token: pending | completed |
  // expired | revoked.
  function getRecoveryStatus(token) {
    const record = getRecoveryRecord(token);
    return record ? record.status : null;
  }

  // Active (pending, non-expired) recovery for a (type, target) pair,
  // or null. Used by callers that must not start a duplicate.
  function getActiveRecovery(type, target) {
    const record = _findRecordForTarget(type, target);
    if (!record || record.status !== RECOVERY_STATUS.PENDING) return null;
    return record;
  }

  return {
    COLLECTION,
    RECOVERY_STATUS,
    CHANNEL_EMAIL,
    CHANNEL_PHONE,
    DEFAULT_EXPIRY_MINUTES,
    DEFAULT_COOLDOWN_SECONDS,
    requestRecovery,
    resendRecovery,
    completeRecovery,
    revokeRecovery,
    getRecoveryRecord,
    getRecoveryStatus,
    getActiveRecovery
  };
})();
