// ============================================================
//  PHONEVERIFICATIONSERVICE.JS  —  Phone Verification Foundation
//  (Phase 11)
//  Verification state lives separately from authentication: a
//  top-level 'phone_verifications' collection keyed by the phone
//  number (one active record per phone). Status lifecycle:
//    unverified (derived, no record) -> pending -> verified | expired
//
//  OTP codes are dispatched through SMSService's active provider
//  (mock by default — logs the OTP instead of sending). No vendor
//  or auth coupling exists here. Expiry, resend cooldown and the
//  maximum verification attempts are configuration-driven with safe
//  defaults. Operations are idempotent: repeating a request never
//  duplicates an active OTP, and verifying the same OTP twice always
//  resolves to the same result.
// ============================================================

const PhoneVerificationService = (function () {
  'use strict';

  const COLLECTION = 'phone_verifications';

  // Observable status set. Stored records use pending / verified /
  // expired; 'unverified' is the derived default when no record exists.
  const PHONE_VERIFICATION_STATUS = {
    UNVERIFIED: 'unverified',
    PENDING:    'pending',
    VERIFIED:   'verified',
    EXPIRED:    'expired'
  };

  const DEFAULT_OTP_LENGTH = 6;
  const DEFAULT_EXPIRY_MINUTES = 10;
  const DEFAULT_COOLDOWN_SECONDS = 30;
  const DEFAULT_MAX_ATTEMPTS = 5;
  const _MIN_PHONE_DIGITS = 7;

  // Expiry + cooldown + max attempts are configuration-driven
  // (APP_CONFIG.sms) with safe defaults when keys are absent.
  function _smsConfig() {
    const cfg = (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.sms) || {};
    return {
      expiryMillis: Number(cfg.expiryMinutes) > 0
        ? Number(cfg.expiryMinutes) * 60 * 1000
        : DEFAULT_EXPIRY_MINUTES * 60 * 1000,
      cooldownMillis: Number(cfg.cooldownSeconds) > 0
        ? Number(cfg.cooldownSeconds) * 1000
        : DEFAULT_COOLDOWN_SECONDS * 1000,
      maxAttempts: Number(cfg.maxAttempts) > 0
        ? Number(cfg.maxAttempts)
        : DEFAULT_MAX_ATTEMPTS
    };
  }

  // Numeric code of DEFAULT_OTP_LENGTH digits (≈ 20 bits of
  // entropy). Prefers Web Crypto (getRandomValues) per digit when
  // available; falls back to Math.random in non-browser contexts.

  function _randomIndex(max) {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues && typeof Uint32Array !== 'undefined') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  }

  function _generateOtp(length) {
    const len = Number(length) > 0 ? Number(length) : DEFAULT_OTP_LENGTH;
    let out = '';
    for (let i = 0; i < len; i++) {
      out += _randomIndex(10);
    }
    return out;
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
    if (!record || record.status !== PHONE_VERIFICATION_STATUS.PENDING) return false;
    if (!record.expiresAt) return false;
    now = now || Date.now();
    const expiry = new Date(record.expiresAt).getTime();
    return !isNaN(expiry) && now >= expiry;
  }

  // Lazily transition expired PENDING records on read (invitation-
  // style), so expiry is always reflected without background jobs.
  function _readRecord(phone) {
    const record = DBAdapter.read(COLLECTION, phone);
    if (!record) return null;
    if (_isExpired(record)) {
      record.status = PHONE_VERIFICATION_STATUS.EXPIRED;
      record.updatedAt = new Date().toISOString();
      DBAdapter.write(COLLECTION, record.phone, record);
    }
    return record;
  }

  // Non-blocking by contract — delivery never affects the flow.

  function _smsContext(record) {
    return { to: record.phone, otp: record.otp, expiresAt: record.expiresAt };
  }

  function _sendSms(record) {
    try {
      if (typeof SMSService === 'undefined' || typeof SMSService.sendVerificationSms !== 'function') return;
      SMSService.sendVerificationSms(_smsContext(record));
    } catch (e) { /* non-fatal */ }
  }

  // Fresh pending record for a phone (id = phone, so writing
  // replaces any prior record — exactly one active request).
  function _createRecord({ phone, uid = null, expiresInMinutes, maxAttempts }) {
    const config = _smsConfig();
    const minutes = Number(expiresInMinutes) > 0 ? Number(expiresInMinutes) : DEFAULT_EXPIRY_MINUTES;
    const attempts = Number(maxAttempts) > 0 ? Number(maxAttempts) : config.maxAttempts;
    const now = new Date();

    const record = Schema.PhoneVerification({
      phone,
      uid,
      otp: _generateOtp(DEFAULT_OTP_LENGTH),
      status: PHONE_VERIFICATION_STATUS.PENDING,
      expiresAt: new Date(now.getTime() + (minutes * 60 * 1000)).toISOString(),
      requestedBy: uid,
      lastSentAt: now,
      attemptsUsed: 0,
      maxAttempts: attempts,
      createdAt: now,
      updatedAt: now
    });

    DBAdapter.write(COLLECTION, phone, record);
    return record;
  }


  /**
   * Request an OTP for a phone number.
   *
   *   - verified already      -> idempotent no-op (never re-sent)
   *   - active PENDING        -> blocked by cooldown (no duplicate SMS)
   *   - PENDING past cooldown -> rotates OTP and resends
   *   - expired / none        -> fresh verification created and sent
   *
   * Returns { ok, status, record, reason, sent }.
   */
  function requestSms({ phone, uid = null, expiresInMinutes, maxAttempts } = {}) {
    phone = _normalizePhone(phone);
    if (!phone || phone.length < _MIN_PHONE_DIGITS) {
      return { ok: false, status: PHONE_VERIFICATION_STATUS.UNVERIFIED, record: null, reason: 'missing_phone', sent: false };
    }
    if (_isReadOnly()) return { ok: false, status: PHONE_VERIFICATION_STATUS.UNVERIFIED, record: null, reason: 'read_only', sent: false };

    const existing = _readRecord(phone);

    if (existing && existing.status === PHONE_VERIFICATION_STATUS.VERIFIED) {
      return { ok: true, status: PHONE_VERIFICATION_STATUS.VERIFIED, record: existing, reason: 'already_verified', sent: false };
    }

    // Active (non-expired) PENDING request — duplicate blocked unless
    // the cooldown has elapsed (then a resend is allowed).
    if (existing && existing.status === PHONE_VERIFICATION_STATUS.PENDING) {
      const lastSent = existing.lastSentAt
        ? new Date(existing.lastSentAt).getTime()
        : new Date(existing.createdAt).getTime();
      if (lastSent && Date.now() - lastSent < _smsConfig().cooldownMillis) {
        return { ok: true, status: PHONE_VERIFICATION_STATUS.PENDING, record: existing, reason: 'cooldown', sent: false };
      }
      const record = _createRecord({ phone, uid, expiresInMinutes, maxAttempts });
      _sendSms(record);
      return { ok: true, status: PHONE_VERIFICATION_STATUS.PENDING, record, reason: 'resent', sent: true };
    }

    const record = _createRecord({ phone, uid, expiresInMinutes, maxAttempts });
    _sendSms(record);
    return { ok: true, status: PHONE_VERIFICATION_STATUS.PENDING, record, reason: 'created', sent: true };
  }

  // Resend the OTP for a phone. Delegates to requestSms, which
  // enforces the cooldown / expiry rules and never duplicates an
  // active request.
  function resendSms({ phone, uid = null, expiresInMinutes, maxAttempts } = {}) {
    return requestSms({ phone, uid, expiresInMinutes, maxAttempts });
  }


  /**
   * Confirm an OTP for a phone number. Idempotent: a verified record
   * resolves to the same verified result; expired/unknown records are
   * rejected without side effects; a wrong OTP consumes one attempt
   * until the configurable maximum is reached.
   *
   * Returns { ok, status, record, reason, attemptsLeft }.
   */
  function verifySms({ phone, otp, uid = null } = {}) {
    phone = _normalizePhone(phone);
    if (!phone) return { ok: false, status: null, record: null, reason: 'missing_phone', attemptsLeft: null };
    if (otp === undefined || otp === null || String(otp).trim() === '') {
      return { ok: false, status: null, record: null, reason: 'missing_otp', attemptsLeft: null };
    }

    const record = _readRecord(phone);
    if (!record) return { ok: false, status: null, record: null, reason: 'not_found', attemptsLeft: null };

    if (record.status === PHONE_VERIFICATION_STATUS.VERIFIED) {
      return { ok: true, status: PHONE_VERIFICATION_STATUS.VERIFIED, record, reason: 'already_verified', attemptsLeft: null };
    }
    if (record.status === PHONE_VERIFICATION_STATUS.EXPIRED) {
      return { ok: false, status: PHONE_VERIFICATION_STATUS.EXPIRED, record, reason: 'expired', attemptsLeft: 0 };
    }
    if (record.status !== PHONE_VERIFICATION_STATUS.PENDING) {
      return { ok: false, status: record.status, record, reason: 'invalid_status', attemptsLeft: 0 };
    }
    if (_isExpired(record)) {
      record.status = PHONE_VERIFICATION_STATUS.EXPIRED;
      record.updatedAt = new Date().toISOString();
      DBAdapter.write(COLLECTION, record.phone, record);
      return { ok: false, status: PHONE_VERIFICATION_STATUS.EXPIRED, record, reason: 'expired', attemptsLeft: 0 };
    }

    // Maximum-attempt protection.
    const maxAttempts = Number(record.maxAttempts) > 0 ? Number(record.maxAttempts) : _smsConfig().maxAttempts;
    if (Number(record.attemptsUsed) >= maxAttempts) {
      return { ok: false, status: PHONE_VERIFICATION_STATUS.PENDING, record, reason: 'max_attempts', attemptsLeft: 0 };
    }

    if (String(record.otp) !== String(otp).trim()) {
      record.attemptsUsed = Number(record.attemptsUsed) + 1;
      record.updatedAt = new Date().toISOString();
      DBAdapter.write(COLLECTION, record.phone, record);
      return {
        ok: false,
        status: PHONE_VERIFICATION_STATUS.PENDING,
        record,
        reason: 'incorrect_otp',
        attemptsLeft: Math.max(0, maxAttempts - record.attemptsUsed)
      };
    }

    record.status = PHONE_VERIFICATION_STATUS.VERIFIED;
    record.verifiedAt = new Date().toISOString();
    record.updatedAt = record.verifiedAt;
    DBAdapter.write(COLLECTION, record.phone, record);
    return { ok: true, status: PHONE_VERIFICATION_STATUS.VERIFIED, record, reason: 'verified', attemptsLeft: null };
  }


  function getSmsRecord(phone) {
    phone = _normalizePhone(phone);
    return phone ? _readRecord(phone) : null;
  }

  // Observable verification status for a phone: unverified | pending
  // | verified | expired.
  function getSmsStatus(phone) {
    phone = _normalizePhone(phone);
    if (!phone) return PHONE_VERIFICATION_STATUS.UNVERIFIED;
    const record = _readRecord(phone);
    if (!record) return PHONE_VERIFICATION_STATUS.UNVERIFIED;
    return record.status;
  }

  return {
    COLLECTION,
    PHONE_VERIFICATION_STATUS,
    DEFAULT_OTP_LENGTH,
    DEFAULT_EXPIRY_MINUTES,
    DEFAULT_COOLDOWN_SECONDS,
    DEFAULT_MAX_ATTEMPTS,
    requestSms,
    resendSms,
    verifySms,
    getSmsStatus,
    getSmsRecord
  };
})();
