// ============================================================
//  CATEGORYSERVICE.JS  —  Category CRUD Service
//  Single source of truth for category management.
//  Stores categories independently of products.
//  Products reference categories by name/slug.
// ============================================================

const CategoryService = (function () {
  'use strict';

  // ── STATE ─────────────────────────────────────────────────
  var _categoryCache = null;
  var _COLLECTION = 'categories';

  // ── HELPERS ───────────────────────────────────────────────

  function _slugify(str) {
    return str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  function _ensureCache() {
    if (_categoryCache) return;
    _categoryCache = new Map();

    // Load from DBAdapter (localStorage or Firestore)
    if (typeof DBAdapter !== 'undefined') {
      var stored = DBAdapter.query(_COLLECTION, {});
      stored.forEach(function (cat) {
        _categoryCache.set(cat.id, cat);
      });
    }

    // Seed from ProductService if cache is empty (first run migration)
    if (_categoryCache.size === 0 && typeof ProductService !== 'undefined') {
      _seedFromProducts();
    }
  }

  function _seedFromProducts() {
    // Derive categories from existing products (one-time migration)
    var products = ProductService.getAllProducts();
    var seen = {};
    products.forEach(function (p) {
      var name = p._cat || p.categoryId || '';
      if (name && !seen[name]) {
        seen[name] = true;
        var cat = Schema.Category({
          id: _slugify(name),
          name: name,
          slug: _slugify(name),
          displayOrder: Object.keys(seen).length,
          icon: null,
          parentId: null,
          keywords: []
        });
        cat.isActive = true;
        cat.isDeleted = false;
        cat.description = '';
        _categoryCache.set(cat.id, cat);
        DBAdapter.write(_COLLECTION, cat.id, cat);
      }
    });
  }

  // ── CRUD OPERATIONS ───────────────────────────────────────

  function getCategory(id) {
    _ensureCache();
    return _categoryCache.get(id) || null;
  }

  function getAllCategories(includeDeleted) {
    _ensureCache();
    var list = Array.from(_categoryCache.values());
    if (!includeDeleted) {
      list = list.filter(function (c) { return !c.isDeleted; });
    }
    return list.sort(function (a, b) {
      return (a.displayOrder || 0) - (b.displayOrder || 0);
    });
  }

  function getCategoryNames() {
    return getAllCategories().map(function (c) { return c.name; });
  }

  function createCategory(categoryData) {
    _ensureCache();

    // ── Authorization ──
    if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      ErrorLogger.warn('Unauthorized category creation attempt', { module: 'CategoryService', fn: 'createCategory' });
      return null;
    }

    // ── Sanitization ──
    if (typeof SanitizationService !== 'undefined') {
      categoryData = Object.assign({}, categoryData);
      if (categoryData.name) categoryData.name = SanitizationService.sanitizeCategory(categoryData.name);
      if (categoryData.description) categoryData.description = SanitizationService.sanitizeDescription(categoryData.description);
    }

    // ── Validation ──
    if (typeof ValidationService !== 'undefined') {
      var validation = ValidationService.validateCategory(categoryData);
      if (!validation.valid) {
        ErrorLogger.warn('Category validation failed', { module: 'CategoryService', fn: 'createCategory', errors: validation.errors });
        return null;
      }
    }

    // ── Duplicate check ──
    var id = _slugify(categoryData.name);
    if (_categoryCache.has(id)) {
      ErrorLogger.warn('Category already exists', { module: 'CategoryService', fn: 'createCategory', categoryId: id });
      return null;
    }

    // ── Create ──
    var cat = Schema.Category({
      id: id,
      name: categoryData.name,
      slug: id,
      displayOrder: categoryData.displayOrder || 0,
      icon: categoryData.icon || null,
      parentId: categoryData.parentId || null,
      keywords: Array.isArray(categoryData.keywords) ? categoryData.keywords : []
    });
    cat.isActive = categoryData.isActive !== false;
    cat.isDeleted = false;
    cat.description = categoryData.description || '';

    _categoryCache.set(id, cat);
    DBAdapter.write(_COLLECTION, id, cat);

    // ── Audit Logging ──
    if (typeof AuditService !== 'undefined') {
      var user = (typeof AuthService !== 'undefined' && AuthService.getCurrentUser()) || null;
      AuditService.log(
        Schema.AUDIT_ACTIONS.CATEGORY_CREATED,
        'category',
        id,
        null,
        { name: cat.name, slug: cat.slug },
        { categoryName: cat.name },
        user ? user.uid : null
      );
    }

    return cat;
  }

  function updateCategory(categoryId, categoryData) {
    _ensureCache();
    var cat = _categoryCache.get(categoryId);
    if (!cat) return null;

    // ── Authorization ──
    if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      ErrorLogger.warn('Unauthorized category update attempt', { module: 'CategoryService', fn: 'updateCategory', categoryId: categoryId });
      return null;
    }

    // ── Snapshot before (for audit) ──
    var before = { name: cat.name, displayOrder: cat.displayOrder, isActive: cat.isActive };

    // ── Sanitization ──
    if (typeof SanitizationService !== 'undefined') {
      categoryData = Object.assign({}, categoryData);
      if (categoryData.name) categoryData.name = SanitizationService.sanitizeCategory(categoryData.name);
      if (categoryData.description) categoryData.description = SanitizationService.sanitizeDescription(categoryData.description);
    }

    // ── Validation ──
    if (typeof ValidationService !== 'undefined') {
      var merged = Object.assign({}, cat, categoryData);
      var validation = ValidationService.validateCategory(merged);
      if (!validation.valid) {
        ErrorLogger.warn('Category validation failed on update', { module: 'CategoryService', fn: 'updateCategory', categoryId: categoryId, errors: validation.errors });
        return null;
      }
    }

    // ── Update ──
    if (categoryData.name !== undefined) {
      cat.name = categoryData.name;
      cat.slug = _slugify(categoryData.name);
    }
    if (categoryData.description !== undefined) cat.description = categoryData.description;
    if (categoryData.displayOrder !== undefined) cat.displayOrder = categoryData.displayOrder;
    if (categoryData.icon !== undefined) cat.icon = categoryData.icon;
    if (categoryData.parentId !== undefined) cat.parentId = categoryData.parentId;
    if (categoryData.keywords !== undefined) {
      cat.keywords = Array.isArray(categoryData.keywords) ? categoryData.keywords : [];
    }
    if (categoryData.isActive !== undefined) cat.isActive = categoryData.isActive;
    cat.updatedAt = new Date();

    _categoryCache.set(categoryId, cat);
    DBAdapter.write(_COLLECTION, categoryId, cat);

    // ── Audit Logging ──
    if (typeof AuditService !== 'undefined') {
      var after = { name: cat.name, displayOrder: cat.displayOrder, isActive: cat.isActive };
      var user = (typeof AuthService !== 'undefined' && AuthService.getCurrentUser()) || null;
      AuditService.log(
        Schema.AUDIT_ACTIONS.CATEGORY_UPDATED,
        'category',
        categoryId,
        before,
        after,
        { categoryName: cat.name },
        user ? user.uid : null
      );
    }

    return cat;
  }

  function deleteCategory(categoryId) {
    _ensureCache();
    var cat = _categoryCache.get(categoryId);
    if (!cat) return false;

    // ── Authorization ──
    if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      ErrorLogger.warn('Unauthorized category delete attempt', { module: 'CategoryService', fn: 'deleteCategory', categoryId: categoryId });
      return false;
    }

    // ── Check if category is in use by products ──
    var inUse = false;
    if (typeof ProductService !== 'undefined') {
      var products = ProductService.getAllProducts();
      inUse = products.some(function (p) {
        return p._cat === cat.name || p.categoryId === categoryId;
      });
    }

    // ── Always soft-delete ──
    cat.isDeleted = true;
    cat.isActive = false;
    cat.updatedAt = new Date();
    _categoryCache.set(categoryId, cat);
    DBAdapter.write(_COLLECTION, categoryId, cat);

    // ── Audit Logging ──
    if (typeof AuditService !== 'undefined') {
      var user = (typeof AuthService !== 'undefined' && AuthService.getCurrentUser()) || null;
      AuditService.log(
        Schema.AUDIT_ACTIONS.CATEGORY_DELETED,
        'category',
        categoryId,
        { name: cat.name, isActive: cat.isActive },
        null,
        { categoryName: cat.name, inUse: inUse },
        user ? user.uid : null
      );
    }

    return true;
  }

  function restoreCategory(categoryId) {
    _ensureCache();
    var cat = _categoryCache.get(categoryId);
    if (!cat || !cat.isDeleted) return null;

    // ── Authorization ──
    if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      ErrorLogger.warn('Unauthorized category restore attempt', { module: 'CategoryService', fn: 'restoreCategory', categoryId: categoryId });
      return null;
    }

    // ── Restore ──
    cat.isDeleted = false;
    cat.isActive = true;
    cat.updatedAt = new Date();
    _categoryCache.set(categoryId, cat);
    DBAdapter.write(_COLLECTION, categoryId, cat);

    // ── Audit Logging ──
    if (typeof AuditService !== 'undefined') {
      var user = (typeof AuthService !== 'undefined' && AuthService.getCurrentUser()) || null;
      AuditService.log(
        Schema.AUDIT_ACTIONS.CATEGORY_RESTORED,
        'category',
        categoryId,
        { isDeleted: true, isActive: false },
        { name: cat.name, isActive: cat.isActive },
        { categoryName: cat.name },
        user ? user.uid : null
      );
    }

    return cat;
  }

  function activateCategory(categoryId) {
    _ensureCache();
    var cat = _categoryCache.get(categoryId);
    if (!cat) return null;

    if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      ErrorLogger.warn('Unauthorized category activate attempt', { module: 'CategoryService', fn: 'activateCategory', categoryId: categoryId });
      return null;
    }

    var wasActive = cat.isActive;
    cat.isActive = true;
    cat.updatedAt = new Date();
    _categoryCache.set(categoryId, cat);
    DBAdapter.write(_COLLECTION, categoryId, cat);

    if (!wasActive && typeof AuditService !== 'undefined') {
      var user = (typeof AuthService !== 'undefined' && AuthService.getCurrentUser()) || null;
      AuditService.log(
        Schema.AUDIT_ACTIONS.CATEGORY_ACTIVATED,
        'category',
        categoryId,
        { isActive: false },
        { isActive: true, name: cat.name },
        { categoryName: cat.name },
        user ? user.uid : null
      );
    }

    return cat;
  }

  function deactivateCategory(categoryId) {
    _ensureCache();
    var cat = _categoryCache.get(categoryId);
    if (!cat) return null;

    if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      ErrorLogger.warn('Unauthorized category deactivate attempt', { module: 'CategoryService', fn: 'deactivateCategory', categoryId: categoryId });
      return null;
    }

    var wasActive = cat.isActive;
    cat.isActive = false;
    cat.updatedAt = new Date();
    _categoryCache.set(categoryId, cat);
    DBAdapter.write(_COLLECTION, categoryId, cat);

    if (wasActive && typeof AuditService !== 'undefined') {
      var user = (typeof AuthService !== 'undefined' && AuthService.getCurrentUser()) || null;
      AuditService.log(
        Schema.AUDIT_ACTIONS.CATEGORY_DEACTIVATED,
        'category',
        categoryId,
        { isActive: true },
        { isActive: false, name: cat.name },
        { categoryName: cat.name },
        user ? user.uid : null
      );
    }

    return cat;
  }

  // ── PUBLIC API ────────────────────────────────────────────

  return {
    getCategory:        getCategory,
    getAllCategories:    getAllCategories,
    getCategoryNames:   getCategoryNames,
    createCategory:     createCategory,
    updateCategory:     updateCategory,
    deleteCategory:     deleteCategory,
    restoreCategory:    restoreCategory,
    activateCategory:   activateCategory,
    deactivateCategory: deactivateCategory
  };
})();
