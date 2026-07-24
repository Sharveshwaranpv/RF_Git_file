// ============================================================
//  FIREBASECONFIG.JS  —  Firebase Initialization
//  Reads Firebase config from APP_CONFIG (defined in config.js).
//  If config is placeholder or Firebase unavailable, the app
//  falls back to database.js automatically.
// ============================================================

const FirebaseConfig = (() => {
  // ── FIREBASE CONFIG ──────────────────────────────────────
  // Values loaded from APP_CONFIG.firebase (config.js).
  // Copy config.example.js → config.js and fill in real values.
  const config = (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.firebase) || {};

  // ── INITIALIZATION ────────────────────────────────────────
  let _app = null;
  let _db = null;
  let _initialized = false;
  let _available = false;

  function init() {
    if (_initialized) return _available;
    _initialized = true;

    try {
      // Skip if config is still placeholder
      if (!config.apiKey || config.apiKey === 'YOUR_API_KEY') {
        ErrorLogger.warn('Config is placeholder — Firestore disabled, using database.js fallback', { module: 'FirebaseConfig', fn: 'init' });
        return false;
      }

      if (typeof firebase === 'undefined') {
        ErrorLogger.warn('SDK not loaded — using database.js fallback', { module: 'FirebaseConfig', fn: 'init' });
        return false;
      }

      // Check if already initialized (hot reload safe)
      if (!firebase.apps.length) {
        _app = firebase.initializeApp(config);
      } else {
        _app = firebase.apps[0];
      }

      _db = firebase.firestore();

      // Enable offline persistence (optional, improves UX)
      _db.enablePersistence({ synchronizeTabs: true }).catch(err => {
        if (err.code === 'failed-precondition') {
          ErrorLogger.warn('Persistence failed (multiple tabs open)', { module: 'FirebaseConfig', fn: 'init' });
        } else if (err.code === 'unimplemented') {
          ErrorLogger.warn('Persistence not supported by browser', { module: 'FirebaseConfig', fn: 'init' });
        }
      });

      _available = true;
      console.log('[Firebase] Firestore connected');
      return true;
    } catch (e) {
      ErrorLogger.warn('Init failed: ' + e.message, { module: 'FirebaseConfig', fn: 'init' });
      _available = false;
      return false;
    }
  }

  function getDb() { return _db; }
  function getAuth() { return (typeof firebase !== 'undefined' && firebase.auth) ? firebase.auth() : null; }
  function isAvailable() { return _available; }

  return { init, getDb, getAuth, isAvailable };
})();
