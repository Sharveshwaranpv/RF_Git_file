// ============================================================
//  CONFIG.EXAMPLE.JS  —  Environment Configuration Template
//  Copy this file to config.js and fill in your real values.
//  NEVER commit config.js to source control.
// ============================================================

const APP_CONFIG = {

  // ── Firebase ──────────────────────────────────────────────
  // Get from: Firebase Console → Project Settings → Your apps
  firebase: {
    apiKey:            '',
    authDomain:        '',
    projectId:         '',
    storageBucket:     '',
    messagingSenderId: '',
    appId:             ''
  },

  // ── OpenAI (future) ───────────────────────────────────────
  openai: {
    apiKey: ''
  },

  // ── Google Gemini (future) ────────────────────────────────
  gemini: {
    apiKey: ''
  },

  // ── Clerk (future) ────────────────────────────────────────
  clerk: {
    publishableKey: ''
  },

  // ── Supabase (future) ─────────────────────────────────────
  supabase: {
    url:        '',
    anonKey:    ''
  },

  // ── Stripe (future) ───────────────────────────────────────
  stripe: {
    publishableKey: ''
  },

  // ── Email Provider (future) ───────────────────────────────
  email: {
    provider:   '',   // e.g. 'sendgrid', 'resend', 'ses'
    apiKey:     '',
    fromAddress: ''
  },

  // ── Demo Mode ────────────────────────────────────────────
  // Set enabled to true to show "Continue as Demo" on login.
  // The demo account must exist in Firebase Authentication.
  demoMode: {
    enabled: false,
    email:   'demo@storepilot.com',
    password: 'Demo@StorePilot1',
    role:    'demo'
  }
};
