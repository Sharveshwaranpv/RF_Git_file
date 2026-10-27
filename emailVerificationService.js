// ============================================================
//  EMAILVERIFICATIONSERVICE.JS  —  Email Verification Foundation
//  (Phase 10)
//  Verification state lives separately from authentication: a
//  top-level 'email_verifications' collection keyed by a high-
//  entropy, expiring token. Status lifecycle:
//    unverified (derived, no record) -> pending -> verified | expired
//
//  Verification emails are prepared by EmailService templates and
//  dispatched through its active provider (mock by default, Resend
//  when configured) — exactly like invitations. No vendor or auth
//  coupling exists here. Expiry + resend cooldown are configuration-
//  driven with safe defaults. All operations are idempotent:
//  repeating a request never duplicates an active verification, and
//  verifying the same token always resolves to the same result.
// ============================================================

const EmailVerificationService = (function () {
  'use strict';

  const COLLECTION = 'email_verifications';

  // Observable status set. Stored records use pending / verified /
  // expired; 'unverified' is the derived default when no record exists.
  const VERIFICATION_STATUS = {
    UNVERIFIED: 'unverified',
    PENDING:    'pending',
    VERIFIED:   'verified',
    EXPIRED:    'expired'
  };

  // ADR-001 §6: Crockford base32 minus I,L,O,U,0,1 (same as invitations).
  const _TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTVWXYZ23456789';
  const _TOKEN_LENGTH = 20;
  const _MAX_COLLISION_GUARD = 10;

  const DEFAULT_EXPIRY_HOURS = 24;
  const DEFAULT_COOLDOWN_MINUTES = 5;

  // Expiry + cooldown are configuration-driven (APP_CONFIG.email)
  // with safe defaults so the service works when keys are absent.
  function _emailConfig() {
    const cfg = (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.email) || {};
    return {
      expiryHours: Number(cfg.verificationExpiryHours) > 0
        ? Number(cfg.verificationExpiryHours)
        : DEFAULT_EXPIRY_HOURS,
      cooldownMillis: Number(cfg.verificationCooldownMinutes) > 0
        ? Number(cfg.verificationCooldownMinutes) * 60 * 1000
        : DEFAULT_COOLDOWN_MINUTES * 60 * 1000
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
      token = 'VERIFY-' + _randomSuffix(_TOKEN_LENGTH);
      guard++;
    } while (DBAdapter.read(COLLECTION, token) && guard < _MAX_COLLISION_GUARD);
    return token;
  }


  function _normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function _isReadOnly() {
    return typeof AuthService !== 'undefined' &&
      typeof AuthService.isReadOnly === 'function' &&
      AuthService.isReadOnly();
  }

  function _isExpired(record, now) {
    if (!record || record.status !== VERIFICATION_STATUS.PENDING) return false;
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
      record.status = VERIFICATION_STATUS.EXPIRED;
      record.updatedAt = new Date().toISOString();
      DBAdapter.write(COLLECTION, record.token, record);
    }
    return record;
  }

  // Latest record for an email across all statuses (newest first).
  function _findRecordForEmail(email) {
    email = _normalizeEmail(email);
    if (!email) return null;
    const matches = DBAdapter.query(COLLECTION, { where: [['email', '==', email]] }) || [];
    if (!matches.length) return null;
    matches.sort(function (x, y) {
      return new Date(y.createdAt || 0) - new Date(x.createdAt || 0);
    });
    return _readRecord(matches[0].token);
  }

  // Non-blocking by contract — delivery never affects the flow.

  function _emailContext(record) {
    return { to: record.email, token: record.token, expiresAt: record.expiresAt };
  }

  function _sendEmail(record) {
    try {
      if (typeof EmailService === 'undefined' || typeof EmailService.sendVerificationEmail !== 'function') return;
      EmailService.sendVerificationEmail(_emailContext(record));
    } catch (e) { /* non-fatal */ }
  }

  // Fresh pending record for an email. Any prior record for the same
  // email is purged so there is never more than one active request.
  function _createRecord({ email, uid = null, expiresInHours }) {
    const config = _emailConfig();
    const hours = Number(expiresInHours) > 0 ? Number(expiresInHours) : config.expiryHours;
    const token = _generateToken();
    const now = new Date();

    const record = Schema.EmailVerification({
      token,
      email,
      uid,
      status: VERIFICATION_STATUS.PENDING,
      expiresAt: new Date(now.getTime() + (hours * 3600 * 1000)).toISOString(),
      requestedBy: uid,
      lastSentAt: now,
      createdAt: now,
      updatedAt: now
    });

    DBAdapter.query(COLLECTION, { where: [['email', '==', email]] }).forEach(function (old) {
      DBAdapter.remove(COLLECTION, old.token);
    });
    DBAdapter.write(COLLECTION, token, record);
    return record;
  }


  /**
   * Request a verification email for an email address.
   *
   *   - verified already  -> idempotent no-op (never re-sent)
   *   - active PENDING    -> blocked by cooldown (no duplicate email)
   *   - PENDING past cooldown -> rotates token and resends
   *   - expired / none    -> fresh verification created and sent
   *
   * Returns { ok, status, record, reason, sent }.
   */
  function requestVerification({ email, uid = null, expiresInHours } = {}) {
    email = _normalizeEmail(email);
    if (!email) return { ok: false, status: VERIFICATION_STATUS.UNVERIFIED, record: null, reason: 'missing_email', sent: false };
    if (_isReadOnly()) return { ok: false, status: VERIFICATION_STATUS.UNVERIFIED, record: null, reason: 'read_only', sent: false };

    const existing = _findRecordForEmail(email);

    if (existing && existing.status === VERIFICATION_STATUS.VERIFIED) {
      return { ok: true, status: VERIFICATION_STATUS.VERIFIED, record: existing, reason: 'already_verified', sent: false };
    }

    // Active (non-expired) PENDING request — duplicate blocked unless
    // the cooldown has elapsed (then a resend is allowed).
    if (existing && existing.status === VERIFICATION_STATUS.PENDING) {
      const lastSent = existing.lastSentAt
        ? new Date(existing.lastSentAt).getTime()
        : new Date(existing.createdAt).getTime();
      if (lastSent && Date.now() - lastSent < _emailConfig().cooldownMillis) {
        return { ok: true, status: VERIFICATION_STATUS.PENDING, record: existing, reason: 'cooldown', sent: false };
      }
      const record = _createRecord({ email, uid, expiresInHours });
      _sendEmail(record);
      return { ok: true, status: VERIFICATION_STATUS.PENDING, record, reason: 'resent', sent: true };
    }

    const record = _createRecord({ email, uid, expiresInHours });
    _sendEmail(record);
    return { ok: true, status: VERIFICATION_STATUS.PENDING, record, reason: 'created', sent: true };
  }

  // Resend the verification for an email. Delegates to requestVerification,
  // which enforces the cooldown / expiry rules and never duplicates an
  // active request.
  function resendVerification({ email, uid = null, expiresInHours } = {}) {
    return requestVerification({ email, uid, expiresInHours });
  }


  /**
   * Confirm a verification token. Idempotent: an already-verified token
   * resolves to the same verified record; expired/unknown/mismatched
   * tokens are rejected without side effects.
   *
   * Returns { ok, status, record, reason }.
   */
  function verifyEmail({ token, email = null } = {}) {
    if (!token) return { ok: false, status: null, record: null, reason: 'missing_token' };
    const record = _readRecord(token);
    if (!record) return { ok: false, status: null, record: null, reason: 'not_found' };

    if (record.status === VERIFICATION_STATUS.VERIFIED) {
      return { ok: true, status: VERIFICATION_STATUS.VERIFIED, record, reason: 'already_verified' };
    }
    if (record.status === VERIFICATION_STATUS.EXPIRED) {
      return { ok: false, status: VERIFICATION_STATUS.EXPIRED, record, reason: 'expired' };
    }
    if (record.status !== VERIFICATION_STATUS.PENDING) {
      return { ok: false, status: record.status, record, reason: 'invalid_status' };
    }
    if (_isExpired(record)) {
      record.status = VERIFICATION_STATUS.EXPIRED;
      record.updatedAt = new Date().toISOString();
      DBAdapter.write(COLLECTION, record.token, record);
      return { ok: false, status: VERIFICATION_STATUS.EXPIRED, record, reason: 'expired' };
    }

    // Bound-email match when provided.
    if (email && _normalizeEmail(email) !== record.email) {
      return { ok: false, status: VERIFICATION_STATUS.PENDING, record, reason: 'email_mismatch' };
    }

    record.status = VERIFICATION_STATUS.VERIFIED;
    record.verifiedAt = new Date().toISOString();
    record.updatedAt = record.verifiedAt;
    DBAdapter.write(COLLECTION, record.token, record);
    return { ok: true, status: VERIFICATION_STATUS.VERIFIED, record, reason: 'verified' };
  }


  function getVerificationRecord(token) {
    return token ? _readRecord(token) : null;
  }

  function getRecordForEmail(email) {
    return _findRecordForEmail(email);
  }

  // Observable verification status for an email: unverified | pending
  // | verified | expired.
  function getVerificationStatus(email) {
    email = _normalizeEmail(email);
    if (!email) return VERIFICATION_STATUS.UNVERIFIED;
    const record = _findRecordForEmail(email);
    if (!record) return VERIFICATION_STATUS.UNVERIFIED;
    return record.status;
  }

  return {
    COLLECTION,
    VERIFICATION_STATUS,
    DEFAULT_EXPIRY_HOURS,
    DEFAULT_COOLDOWN_MINUTES,
    requestVerification,
    resendVerification,
    verifyEmail,
    getVerificationStatus,
    getVerificationRecord,
    getRecordForEmail
  };
})();
