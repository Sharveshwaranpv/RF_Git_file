// ============================================================
//  AUTHSERVICE.JS  —  Centralized Authentication & Authorization
//  Wraps Firebase Auth behind a clean abstraction.
//  Business logic never communicates with Firebase Auth directly.
// ============================================================

const AuthService = (function () {
  'use strict';

  // ── ROLE DEFINITIONS ────────────────────────────────────
  const ROLES = {
    ADMIN: 'admin',
    STAFF: 'staff',
    DEMO:  'demo'
  };

  // ── PERMISSION MATRIX ───────────────────────────────────
  // Add new permissions here as the app grows.
  const ROLE_PERMISSIONS = {
    [ROLES.ADMIN]: [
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
    ],
    [ROLES.STAFF]: [
      'products:view',
      'orders:view',
      'orders:create',
      'orders:manage'
    ],
    [ROLES.DEMO]: [
      'products:view',
      'inventory:view',
      'orders:view',
      'orders:create',
      'reports:view'
    ]
  };

  // ── STATE ───────────────────────────────────────────────
  let _currentUser = null;   // { uid, email, displayName, role }
  let _listeners = [];       // auth state change callbacks
  let _initialized = false;

  // ── USER STORE ──────────────────────────────────────────
  // Maps Firebase UID → { role, displayName }
  // In production, replace with Firestore user document lookup.
  const STORAGE_KEY = 'storepilot_user_profiles';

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

  // ── INITIALIZATION ──────────────────────────────────────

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
          _currentUser = {
            uid:           fbUser.uid,
            email:         fbUser.email || '',
            displayName:   fbUser.displayName || (profile && profile.displayName) || '',
            role:          (profile && profile.role) || ROLES.STAFF
          };
          ErrorLogger.info('User authenticated: ' + _currentUser.email, { module: 'AuthService', fn: 'onAuthStateChanged', currentView: _currentUser.role });
        } else {
          _currentUser = null;
        }
        _notifyListeners();
      });
    } catch (e) {
      ErrorLogger.error('Auth state listener failed', { module: 'AuthService', fn: 'init', stack: e.stack });
    }
  }

  // ── AUTH OPERATIONS ─────────────────────────────────────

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

  // ── SESSION ─────────────────────────────────────────────

  function getCurrentUser() {
    return _currentUser;
  }

  function isAuthenticated() {
    return _currentUser !== null;
  }

  function getRole() {
    return _currentUser ? _currentUser.role : null;
  }

  // ── LISTENERS ───────────────────────────────────────────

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

  // ── PERMISSION CHECKS ───────────────────────────────────

  function hasPermission(permission) {
    if (!_currentUser) return false;
    var perms = ROLE_PERMISSIONS[_currentUser.role] || [];
    return perms.indexOf(permission) !== -1;
  }

  function canViewProducts()      { return hasPermission('products:view'); }
  function canManageProducts()    { return hasPermission('products:manage'); }
  function canManageInventory()   { return hasPermission('inventory:manage'); }
  function canCreateOrders()      { return hasPermission('orders:create'); }
  function canManageOrders()      { return hasPermission('orders:manage'); }
  function canViewReports()       { return hasPermission('reports:view'); }
  function canManageUsers()       { return hasPermission('users:manage'); }
  function canManageSettings()    { return hasPermission('settings:manage'); }

  function isAdmin() {
    return _currentUser && _currentUser.role === ROLES.ADMIN;
  }

  function isStaff() {
    return _currentUser && _currentUser.role === ROLES.STAFF;
  }

  function isDemo() {
    return _currentUser && _currentUser.role === ROLES.DEMO;
  }

  function isDemoModeEnabled() {
    return typeof APP_CONFIG !== 'undefined' && APP_CONFIG.demoMode && APP_CONFIG.demoMode.enabled;
  }

  // ── ADMIN USER MANAGEMENT ───────────────────────────────
  // For future use: admin creates/edits user profiles.

  function setUserRole(uid, role) {
    if (!isAdmin()) {
      ErrorLogger.warn('Non-admin attempted setUserRole', { module: 'AuthService', fn: 'setUserRole' });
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

  function getAllProfiles() {
    return _loadProfiles();
  }

  // ── PUBLIC INTERFACE ────────────────────────────────────
  return {
    // Constants
    ROLES:               ROLES,
    ROLE_PERMISSIONS:    ROLE_PERMISSIONS,

    // Core
    init:                init,
    login:               login,
    loginAsDemo:         loginAsDemo,
    logout:              logout,
    getCurrentUser:      getCurrentUser,
    isAuthenticated:     isAuthenticated,
    getRole:             getRole,
    isAdmin:             isAdmin,
    isStaff:             isStaff,
    isDemo:              isDemo,
    isDemoModeEnabled:   isDemoModeEnabled,

    // Listeners
    onAuthStateChanged:  onAuthStateChanged,

    // Permission helpers
    hasPermission:       hasPermission,
    canViewProducts:     canViewProducts,
    canManageProducts:   canManageProducts,
    canManageInventory:  canManageInventory,
    canCreateOrders:     canCreateOrders,
    canManageOrders:     canManageOrders,
    canViewReports:      canViewReports,
    canManageUsers:      canManageUsers,
    canManageSettings:   canManageSettings,

    // User management (admin)
    setUserRole:         setUserRole,
    getUserProfile:      getUserProfile,
    getAllProfiles:      getAllProfiles
  };
})();
