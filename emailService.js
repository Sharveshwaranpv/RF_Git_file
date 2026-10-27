// ============================================================
//  EMAILSERVICE.JS  —  Provider-Independent Email Abstraction
//  StorePilot prepares emails through this service instead of
//  wiring to any single vendor. A provider registry keeps the
//  door open for Resend / SendGrid / SMTP / Firebase extensions
//  later — nothing is ever sent from here today.
//
//  Phase 8: mock provider (dev default) renders + records the
//  message and logs it to the console. Template generation for
//  the store invitation lives here (subject / text / html).
// ============================================================

const EmailService = (function () {
  'use strict';

  const DEFAULT_PROVIDER = 'mock';

  // Placeholder acceptance link — replaced when a real app domain /
  // provider is configured. Never used to actually deliver anything.
  const ACCEPT_LINK_TEMPLATE = 'https://app.example.com/invitations/{token}/accept';

  // Placeholder email-verification link (Phase 10) — replaced when a
  // real app domain / provider is configured.
  const VERIFY_LINK_TEMPLATE = 'https://app.example.com/verify-email/{token}';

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

  // Default provider: renders nothing itself; the dispatcher passes
  // a fully-built message which the mock records + logs. Sending is
  // intentionally a no-op — this is an infrastructure placeholder.

  const mockProvider = {
    name: 'mock',
    send: function (message) {
      const record = {
        provider: 'mock',
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        sentAt: new Date().toISOString()
      };
      _sentLog.push(record);
      if (typeof console !== 'undefined' && typeof console.info === 'function') {
        console.info('[EmailService][mock] Invitation email prepared for ' + message.to);
      }
      return { ok: true, provider: 'mock', sentAt: record.sentAt };
    }
  };
  registerProvider(DEFAULT_PROVIDER, mockProvider);

  // ── ESCAPING (reuse SanitizationService when present) ─

  function _escapeHtml(value) {
    if (typeof SanitizationService !== 'undefined' && typeof SanitizationService.escapeHtml === 'function') {
      return SanitizationService.escapeHtml(value);
    }
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };
    return String(value).replace(/[&<>"']/g, function (c) { return map[c]; });
  }

  // Accepts invitation data and returns a complete, ready-to-send
  // message: { to, subject, text, html, acceptLink }.

  function _roleLabel(role) {
    return role === 'admin' ? 'Admin' : 'Staff';
  }

  function _formatExpiry(expiresAt) {
    if (!expiresAt) return 'soon';
    const d = new Date(expiresAt);
    if (isNaN(d.getTime())) return 'soon';
    return d.toLocaleString();
  }

  function buildAcceptanceLink(token) {
    return ACCEPT_LINK_TEMPLATE.replace('{token}', token || '');
  }

  function buildVerificationLink(token) {
    return VERIFY_LINK_TEMPLATE.replace('{token}', token || '');
  }

  function buildRecoveryLink(token) {
    return RECOVERY_LINK_TEMPLATE.replace('{token}', token || '');
  }

  function renderInvitationEmail(data) {
    const to = data.to;
    const storeName = data.storeName || 'your store';
    const inviterName = data.inviterName || 'A store member';
    const role = _roleLabel(data.role);
    const expiry = _formatExpiry(data.expiresAt);
    const acceptLink = data.acceptLink || buildAcceptanceLink(data.token);

    const subject = 'You have been invited to ' + storeName + ' as ' + role;

    const text =
      'Hello,\n\n' +
      inviterName + ' has invited you to join ' + storeName + ' as ' + role + '.\n\n' +
      'To accept this invitation, open the link below:\n' +
      acceptLink + '\n\n' +
      'This invitation expires on ' + expiry + '.\n\n' +
      'If you were not expecting this invitation, you can safely ignore this email.';

    const html =
      '<p>Hello,</p>' +
      '<p>' + _escapeHtml(inviterName) + ' has invited you to join <strong>' + _escapeHtml(storeName) + '</strong> as ' + _escapeHtml(role) + '.</p>' +
      '<p><a href="' + _escapeHtml(acceptLink) + '">Accept this invitation</a></p>' +
      '<p>This invitation expires on <strong>' + _escapeHtml(expiry) + '</strong>.</p>' +
      '<p style="color:#6b7280; font-size:12px;">If you were not expecting this invitation, you can safely ignore this email.</p>';

    return {
      to: to,
      subject: subject,
      text: text,
      html: html,
      acceptLink: acceptLink,
      token: data.token,
      storeName: storeName,
      inviterName: inviterName,
      role: role,
      expiresAt: expiry
    };
  }

  // Email-verification template (Phase 10). Same contract as the
  // invitation template — fully-built message, dispatched by the
  // active provider, so no vendor logic lives in this service.
  function renderVerificationEmail(data) {
    const to = data.to;
    const expiry = _formatExpiry(data.expiresAt);
    const verifyLink = data.verifyLink || buildVerificationLink(data.token);

    const subject = 'Confirm your email address';

    const text =
      'Hello,\n\n' +
      'Please confirm your email address for StorePilot by opening the link below:\n' +
      verifyLink + '\n\n' +
      'This verification link expires on ' + expiry + '.\n\n' +
      'If you did not request this, you can safely ignore this email.';

    const html =
      '<p>Hello,</p>' +
      '<p>Please confirm your email address for StorePilot by opening the link below:</p>' +
      '<p><a href="' + _escapeHtml(verifyLink) + '">Confirm my email address</a></p>' +
      '<p>This verification link expires on <strong>' + _escapeHtml(expiry) + '</strong>.</p>' +
      '<p style="color:#6b7280; font-size:12px;">If you did not request this, you can safely ignore this email.</p>';

    return {
      to: to,
      subject: subject,
      text: text,
      html: html,
      verifyLink: verifyLink,
      token: data.token,
      expiresAt: expiry
    };
  }

  // Account-recovery template (Phase 12). Same contract as the other
  // templates — fully-built message, dispatched by the active provider.
  function renderRecoveryEmail(data) {
    const to = data.to;
    const expiry = _formatExpiry(data.expiresAt);
    const recoveryLink = data.recoveryLink || buildRecoveryLink(data.token);

    const subject = 'Account recovery for StorePilot';

    const text =
      'Hello,\n\n' +
      'We received a request to recover your StorePilot account. To continue, open the link below:\n' +
      recoveryLink + '\n\n' +
      'This recovery link expires on ' + expiry + '.\n\n' +
      'If you did not request this, you can safely ignore this email.';

    const html =
      '<p>Hello,</p>' +
      '<p>We received a request to recover your StorePilot account. To continue, open the link below:</p>' +
      '<p><a href="' + _escapeHtml(recoveryLink) + '">Recover my account</a></p>' +
      '<p>This recovery link expires on <strong>' + _escapeHtml(expiry) + '</strong>.</p>' +
      '<p style="color:#6b7280; font-size:12px;">If you did not request this, you can safely ignore this email.</p>';

    return {
      to: to,
      subject: subject,
      text: text,
      html: html,
      recoveryLink: recoveryLink,
      token: data.token,
      expiresAt: expiry
    };
  }


  function sendEmail(message) {
    if (!message || !message.to) return null;
    const provider = _providers[_activeProvider] || mockProvider;
    try {
      return provider.send(message);
    } catch (e) {
      if (typeof ErrorLogger !== 'undefined') {
        ErrorLogger.error('EmailService.sendEmail failed', { provider: _activeProvider, error: e && e.message });
      }
      return null;
    }
  }

  // Render the invitation template and dispatch it to the active
  // provider. Non-blocking by contract — the invitation flow never
  // depends on delivery.
  function sendInvitationEmail(data) {
    const message = renderInvitationEmail(data);
    return sendEmail(message);
  }

  // Render the verification template and dispatch it to the active
  // provider. Non-blocking by contract — the verification flow never
  // depends on delivery.
  function sendVerificationEmail(data) {
    const message = renderVerificationEmail(data);
    return sendEmail(message);
  }

  // Render the recovery template and dispatch it to the active
  // provider. Non-blocking by contract — the recovery flow never
  // depends on delivery.
  function sendRecoveryEmail(data) {
    const message = renderRecoveryEmail(data);
    return sendEmail(message);
  }

  // ── SENT LOG (dev/mock inspection) ──────────────────

  function getSentEmails() {
    return _sentLog.slice();
  }

  function clearSentEmails() {
    _sentLog.length = 0;
  }

  return {
    DEFAULT_PROVIDER,
    registerProvider,
    setActiveProvider,
    getActiveProvider,
    listProviders,
    buildAcceptanceLink,
    renderInvitationEmail,
    sendInvitationEmail,
    buildVerificationLink,
    renderVerificationEmail,
    sendVerificationEmail,
    buildRecoveryLink,
    renderRecoveryEmail,
    sendRecoveryEmail,
    sendEmail,
    getSentEmails,
    clearSentEmails
  };
})();
