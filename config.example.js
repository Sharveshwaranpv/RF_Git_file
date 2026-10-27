// ============================================================
//  CONFIG.EXAMPLE.JS  —  Environment Configuration Template
//  Copy this file to config.js and fill in your real values.
//  NEVER commit config.js to source control.
// ============================================================

const APP_CONFIG = {

  // Get from: Firebase Console → Project Settings → Your apps
  firebase: {
    apiKey:            '',
    authDomain:        '',
    projectId:         '',
    storageBucket:     '',
    messagingSenderId: '',
    appId:             ''
  },

  openai: {
    apiKey: ''
  },

  gemini: {
    apiKey: ''
  },

  clerk: {
    publishableKey: ''
  },

  supabase: {
    url:        '',
    anonKey:    ''
  },

  stripe: {
    publishableKey: ''
  },

  email: {
    provider:   '',   // e.g. 'sendgrid', 'resend', 'ses'
    apiKey:     '',
    fromAddress: ''
  },

  // Set enabled to true to show "Continue as Demo" on login.
  // The demo account must exist in Firebase Authentication.
  demoMode: {
    enabled: false,
    email:   'demo@storepilot.com',
    password: 'Demo@StorePilot1',
    role:    'demo'
  },

  // StorePilot V1 is ONE ACCOUNT = ONE STORE. multiStore:false disables the
  // multi-store Store Switcher/routing for normal users while preserving the
  // underlying architecture. Set true in a future release to re-enable it.
  features: {
    multiStore: false
  }
};
