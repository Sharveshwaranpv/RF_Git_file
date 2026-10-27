// ============================================================
//  SMSSERVICE.JS  —  Provider-Independent SMS Abstraction
//  StorePilot prepares SMS messages through this service instead
//  of wiring to any single vendor. A provider registry keeps the
//  door open for Twilio / others later — nothing is ever sent
//  from here today.
//
//  Phase 11: mock provider (dev default) renders + records the
//  message and logs the generated OTP to the console instead of
//  sending it. The verification SMS template lives here; vendor
//  logic never does.
// ============================================================

const SMSService = (function () {
  'use strict';

  const DEFAULT_PROVIDER = 'mock';

  // Placeholder account-recovery link (Phase 12) — replaced when a
  // real app domain / provider is configured.
  const RECOVERY_LINK_TEMPLATE = 'https://app.example.com/recover-account/{token}';

  const _providers = {};   // name -> { name, send(message) }
  let _activeProvider = DEFAULT_PROVIDER;
  const _sentLog = [];

  // Provider contract: { name, send(message) -> result }
  // `send` must never throw for business flow; failures are caught
  // and reported through ErrorLogger by the dispatcher.

  function registerProvider(name, provider) {
    if (!name || !provider || typeof provider.send !== 'function') return false;
    _providers[name] = provider;
    return true;
  }

  function setActiveProvider(name) {
    if (_providers[name]) _activeProvider = name;
    return _activeProvider;
  }

  function getActiveProvider() {
    return _activeProvider;
  }

  function listProviders() {
    return Object.keys(_providers);
  }

  // Default provider: records the message and logs the generated
  // OTP to the console. Sending is intentionally a no-op — this is
  // an infrastructure placeholder for development.

  const mockProvider = {
    name: 'mock',
    send: function (message) {
      const record = {
        provider: 'mock',
        to: message.to,
        otp: message.otp,
        text: message.text,
        sentAt: new Date().toISOString()
      };
      _sentLog.push(record);
      if (typeof console !== 'undefined' && typeof console.info === 'function') {
        console.info('[SMSService][mock] SMS for ' + message.to + (message.otp ? ' — OTP ' + message.otp + ' (expires ' + (message.expiresAt || 'soon') + ')' : ' (expires ' + (message.expiresAt || 'soon') + ')'));
      }
      return { ok: true, provider: 'mock', sentAt: record.sentAt };
    }
  };
  registerProvider(DEFAULT_PROVIDER, mockProvider);

  // Accepts verification data and returns a complete, ready-to-send
  // message: { to, text, otp, expiresAt }.

  function _formatExpiry(expiresAt) {
    if (!expiresAt) return 'soon';
    const d = new Date(expiresAt);
    if (isNaN(d.getTime())) return 'soon';
    return d.toLocaleString();
  }

  function buildRecoveryLink(token) {
    return RECOVERY_LINK_TEMPLATE.replace('{token}', token || '');
  }

  function renderVerificationSms(data) {
    const to = data.to;
    const otp = data.otp;
    const expiry = _formatExpiry(data.expiresAt);

    const text =
      'Your StorePilot verification code is ' + otp + '.\n' +
      'This code expires on ' + expiry + '.\n' +
      'Do not share this code with anyone.';

    return {
      to: to,
      text: text,
      otp: otp,
      expiresAt: expiry
    };
  }

  // Account-recovery template (Phase 12). Same contract as the
  // verification SMS — fully-built message, dispatched by the active
  // provider, so no vendor logic lives in this service.
  function renderRecoverySms(data) {
    const to = data.to;
    const expiry = _formatExpiry(data.expiresAt);
    const recoveryLink = data.recoveryLink || buildRecoveryLink(data.token);

    const text =
      'StorePilot account recovery: open the link below to continue.\n' +
      recoveryLink + '\n\n' +
      'This recovery link expires on ' + expiry + '.\n' +
      'If you did not request this, you can safely ignore this message.';

    return {
      to: to,
      text: text,
      recoveryLink: recoveryLink,
      token: data.token,
      expiresAt: expiry
    };
  }


  function sendSms(message) {
    if (!message || !message.to) return null;
    const provider = _providers[_activeProvider] || mockProvider;
    try {
      return provider.send(message);
    } catch (e) {
      if (typeof ErrorLogger !== 'undefined') {
        ErrorLogger.error('SMSService.sendSms failed', { provider: _activeProvider, error: e && e.message });
      }
      return null;
    }
  }

  // Render the verification SMS and dispatch it to the active
  // provider. Non-blocking by contract — the phone verification
  // flow never depends on delivery.
  function sendVerificationSms(data) {
    const message = renderVerificationSms(data);
    return sendSms(message);
  }

  // Render the recovery SMS and dispatch it to the active provider.
  // Non-blocking by contract — the recovery flow never depends on
  // delivery.
  function sendRecoverySms(data) {
    const message = renderRecoverySms(data);
    return sendSms(message);
  }

  // ── SENT LOG (dev/mock inspection) ──────────────────

  function getSentSms() {
    return _sentLog.slice();
  }

  function clearSentSms() {
    _sentLog.length = 0;
  }

  return {
    DEFAULT_PROVIDER,
    registerProvider,
    setActiveProvider,
    getActiveProvider,
    listProviders,
    renderVerificationSms,
    sendVerificationSms,
    renderRecoverySms,
    sendRecoverySms,
    buildRecoveryLink,
    sendSms,
    getSentSms,
    clearSentSms
  };
})();
