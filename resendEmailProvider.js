// ============================================================
//  RESENDEMAILPROVIDER.JS  —  Resend Production Email Provider
//  Registered into EmailService as a pluggable provider. API key
//  is read from APP_CONFIG.email.apiKey at call time — secrets
//  are never hardcoded here.
//
//  Phase 9: first production provider. Mock remains the default
//  development provider; switching to Resend never changes
//  InvitationService (it only talks to EmailService).
// ============================================================

const ResendEmailProvider = (function () {
  'use strict';

  const NAME = 'resend';
  const API_ENDPOINT = 'https://api.resend.com/emails';

  function _emailConfig() {
    return (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.email) || {};
  }

  // API key lives in configuration only — never in source.
  function getApiKey() {
    return _emailConfig().apiKey || '';
  }

  function getFromAddress() {
    return _emailConfig().fromAddress || '';
  }

  // Map the normalized EmailService message onto the Resend request body.
  function _buildPayload(message) {
    const payload = {
      from: getFromAddress(),
      to: [message.to],
      subject: message.subject,
      text: message.text
    };
    if (message.html) payload.html = message.html;
    return payload;
  }

  // Fire-and-forget by contract: always returns a result object, never
  // throws, so email delivery failures can never break invitation creation.
  function send(message) {
    if (!message || !message.to) return { ok: false, provider: NAME, reason: 'missing_recipient' };

    const apiKey = getApiKey();
    if (!apiKey) return { ok: false, provider: NAME, reason: 'not_configured' };
    if (typeof fetch !== 'function') return { ok: false, provider: NAME, reason: 'fetch_unavailable' };

    try {
      return fetch(API_ENDPOINT, {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(_buildPayload(message))
      })
        .then(function (resp) {
          return resp.ok
            ? { ok: true, provider: NAME, status: resp.status }
            : { ok: false, provider: NAME, reason: 'api_error', status: resp.status };
        })
        .catch(function () {
          return { ok: false, provider: NAME, reason: 'network_error' };
        });
    } catch (e) {
      return { ok: false, provider: NAME, reason: 'send_failed' };
    }
  }

  return {
    name: NAME,
    send: send,
    getApiKey: getApiKey,
    getFromAddress: getFromAddress
  };
})();

// Register into the EmailService provider registry. Loaded after
// emailService.js; missing EmailService degrades to no registration.
if (typeof EmailService !== 'undefined' && typeof EmailService.registerProvider === 'function') {
  EmailService.registerProvider('resend', ResendEmailProvider);
}
