// ============================================================
//  PURCHASESTATUSSERVICE.JS  —  Purchase Status Service
//  Centralized service for validating and managing Purchase status transitions.
//
//  Status changes are business rules.
//  PurchaseService remains CRUD only.
//
//  Supported Statuses:
//    DRAFT → PENDING, ORDERED, CANCELLED
//    PENDING → APPROVED, ORDERED, CANCELLED
//    APPROVED → ORDERED, PARTIALLY_RECEIVED, RECEIVED, CANCELLED
//    ORDERED → PARTIALLY_RECEIVED, RECEIVED, CANCELLED
//    PARTIALLY_RECEIVED → RECEIVED
//    RECEIVED → (No further transitions)
//    CANCELLED → (No further transitions)
//
//  Public API:
//    getStatus(purchaseId)
//    updateStatus(purchaseId, newStatus, metadata)
//    canTransition(currentStatus, newStatus)
//    getAllowedTransitions(currentStatus)
//    isFinalStatus(status)
// ============================================================

const PurchaseStatusService = (function () {
  'use strict';

  // ── Status Constants ───────────────────────────────────

  var STATUS = Schema.PURCHASE_STATUS;

  // ── Allowed Transitions ────────────────────────────────

  var ALLOWED_TRANSITIONS = {};
  ALLOWED_TRANSITIONS[STATUS.DRAFT] = [STATUS.PENDING, STATUS.ORDERED, STATUS.CANCELLED];
  ALLOWED_TRANSITIONS[STATUS.PENDING] = [STATUS.APPROVED, STATUS.ORDERED, STATUS.CANCELLED];
  ALLOWED_TRANSITIONS[STATUS.APPROVED] = [STATUS.ORDERED, STATUS.PARTIALLY_RECEIVED, STATUS.RECEIVED, STATUS.CANCELLED];
  ALLOWED_TRANSITIONS[STATUS.ORDERED] = [STATUS.PARTIALLY_RECEIVED, STATUS.RECEIVED, STATUS.CANCELLED];
  ALLOWED_TRANSITIONS[STATUS.PARTIALLY_RECEIVED] = [STATUS.RECEIVED];
  ALLOWED_TRANSITIONS[STATUS.RECEIVED] = [];
  ALLOWED_TRANSITIONS[STATUS.CANCELLED] = [];

  // ── Final Statuses ─────────────────────────────────────

  var FINAL_STATUSES = [STATUS.RECEIVED, STATUS.CANCELLED];

  // ── Service Access ─────────────────────────────────────

  function _getPurchaseService() {
    return typeof PurchaseService !== 'undefined' ? PurchaseService : null;
  }

  function _getErrorLogger() {
    return typeof ErrorLogger !== 'undefined' ? ErrorLogger : null;
  }

  function _getAuditService() {
    return typeof AuditService !== 'undefined' ? AuditService : null;
  }

  // ── Helpers ───────────────────────────────────────────

  /**
   * Validate that a status is a valid purchase status.
   *
   * @param {string} status — Status to validate
   * @returns {boolean} True if valid
   */
  function _isValidStatus(status) {
    return status && ALLOWED_TRANSITIONS.hasOwnProperty(status);
  }

  // ── PUBLIC APIs ────────────────────────────────────────

  /**
   * Get the current status of a purchase.
   *
   * @param {string} purchaseId — Purchase ID
   * @returns {Object} {success, status, error}
   */
  function getStatus(purchaseId) {
    if (!purchaseId) {
      return {
        success: false,
        error: 'Purchase ID is required'
      };
    }

    var ps = _getPurchaseService();
    if (!ps) {
      return {
        success: false,
        error: 'PurchaseService not available'
      };
    }

    var purchase = ps.getPurchase(purchaseId);
    if (!purchase) {
      return {
        success: false,
        error: 'Purchase not found'
      };
    }

    return {
      success: true,
      status: purchase.status
    };
  }

  /**
   * Update the status of a purchase.
   * Validates the transition before applying.
   *
   * @param {string} purchaseId — Purchase ID
   * @param {string} newStatus — New status
   * @param {Object} [metadata] — Additional metadata for audit
   * @returns {Object} {success, purchase, previousStatus, newStatus, error}
   */
  function updateStatus(purchaseId, newStatus, metadata) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    if (!purchaseId) {
      return {
        success: false,
        error: 'Purchase ID is required'
      };
    }

    if (!newStatus) {
      return {
        success: false,
        error: 'New status is required'
      };
    }

    var ps = _getPurchaseService();
    if (!ps) {
      return {
        success: false,
        error: 'PurchaseService not available'
      };
    }

    var purchase = ps.getPurchase(purchaseId);
    if (!purchase) {
      return {
        success: false,
        error: 'Purchase not found'
      };
    }

    var currentStatus = purchase.status;

    // Validate new status is valid
    if (!_isValidStatus(newStatus)) {
      return {
        success: false,
        error: 'Invalid status: ' + newStatus
      };
    }

    // Validate transition is allowed
    var transitionCheck = canTransition(currentStatus, newStatus);
    if (!transitionCheck.valid) {
      return {
        success: false,
        error: transitionCheck.error
      };
    }

    // Build update data
    var updateData = {
      status: newStatus
    };

    // Add timestamp for specific transitions
    if (newStatus === STATUS.APPROVED) {
      updateData.approvedAt = new Date().toISOString();
      if (metadata && metadata.approvedBy) {
        updateData.approvedBy = metadata.approvedBy;
      }
    }

    if (newStatus === STATUS.RECEIVED) {
      updateData.receivedDate = new Date().toISOString();
    }

    // Persist
    var updated = ps.updatePurchase(purchaseId, updateData);
    if (!updated) {
      return {
        success: false,
        error: 'Failed to update purchase status'
      };
    }

    return {
      success: true,
      purchase: updated,
      previousStatus: currentStatus,
      newStatus: newStatus
    };
  }

  /**
   * Check if a status transition is valid.
   *
   * @param {string} currentStatus — Current status
   * @param {string} newStatus — Desired new status
   * @returns {Object} {valid, allowed, error}
   */
  function canTransition(currentStatus, newStatus) {
    // Validate current status
    if (!_isValidStatus(currentStatus)) {
      return {
        valid: false,
        allowed: false,
        error: 'Invalid current status: ' + currentStatus
      };
    }

    // Validate new status
    if (!_isValidStatus(newStatus)) {
      return {
        valid: false,
        allowed: false,
        error: 'Invalid new status: ' + newStatus
      };
    }

    // Check if transition is allowed
    var allowed = ALLOWED_TRANSITIONS[currentStatus];
    if (!allowed || allowed.indexOf(newStatus) === -1) {
      return {
        valid: true,
        allowed: false,
        error: 'Cannot transition from ' + currentStatus + ' to ' + newStatus
      };
    }

    return {
      valid: true,
      allowed: true
    };
  }

  /**
   * Get all allowed transitions from a given status.
   *
   * @param {string} currentStatus — Current status
   * @returns {Object} {success, transitions, error}
   */
  function getAllowedTransitions(currentStatus) {
    if (!_isValidStatus(currentStatus)) {
      return {
        success: false,
        error: 'Invalid status: ' + currentStatus
      };
    }

    return {
      success: true,
      transitions: ALLOWED_TRANSITIONS[currentStatus] || []
    };
  }

  /**
   * Check if a status is a final status (no further transitions).
   *
   * @param {string} status — Status to check
   * @returns {boolean} True if final status
   */
  function isFinalStatus(status) {
    return FINAL_STATUSES.indexOf(status) !== -1;
  }

  // ── Public API ────────────────────────────────────────

  return {
    getStatus: getStatus,
    updateStatus: updateStatus,
    canTransition: canTransition,
    getAllowedTransitions: getAllowedTransitions,
    isFinalStatus: isFinalStatus
  };
})();
