// ============================================================
//  FIREBASECONFIG.JS  —  Firebase Initialization
//  Replace the placeholder values below with your actual
//  Firebase project config from the Firebase Console.
//
//  Firestore must be created in the Firebase Console first.
//  First milestone: READ products from Firestore collection.
//  If config is placeholder or Firebase unavailable, the app
//  falls back to database.js automatically.
// ============================================================

const FirebaseConfig = (() => {
  // ── YOUR FIREBASE CONFIG ─────────────────────────────────
  // Get this from: Firebase Console → Project Settings → General → Your apps
  const config = {
    apiKey: "AIzaSyCNPRYnHCMl6dkMshPl0e7d9f2TLAASFtw",
    authDomain: "rf-inventory-database.firebaseapp.com",
    projectId: "rf-inventory-database",
    storageBucket: "rf-inventory-database.firebasestorage.app",
    messagingSenderId: "357666318193",
    appId: "1:357666318193:web:1deb166a7bfd380b3878d0"
  };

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
        console.warn('[Firebase] Config is placeholder — Firestore disabled, using database.js fallback');
        return false;
      }

      if (typeof firebase === 'undefined') {
        console.warn('[Firebase] SDK not loaded — using database.js fallback');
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
          console.warn('[Firebase] Persistence failed (multiple tabs open)');
        } else if (err.code === 'unimplemented') {
          console.warn('[Firebase] Persistence not supported by browser');
        }
      });

      _available = true;
      console.log('[Firebase] Firestore connected');
      return true;
    } catch (e) {
      console.warn('[Firebase] Init failed:', e.message);
      _available = false;
      return false;
    }
  }

  function getDb() { return _db; }
  function isAvailable() { return _available; }

  return { init, getDb, isAvailable };
})();
