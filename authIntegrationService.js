// ============================================================
//  AUTHINTEGRATIONSERVICE.JS  —  Authentication Workflow
//  Coordinator (Phase 13)
//  Ties the Phase 10/11/12 foundations (email verification, phone
//  verification, account recovery) into the authentication flow
//  without duplicating their logic:
//
//    • onUserRegistered          — registration auto-requests email
//                                  verification and, foundation-only,
//                                  phone verification when provided.
//    • verification accessors    — read verification state; the
//                                  verified-identity gate used before
//                                  protected operations.
//    • account recovery          — request / resend / complete /
//                                  revoke, delegated to the recovery
//                                  service.
//
//  All verification and recovery logic lives in the Phase 10/11/12
//  services; this module only orchestrates. Providers are never
//  referenced directly (EmailService / SMSService dispatch through
//  their active provider). AuthService drives the flow, so
//  authentication and business logic stay separated (ADR-002).
// ============================================================

const AuthIntegrationService = (function () {
  'use strict';

  function _has(obj, fn) {
    return !!(obj && typeof obj[fn] === 'function');
  }

  function _normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function _normalizePhone(phone) {
    return String(phone || '').replace(/\D/g, '');
  }


  /**
   * Trigger the verification workflow after account creation.
   *
   * Email verification is always requested for the registration email.
   * Phone verification is foundation-only: requested when a phone is
   * provided, never required, never blocking. Both are dispatched
   * through the provider-independent EmailService / SMSService.
   *
   * Returns {
   *   email, phone,                     // normalized, or null
   *   emailStatus, phoneStatus,         // unverified|pending|verified|expired
   *   emailRecord, phoneRecord,         // stored record, or null
   *   emailSent, phoneSent,             // whether a message was dispatched
   *   reasons                           // per-channel outcome reasons
   * }.
   */
  function onUserRegistered({ uid = null, email = null, phone = null } = {}) {
    const result = {
      email: null, phone: null,
      emailStatus: null, phoneStatus: null,
      emailRecord: null, phoneRecord: null,
      emailSent: false, phoneSent: false,
      reasons: []
    };

    email = _normalizeEmail(email);
    if (email && _has(EmailVerificationService, 'requestVerification')) {
      const r = EmailVerificationService.requestVerification({ email, uid });
      result.email = email;
      result.emailStatus = (r && r.status) || null;
      result.emailRecord = (r && r.record) || null;
      result.emailSent = !!(r && r.sent);
      if (r && r.reason) result.reasons.push('email:' + r.reason);
    }

    phone = _normalizePhone(phone);
    if (phone && _has(PhoneVerificationService, 'requestSms')) {
      const r = PhoneVerificationService.requestSms({ phone, uid });
      result.phone = phone;
      result.phoneStatus = (r && r.status) || null;
      result.phoneRecord = (r && r.record) || null;
      result.phoneSent = !!(r && r.sent);
      if (r && r.reason) result.reasons.push('phone:' + r.reason);
    }

    return result;
  }


  function getEmailVerificationStatus(email) {
    if (!_has(EmailVerificationService, 'getVerificationStatus')) return null;
    try { return EmailVerificationService.getVerificationStatus(email); }
    catch (e) { return null; }
  }

  function getPhoneVerificationStatus(phone) {
    if (!_has(PhoneVerificationService, 'getSmsStatus')) return null;
    try { return PhoneVerificationService.getSmsStatus(phone); }
    catch (e) { return null; }
  }

  /**
   * Verified-identity gate used before protected operations.
   *
   * Allowed when:
   *   • the email is verified, or
   *   • the phone is verified, or
   *   • the email has NO verification record at all — a legacy
   *     account that predates the verification feature (Phase 10)
   *     is grandfathered so existing users are never locked out.
   *
   * A PENDING or EXPIRED record means verification was requested but
   * not completed, so the identity is not yet proven.
   *
   * Returns { ok, reason, emailStatus, phoneStatus }.
   */
  function requireVerifiedIdentity({ email = null, phone = null } = {}) {
    const emailStatus = getEmailVerificationStatus(email);
    const phoneStatus = getPhoneVerificationStatus(phone);

    if (phoneStatus === 'verified') {
      return { ok: true, reason: 'phone_verified', emailStatus, phoneStatus };
    }
    if (emailStatus === 'verified') {
      return { ok: true, reason: 'email_verified', emailStatus, phoneStatus };
    }

    const legacy = emailStatus === null || emailStatus === 'unverified';
    if (legacy) {
      return { ok: true, reason: 'legacy', emailStatus, phoneStatus };
    }

    return { ok: false, reason: 'identity_unverified', emailStatus, phoneStatus };
  }

  function isVerifiedIdentity(params) {
    return requireVerifiedIdentity(params).ok === true;
  }


  function requestAccountRecovery(params) {
    if (!_has(AccountRecoveryService, 'requestRecovery')) return { ok: false, reason: 'unavailable', sent: false };
    return AccountRecoveryService.requestRecovery(params || {});
  }

  function resendAccountRecovery(params) {
    if (!_has(AccountRecoveryService, 'resendRecovery')) return { ok: false, reason: 'unavailable', sent: false };
    return AccountRecoveryService.resendRecovery(params || {});
  }

  function completeAccountRecovery(params) {
    if (!_has(AccountRecoveryService, 'completeRecovery')) return { ok: false, reason: 'unavailable' };
    return AccountRecoveryService.completeRecovery(params || {});
  }

  function revokeAccountRecovery(params) {
    if (!_has(AccountRecoveryService, 'revokeRecovery')) return { ok: false, reason: 'unavailable' };
    return AccountRecoveryService.revokeRecovery(params || {});
  }

  function getRecoveryStatus(token) {
    if (!_has(AccountRecoveryService, 'getRecoveryStatus')) return null;
    return AccountRecoveryService.getRecoveryStatus(token);
  }

  return {
    onUserRegistered,
    getEmailVerificationStatus,
    getPhoneVerificationStatus,
    requireVerifiedIdentity,
    isVerifiedIdentity,
    requestAccountRecovery,
    resendAccountRecovery,
    completeAccountRecovery,
    revokeAccountRecovery,
    getRecoveryStatus
  };
})();
