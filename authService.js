// ============================================================
//  AUTHSERVICE.JS  —  Centralized Authentication & Authorization
//  Wraps Firebase Auth behind a clean abstraction.
//  Business logic never communicates with Firebase Auth directly.
// ============================================================

const AuthService = (function () {
  'use strict';

  // ADR-001 §2: OWNER > ADMIN > STAFF (superset hierarchy).
  // DEMO is a read-only session mode, never a membership role.
  const ROLES = {
    OWNER: 'owner',
    ADMIN: 'admin',
    STAFF: 'staff',
    DEMO:  'demo'
  };

  // Add new permissions here as the app grows.
  const ADMIN_PERMISSIONS = [
    'products:view',
    'products:manage',
    'inventory:view',
    'inventory:manage',
    'orders:view',
    'orders:create',
    'orders:manage',
    'reports:view',
    'users:manage',
    'settings:manage'
  ];

  const ROLE_PERMISSIONS = {
    // Superset of ADMIN. 'store:manage' is DORMANT — no Owner-specific
    // UI or workflows exist yet; later phases introduce them.
    [ROLES.OWNER]: [
      ...ADMIN_PERMISSIONS,
      'store:manage'
    ],
    [ROLES.ADMIN]: [...ADMIN_PERMISSIONS],
    [ROLES.STAFF]: [
      'products:view',
      'orders:view',
      'orders:create',
      'orders:manage'
    ],
    [ROLES.DEMO]: [
      'dashboard:view',
      'products:view',
      'inventory:view',
      'orders:view',
      'purchases:view',
      'suppliers:view',
      'customers:view',
      'categories:view',
      'history:view',
      'import:view',
      'reports:view'
    ]
  };

  let _currentUser = null;   // { uid, email, displayName, role }
  let _listeners = [];       // auth state change callbacks
  let _initialized = false;

  // Maps Firebase UID → { role, displayName, membershipEra }.
  // Phase 17/21: the Firestore 'users' collection is the identity
  // migration/reconciliation target; this localStorage store remains
  // the synchronous cache for role/flag reads (see Freeze §4 accepted
  // debt — users are not hydrated Firestore→local).
  const STORAGE_KEY = 'storepilot_user_profiles';

  // Accounts that are always treated as ADMIN regardless of the stored
  // profile. Kept explicit so privileged accounts can never be demoted
  // by a profile edit.
  const ADMIN_EMAILS = ['storepilot.rf@gmail.com'];

  function _loadProfiles() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch (_) {
      return {};
    }
  }

  function _saveProfiles(profiles) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
    } catch (_) {
      // Storage full or unavailable — non-critical
    }
  }

  function _getProfile(uid) {
    return _loadProfiles()[uid] || null;
  }

  function _upsertProfile(uid, data) {
    const profiles = _loadProfiles();
    profiles[uid] = Object.assign({}, profiles[uid] || {}, data);
    _saveProfiles(profiles);
  }

  // ADR-001 §4: a user's role is per-store, sourced from the
  // membership layer. Legacy storage (ADMIN_EMAILS + profile role)
  // remains as intentional compatibility for existing users.

  // Resolves the store the current session is scoped to. Prefers the
  // application's active store (set during store routing) so role and
  // permission lookups follow the store the user is actually working
  // in — not always the default store. Falls back to the default store
  // so single-store/legacy sessions resolve exactly as before.
  function _getActiveStoreId() {
    if (typeof window !== 'undefined' && typeof window._getActiveStoreId === 'function') {
      try {
        const active = window._getActiveStoreId();
        if (active) return active;
      } catch (e) { /* non-fatal */ }
    }
    if (typeof StoreService !== 'undefined' && StoreService.DEFAULT_STORE_ID) {
      return StoreService.DEFAULT_STORE_ID;
    }
    return 'store_001';
  }

  function _getMembershipRole(uid) {
    try {
      if (typeof MembershipService === 'undefined') return null;
      return MembershipService.getActiveRole(_getActiveStoreId(), uid) || null;
    } catch (e) {
      return null;
    }
  }

  function _isDemoAccount(email) {
    return typeof APP_CONFIG !== 'undefined' && APP_CONFIG.demoMode &&
      APP_CONFIG.demoMode.email &&
      String(APP_CONFIG.demoMode.email).toLowerCase() === String(email || '').toLowerCase();
  }

  function _resolveRole(fbUser) {
    const email = (fbUser.email || '').toLowerCase();
    const profile = _getProfile(fbUser.uid);

    // Demo is a read-only session mode and always wins.
    if (profile && profile.role === ROLES.DEMO) return ROLES.DEMO;

    // Bootstrap admin override — kept so privileged accounts can never
    // be demoted by a stray profile/membership edit (legacy behavior).
    if (ADMIN_EMAILS.indexOf(email) !== -1) return ROLES.ADMIN;

    // Memberships are the source of truth for store roles (ADR-001 §4).
    const membershipRole = _getMembershipRole(fbUser.uid);
    if (membershipRole) return membershipRole;

    // Legacy fallbacks (intentional compatibility for existing users —
    // not removed; see Freeze §4 accepted debt):
    if (profile && profile.role) return profile.role;
    return ROLES.STAFF;
  }


  function init() {
    if (_initialized) return;
    _initialized = true;

    try {
      if (typeof firebase === 'undefined' || !firebase.auth) {
        ErrorLogger.warn('Firebase Auth SDK not available', { module: 'AuthService', fn: 'init' });
        return;
      }

      firebase.auth().onAuthStateChanged(function (fbUser) {
        if (fbUser) {
          const profile = _getProfile(fbUser.uid);
          const email = fbUser.email || '';
          const role = _resolveRole(fbUser);
          _currentUser = {
            uid:           fbUser.uid,
            email:         email,
            displayName:   fbUser.displayName || (profile && profile.displayName) || '',
            role:          role
          };
          ErrorLogger.info('User authenticated: ' + _currentUser.email, { module: 'AuthService', fn: 'onAuthStateChanged', currentView: _currentUser.role });
          _publishAuthChange();
        } else {
          _currentUser = null;
          _notifyListeners();
        }
      });
    } catch (e) {
      ErrorLogger.error('Auth state listener failed', { module: 'AuthService', fn: 'init', stack: e.stack });
    }
  }


  function login(email, password) {
    if (typeof firebase === 'undefined' || !firebase.auth) {
      return Promise.reject(new Error('Firebase Auth not available'));
    }
    return firebase.auth().signInWithEmailAndPassword(email, password)
      .then(function (result) {
        // Ensure a profile exists with a default role
        var profile = _getProfile(result.user.uid);
        if (!profile) {
          _upsertProfile(result.user.uid, { role: ROLES.STAFF, displayName: result.user.email });
        }
        return result.user;
      })
      .catch(function (e) {
        ErrorLogger.error('Login failed: ' + e.message, { module: 'AuthService', fn: 'login' });
        throw e;
      });
  }

  /**
   * Sign in with the configured demo account.
   * Reuses the normal Firebase signInWithEmailAndPassword flow.
   * On success, assigns the DEMO role from APP_CONFIG.demoMode.role.
   */
  function loginAsDemo() {
    var demoConfig = (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.demoMode) || {};
    if (!demoConfig.enabled) {
      return Promise.reject(new Error('Demo mode is disabled.'));
    }
    var email = demoConfig.email;
    var password = demoConfig.password;
    if (!email || !password) {
      return Promise.reject(new Error('Demo credentials not configured.'));
    }

    return login(email, password).then(function (fbUser) {
      // Assign the configured demo role (defaults to 'demo')
      var demoRole = demoConfig.role || ROLES.DEMO;
      _upsertProfile(fbUser.uid, { role: demoRole, displayName: 'Demo User' });

      // Refresh current user with demo role immediately
      _currentUser = {
        uid:         fbUser.uid,
        email:       fbUser.email || '',
        displayName: 'Demo User',
        role:        demoRole
      };
      _notifyListeners();
      return fbUser;
    });
  }

  /**
   * Register a new account and trigger the verification workflow
   * (Phase 13). Creates the Firebase user, seeds a STAFF profile
   * (matching the login default), then hands off to
   * AuthIntegrationService.onUserRegistered so email verification is
   * requested automatically — and phone verification when a phone is
   * provided (foundation only). Registration succeeds even when the
   * integration layer is unavailable; verification dispatch is
   * non-blocking.
   */
  function register({ email, password, displayName = null, phone = null } = {}) {
    if (typeof firebase === 'undefined' || !firebase.auth) {
      return Promise.reject(new Error('Firebase Auth not available'));
    }
    if (!email || !password) {
      return Promise.reject(new Error('Email and password are required'));
    }
    return firebase.auth().createUserWithEmailAndPassword(email, password)
      .then(function (result) {
        const user = result.user;
        _upsertProfile(user.uid, {
          role: ROLES.STAFF,
          displayName: displayName || user.email || email,
          // Phase 19: accounts created through the registration flow are
          // modern (onboarding-era) accounts — never auto-migrated into the
          // default store by legacy access handling. Profiles written before
          // this phase (or by the legacy login path) lack this flag and are
          // still treated as legacy, preserving the one-time migration.
          membershipEra: true
        });
        if (typeof AuthIntegrationService !== 'undefined' &&
            typeof AuthIntegrationService.onUserRegistered === 'function') {
          try {
            AuthIntegrationService.onUserRegistered({
              uid: user.uid,
              email: user.email || email,
              phone: phone || null
            });
          } catch (e) {
            ErrorLogger.warn('Registration verification handoff failed', { module: 'AuthService', fn: 'register' });
          }
        }
        return user;
      })
      .catch(function (e) {
        ErrorLogger.error('Registration failed: ' + e.message, { module: 'AuthService', fn: 'register' });
        throw e;
      });
  }

  function logout() {
    if (typeof firebase === 'undefined' || !firebase.auth) {
      return Promise.resolve();
    }
    return firebase.auth().signOut()
      .then(function () {
        _currentUser = null;
        _notifyListeners();
      })
      .catch(function (e) {
        ErrorLogger.error('Logout failed: ' + e.message, { module: 'AuthService', fn: 'logout' });
        throw e;
      });
  }


  function getCurrentUser() {
    return _currentUser;
  }

  function isAuthenticated() {
    return _currentUser !== null;
  }

  function getRole() {
    return _currentUser ? _currentUser.role : null;
  }

  // The store the current session's role/permission lookups are scoped to.
  // Follows the application's active store (falling back to the default
  // store for single-store/legacy sessions). Exposed so authorization
  // and the test harness observe the same store AuthService resolves on.
  function getSessionStoreId() {
    return _getActiveStoreId();
  }

  // These are thin delegates: all verification/recovery logic lives
  // in the Phase 10/11/12 services, coordinated by
  // AuthIntegrationService. Business logic stays out of authentication
  // (ADR-002); verification never blocks legacy sessions.

  /**
   * Verification-state gate for protected operations. Delegates to
   * AuthIntegrationService; a legacy account with no verification
   * record is grandfathered so existing users keep access.
   * Returns { ok, reason, emailStatus, phoneStatus }.
   */
  function requireVerifiedIdentity(params) {
    if (typeof AuthIntegrationService !== 'undefined' &&
        typeof AuthIntegrationService.requireVerifiedIdentity === 'function') {
      try {
        return AuthIntegrationService.requireVerifiedIdentity(params || {});
      } catch (e) {
        return { ok: true, reason: 'unavailable', emailStatus: null, phoneStatus: null };
      }
    }
    return { ok: true, reason: 'unavailable', emailStatus: null, phoneStatus: null };
  }

  function isVerifiedIdentity(params) {
    return requireVerifiedIdentity(params).ok === true;
  }

  function requestAccountRecovery(params) {
    if (typeof AuthIntegrationService !== 'undefined' &&
        typeof AuthIntegrationService.requestAccountRecovery === 'function') {
      return AuthIntegrationService.requestAccountRecovery(params || {});
    }
    return { ok: false, reason: 'unavailable', sent: false };
  }

  function completeAccountRecovery(params) {
    if (typeof AuthIntegrationService !== 'undefined' &&
        typeof AuthIntegrationService.completeAccountRecovery === 'function') {
      return AuthIntegrationService.completeAccountRecovery(params || {});
    }
    return { ok: false, reason: 'unavailable' };
  }

  function revokeAccountRecovery(params) {
    if (typeof AuthIntegrationService !== 'undefined' &&
        typeof AuthIntegrationService.revokeAccountRecovery === 'function') {
      return AuthIntegrationService.revokeAccountRecovery(params || {});
    }
    return { ok: false, reason: 'unavailable' };
  }


  function onAuthStateChanged(callback) {
    _listeners.push(callback);
    // Return unsubscribe function
    return function () {
      _listeners = _listeners.filter(function (l) { return l !== callback; });
    };
  }

  function _notifyListeners() {
    for (var i = 0; i < _listeners.length; i++) {
      try {
        _listeners[i](_currentUser);
      } catch (e) {
        ErrorLogger.error('Auth state listener error', { module: 'AuthService', fn: '_notifyListeners', stack: e.stack });
      }
    }
  }

  // Phase 21: source-of-truth-aware auth publish. Only the real Firebase auth
  // callback uses this path. When Firestore is connected the listeners (app
  // routing) are NOT notified until `ensureSourceOfTruth()` hydration completes
  // and this user's legacy identifiers have been deterministically reconciled
  // to the canonical Firebase Authentication UID. Offline this stays a
  // synchronous no-op so existing routing timing is unchanged. Manual
  // `_onAuthStateChanged(user)` calls in app.js (tests, store switch, etc.)
  // remain synchronous and bypass this gate.
  function _publishAuthChange() {
    const user = _currentUser;
    if (!user || !user.uid) {
      _notifyListeners();
      return;
    }
    const sync = (typeof FirestoreSyncService !== 'undefined') ? FirestoreSyncService : null;
    const reconcile = function () {
      if (user.email && sync && typeof sync.reconcileIdentity === 'function') {
        try { sync.reconcileIdentity({ firebaseUid: user.uid, email: user.email }); } catch (e) { /* non-fatal */ }
      }
    };
    const finish = function () { reconcile(); _notifyListeners(); };
    if (sync && typeof sync.isConnected === 'function' && sync.isConnected() &&
        typeof sync.ensureSourceOfTruth === 'function') {
      try {
        Promise.resolve(sync.ensureSourceOfTruth()).then(finish).catch(finish);
        return;
      } catch (e) { /* fall through to synchronous path */ }
    }
    finish();
  }


  function hasPermission(permission) {
    if (!_currentUser) return false;
    var perms = ROLE_PERMISSIONS[_currentUser.role] || [];
    return perms.indexOf(permission) !== -1;
  }

  function canManageProducts()    { return hasPermission('products:manage'); }

  function isAdmin() {
    // OWNER is a superset of ADMIN — existing admin gates keep working.
    return _currentUser && (_currentUser.role === ROLES.ADMIN || _currentUser.role === ROLES.OWNER);
  }

  function isDemo() {
    return _currentUser && _currentUser.role === ROLES.DEMO;
  }

  /**
   * Read-only accounts (currently the DEMO role) must never modify
   * application data. All service-level mutators and the storage/DB
   * backstops use this as the single source of truth.
   */
  function isReadOnly() {
    return isDemo();
  }

  /**
   * Whether the current user may perform write operations.
   * Denied for read-only roles; allowed for everyone else.
   */
  function canWrite() {
    return !isReadOnly();
  }

  function isDemoModeEnabled() {
    return typeof APP_CONFIG !== 'undefined' && APP_CONFIG.demoMode && APP_CONFIG.demoMode.enabled;
  }

  // Frozen API (Phase 27): setUserRole/getUserProfile are part of the
  // documented surface. Owner assignment stays DORMANT — it arrives with
  // the ownership phase (see Freeze §9 deferred work).

  function setUserRole(uid, role) {
    if (!isAdmin()) {
      ErrorLogger.warn('Non-admin attempted setUserRole', { module: 'AuthService', fn: 'setUserRole' });
      return false;
    }
    if (role === ROLES.OWNER) {
      // DORMANT: Owner assignment arrives with the ownership phase.
      ErrorLogger.warn('Owner assignment is dormant', { module: 'AuthService', fn: 'setUserRole' });
      return false;
    }
    if (ROLES[role.toUpperCase()] !== role && !ROLE_PERMISSIONS[role]) {
      ErrorLogger.warn('Invalid role: ' + role, { module: 'AuthService', fn: 'setUserRole' });
      return false;
    }
    _upsertProfile(uid, { role: role });
    // If updating own role, refresh current user
    if (_currentUser && _currentUser.uid === uid) {
      _currentUser.role = role;
      _notifyListeners();
    }
    return true;
  }

  function getUserProfile(uid) {
    return _getProfile(uid);
  }

  // Phase 16: re-resolve the current user's role against the active
  // store and notify listeners. Used by the Store Switcher so switching
  // stores refreshes role + permission resolution without logging out.
  // Pure re-resolution of existing logic — no role/membership logic here.
  function refreshRole() {
    if (!_currentUser) return _currentUser;
    try {
      _currentUser.role = _resolveRole(_currentUser);
    } catch (e) {
      ErrorLogger.warn('Role refresh failed', { module: 'AuthService', fn: 'refreshRole', stack: e && e.stack });
    }
    _notifyListeners();
    return _currentUser;
  }

  function getAllProfiles() {
    return _loadProfiles();
  }

  // Phase 21: deterministically rename a legacy profile key to the
  // canonical Firebase Authentication UID. Idempotent — a no-op when the
  // keys are already canonical. When a canonical profile already exists,
  // legacy fields merge in without overwriting the canonical identity.
  // Returns true when a rename occurred.
  function renameProfileKey(legacyUid, firebaseUid) {
    if (!legacyUid || !firebaseUid || legacyUid === firebaseUid) return false;
    const profiles = _loadProfiles();
    if (!profiles[legacyUid]) return false;
    if (profiles[firebaseUid]) {
      profiles[firebaseUid] = Object.assign({}, profiles[legacyUid], profiles[firebaseUid]);
    } else {
      profiles[firebaseUid] = Object.assign({}, profiles[legacyUid]);
    }
    delete profiles[legacyUid];
    _saveProfiles(profiles);
    return true;
  }

  return {
    // Constants
    ROLES:               ROLES,
    ROLE_PERMISSIONS:    ROLE_PERMISSIONS,

    // Core
    init:                init,
    login:               login,
    loginAsDemo:         loginAsDemo,
    register:            register,
    logout:              logout,
    getCurrentUser:      getCurrentUser,
    isAuthenticated:     isAuthenticated,
    getRole:             getRole,
    getSessionStoreId:   getSessionStoreId,
    refreshRole:         refreshRole,
    isAdmin:             isAdmin,
    isDemo:              isDemo,
    isReadOnly:          isReadOnly,
    canWrite:            canWrite,
    isDemoModeEnabled:   isDemoModeEnabled,

    // Verification & recovery integration (Phase 13)
    requireVerifiedIdentity: requireVerifiedIdentity,
    isVerifiedIdentity:      isVerifiedIdentity,
    requestAccountRecovery:  requestAccountRecovery,
    completeAccountRecovery: completeAccountRecovery,
    revokeAccountRecovery:   revokeAccountRecovery,

    // Listeners
    onAuthStateChanged:  onAuthStateChanged,

    // Permission helpers
    hasPermission:       hasPermission,
    canManageProducts:   canManageProducts,

    // User management (admin)
    setUserRole:         setUserRole,
    getUserProfile:      getUserProfile,
    getAllProfiles:      getAllProfiles,
    // Phase 21: legacy → canonical UID profile reconciliation
    renameProfileKey:    renameProfileKey
  };
})();
