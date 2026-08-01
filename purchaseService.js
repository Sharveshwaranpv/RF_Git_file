// ============================================================
//  PURCHASESERVICE.JS  —  Purchase CRUD Service
//  Purchase represents one purchase transaction from one supplier.
//
//  This service is the single gateway for Purchase data access.
//  Business operations (approval, receipt, totals) belong to
//  future dedicated services.
//
//  Public API:
//    createPurchase(data)
//    getPurchase(purchaseId)
//    updatePurchase(purchaseId, data)
//    deletePurchase(purchaseId)
//    purchaseExists(purchaseId)
//    getAll()
// ============================================================

const PurchaseService = (function () {
  'use strict';

  var COLLECTION = 'purchases';

  // ── Service Access ─────────────────────────────────────

  function _getValidationService() {
    return typeof ValidationService !== 'undefined' ? ValidationService : null;
  }

  function _getSanitizationService() {
    return typeof SanitizationService !== 'undefined' ? SanitizationService : null;
  }

  function _getAuthService() {
    return typeof AuthService !== 'undefined' ? AuthService : null;
  }

  function _getAuditService() {
    return typeof AuditService !== 'undefined' ? AuditService : null;
  }

  function _getErrorLogger() {
    return typeof ErrorLogger !== 'undefined' ? ErrorLogger : null;
  }

  function _getLogManager() {
    return typeof LogManager !== 'undefined' ? LogManager : null;
  }

  // ── Helpers ───────────────────────────────────────────

  function _generateId() {
    return 'pur_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
  }

  function _timestamp() {
    return new Date().toISOString();
  }

  // ── Validation ────────────────────────────────────────

  /**
   * Validate purchase data for creation.
   *
   * @param {Object} data — Purchase data
   * @returns {Object} Validation result {valid, errors}
   */
  function _validateCreate(data) {
    var vs = _getValidationService();
    if (!vs) return { valid: true, errors: [] };

    return vs.merge([
      vs.required(data, 'data'),
      vs.required(data.supplierId, 'supplierId')
    ]);
  }

  /**
   * Validate purchase data for update.
   *
   * @param {Object} data — Update data
   * @returns {Object} Validation result {valid, errors}
   */
  function _validateUpdate(data) {
    var vs = _getValidationService();
    if (!vs) return { valid: true, errors: [] };

    var checks = [];
    if (data.supplierId !== undefined) {
      checks.push(vs.required(data.supplierId, 'supplierId'));
    }
    if (data.status !== undefined) {
      checks.push(vs.required(data.status, 'status'));
    }
    if (data.subtotal !== undefined) {
      checks.push(vs.nonNegative(data.subtotal, 'subtotal'));
    }
    if (data.discountAmount !== undefined) {
      checks.push(vs.nonNegative(data.discountAmount, 'discountAmount'));
    }
    if (data.taxAmount !== undefined) {
      checks.push(vs.nonNegative(data.taxAmount, 'taxAmount'));
    }
    if (data.shippingAmount !== undefined) {
      checks.push(vs.nonNegative(data.shippingAmount, 'shippingAmount'));
    }
    if (data.otherCharges !== undefined) {
      checks.push(vs.nonNegative(data.otherCharges, 'otherCharges'));
    }
    if (data.grandTotal !== undefined) {
      checks.push(vs.nonNegative(data.grandTotal, 'grandTotal'));
    }

    return checks.length > 0 ? vs.merge(checks) : { valid: true, errors: [] };
  }

  // ── Sanitization ──────────────────────────────────────

  /**
   * Sanitize purchase data.
   *
   * @param {Object} data — Raw purchase data
   * @returns {Object} Sanitized data
   */
  function _sanitize(data) {
    var ss = _getSanitizationService();
    if (!ss) return data;

    var sanitized = {};

    if (data.id !== undefined) sanitized.id = ss.trim(data.id);
    if (data.purchaseNumber !== undefined) sanitized.purchaseNumber = ss.trim(data.purchaseNumber);
    if (data.supplierId !== undefined) sanitized.supplierId = ss.trim(data.supplierId);
    if (data.status !== undefined) sanitized.status = ss.trim(data.status);
    if (data.purchaseDate !== undefined) sanitized.purchaseDate = data.purchaseDate;
    if (data.expectedDeliveryDate !== undefined) sanitized.expectedDeliveryDate = data.expectedDeliveryDate;
    if (data.receivedDate !== undefined) sanitized.receivedDate = data.receivedDate;
    if (data.subtotal !== undefined) sanitized.subtotal = ss.toNumber(data.subtotal);
    if (data.discountAmount !== undefined) sanitized.discountAmount = ss.toNumber(data.discountAmount);
    if (data.taxAmount !== undefined) sanitized.taxAmount = ss.toNumber(data.taxAmount);
    if (data.shippingAmount !== undefined) sanitized.shippingAmount = ss.toNumber(data.shippingAmount);
    if (data.otherCharges !== undefined) sanitized.otherCharges = ss.toNumber(data.otherCharges);
    if (data.grandTotal !== undefined) sanitized.grandTotal = ss.toNumber(data.grandTotal);
    if (data.notes !== undefined) sanitized.notes = ss.trim(data.notes);
    if (data.createdBy !== undefined) sanitized.createdBy = ss.trim(data.createdBy);
    if (data.approvedBy !== undefined) sanitized.approvedBy = ss.trim(data.approvedBy);
    if (data.approvedAt !== undefined) sanitized.approvedAt = data.approvedAt;

    return sanitized;
  }

  // ── Audit ─────────────────────────────────────────────

  /**
   * Log an audit entry for purchase operations.
   *
   * @param {string} action — Audit action
   * @param {string} purchaseId — Purchase ID
   * @param {Object} before — Previous state
   * @param {Object} after — New state
   * @param {Object} metadata — Additional metadata
   */
  function _audit(action, purchaseId, before, after, metadata) {
    var audit = _getAuditService();
    if (audit) {
      audit.log(action, 'purchase', purchaseId, before, after, metadata);
    }
  }

  // ── CREATE ────────────────────────────────────────────

  /**
   * Create a new Purchase record.
   *
   * @param {Object} data — Purchase data (supplierId required)
   * @returns {Object|null} Created purchase or null
   */
  function createPurchase(data) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    // Validate
    var validation = _validateCreate(data);
    if (!validation.valid) {
      var el = _getErrorLogger();
      if (el) el.warning('Purchase validation failed', { module: 'PurchaseService', errors: validation.errors });
      return null;
    }

    // Sanitize
    var sanitized = _sanitize(data);

    // Create purchase
    var purchase = Schema.Purchase({
      id: sanitized.id || _generateId(),
      purchaseNumber: sanitized.purchaseNumber || null,
      supplierId: sanitized.supplierId,
      status: sanitized.status || 'draft',
      purchaseDate: sanitized.purchaseDate || _timestamp(),
      expectedDeliveryDate: sanitized.expectedDeliveryDate || null,
      receivedDate: sanitized.receivedDate || null,
      subtotal: sanitized.subtotal || 0,
      discountAmount: sanitized.discountAmount || 0,
      taxAmount: sanitized.taxAmount || 0,
      shippingAmount: sanitized.shippingAmount || 0,
      otherCharges: sanitized.otherCharges || 0,
      grandTotal: sanitized.grandTotal || 0,
      notes: sanitized.notes || '',
      createdBy: sanitized.createdBy || null,
      approvedBy: sanitized.approvedBy || null,
      approvedAt: sanitized.approvedAt || null
    });

    // Persist
    var created = DBAdapter.write(COLLECTION, purchase.id, purchase);

    // Audit
    _audit('purchase_created', purchase.id, null, purchase);

    return created;
  }

  // ── GET ───────────────────────────────────────────────

  /**
   * Get a purchase by ID.
   *
   * @param {string} purchaseId — Purchase ID
   * @returns {Object|null} Purchase record or null
   */
  function getPurchase(purchaseId) {
    if (!purchaseId) return null;

    var results = DBAdapter.query(COLLECTION, {
      where: [['id', '==', purchaseId]]
    });

    return results[0] || null;
  }

  /**
   * Get a purchase by its purchase number (e.g. 'PO-2026-0002').
   * Falls back to matching the purchase ID.
   *
   * @param {string} purchaseNumber — Purchase number
   * @returns {Object|null} Purchase record or null
   */
  function getPurchaseByNumber(purchaseNumber) {
    if (!purchaseNumber) return null;

    var results = DBAdapter.query(COLLECTION, {
      where: [['purchaseNumber', '==', purchaseNumber]]
    });

    if (results.length > 0) return results[0];
    return getPurchase(purchaseNumber);
  }

  /**
   * Get all purchases.
   *
   * @returns {Array<Object>} All purchase records
   */
  function getAll() {
    return DBAdapter.query(COLLECTION, {});
  }

  // ── UPDATE ────────────────────────────────────────────

  /**
   * Update an existing Purchase record.
   *
   * @param {string} purchaseId — Purchase ID
   * @param {Object} data — Fields to update
   * @returns {Object|null} Updated purchase or null
   */
  function updatePurchase(purchaseId, data) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    if (!purchaseId || !data) return null;

    // Get existing
    var existing = getPurchase(purchaseId);
    if (!existing) {
      var el = _getErrorLogger();
      if (el) el.warning('Purchase not found for update', { module: 'PurchaseService', purchaseId: purchaseId });
      return null;
    }

    // Validate
    var validation = _validateUpdate(data);
    if (!validation.valid) {
      var el2 = _getErrorLogger();
      if (el2) el2.warning('Purchase update validation failed', { module: 'PurchaseService', errors: validation.errors });
      return null;
    }

    // Sanitize
    var sanitized = _sanitize(data);

    // Apply updates
    var updated = Object.assign({}, existing, sanitized, {
      updatedAt: _timestamp()
    });

    // Persist
    var persisted = DBAdapter.write(COLLECTION, purchaseId, updated);

    // Audit
    _audit('purchase_updated', purchaseId, existing, persisted);

    return persisted;
  }

  // ── DELETE (soft) ─────────────────────────────────────

  /**
   * Soft delete a Purchase record.
   * Sets status to 'cancelled' and updatedAt timestamp.
   *
   * @param {string} purchaseId — Purchase ID
   * @returns {Object|null} Updated purchase or null
   */
  function deletePurchase(purchaseId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    if (!purchaseId) return null;

    // Get existing
    var existing = getPurchase(purchaseId);
    if (!existing) return null;

    // Soft delete
    var updated = Object.assign({}, existing, {
      status: 'cancelled',
      updatedAt: _timestamp()
    });

    // Persist
    var persisted = DBAdapter.write(COLLECTION, purchaseId, updated);

    // Audit
    _audit('purchase_deleted', purchaseId, existing, persisted);

    return persisted;
  }

  // ── EXISTS ────────────────────────────────────────────

  /**
   * Check if a purchase exists.
   *
   * @param {string} purchaseId — Purchase ID
   * @returns {boolean} True if exists
   */
  function purchaseExists(purchaseId) {
    return getPurchase(purchaseId) !== null;
  }

  // ── Public API ────────────────────────────────────────

  return {
    createPurchase: createPurchase,
    getPurchase: getPurchase,
    getPurchaseByNumber: getPurchaseByNumber,
    updatePurchase: updatePurchase,
    deletePurchase: deletePurchase,
    purchaseExists: purchaseExists,
    getAll: getAll
  };
})();
