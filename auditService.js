// ============================================================
//  AUDITSERVICE.JS  —  Audit Logging Service
//
//  Every important action creates a log entry.
//  Reports will later read these logs.
//
//  Forwards entries to LogManager for persistence.
//  AuditService remains generic — no entity-specific methods.
//
//  Log Types:
//    sale              — item added/removed from order
//    purchase          — purchase created/received
//    stock_movement    — inventory adjust/damage/transfer
//    price_change      — unit price updated
//    order_status      — order lifecycle change
//    user_action       — generic user action
//    product_created   — product created
//    product_updated   — product updated
//    product_deleted   — product soft-deleted
//    product_restored  — product restored
//    suggestion_approve — AI suggestion approved
//    suggestion_reject  — AI suggestion rejected
//
//  AI never writes logs directly.
//  AI creates Suggestion → user approves → audit log records it.
// ============================================================

const AuditService = (function () {
  var AUDIT_ACTIONS = Schema.AUDIT_ACTIONS;

  // ── LOGMANAGER REFERENCE ───────────────────────────────
  var _logManager = null;

  // ── LOG ───────────────────────────────────────────────

  function log(action, entityType, entityId, before, after, metadata, userId) {
    var entry = Schema.AuditLog({
      id: 'aud_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
      action: action,
      entityType: entityType || null,
      entityId: entityId || null,
      userId: userId || null,
      before: before || null,
      after: after || null,
      metadata: metadata || {}
    });

    // Forward to LogManager for persistence
    if (_logManager) {
      _logManager.storeAudit(entry);
    }

    return entry;
  }

  // ── CONVENIENCE LOGGERS ────────────────────────────────

  function logSale(orderId, item, action) {
    return log(
      AUDIT_ACTIONS.SALE,
      'order',
      orderId,
      null,
      { item: item },
      { action: action || 'added', productName: item.name, qty: item.qty, unit: item.unit, total: item.totalPrice }
    );
  }

  function logPurchase(purchaseId, data) {
    return log(
      AUDIT_ACTIONS.PURCHASE,
      'purchase',
      purchaseId,
      data.before || null,
      data.after || null,
      data.metadata || {}
    );
  }

  function logStockMovement(productId, movementType, before, after, metadata) {
    return log(
      AUDIT_ACTIONS.STOCK_MOVEMENT,
      'inventory',
      productId,
      before || null,
      after || null,
      { movementType: movementType, ...(metadata || {}) }
    );
  }

  function logPriceChange(productId, unitId, oldPrice, newPrice, productName) {
    return log(
      AUDIT_ACTIONS.PRICE_CHANGE,
      'product',
      productId,
      { unitPrice: oldPrice },
      { unitPrice: newPrice },
      { unitId: unitId, productName: productName }
    );
  }

  function logOrderStatus(orderId, oldStatus, newStatus, orderRef) {
    return log(
      AUDIT_ACTIONS.ORDER_STATUS,
      'order',
      orderId,
      { status: oldStatus },
      { status: newStatus },
      { orderRef: orderRef }
    );
  }

  function logUserAction(action, entityType, entityId, metadata) {
    return log(
      AUDIT_ACTIONS.USER_ACTION,
      entityType || null,
      entityId || null,
      null,
      null,
      metadata || {}
    );
  }

  // ── LOGMANAGER REGISTRATION ───────────────────────────

  function setLogManager(manager) {
    _logManager = manager;
  }

  // ── QUERY ─────────────────────────────────────────────

  function getLogs(filters) {
    if (_logManager) return _logManager.getAuditLogs(filters);

    // Fallback: empty array when LogManager unavailable
    return [];
  }

  function getLogsForEntity(entityType, entityId) {
    return getLogs({ entityType: entityType, entityId: entityId });
  }

  function getRecentLogs(limit) {
    if (_logManager) return _logManager.getRecentAuditLogs(limit);
    return [];
  }

  // ── PUBLIC API ────────────────────────────────────────
  return {
    log:              log,
    logSale:          logSale,
    logPurchase:      logPurchase,
    logStockMovement: logStockMovement,
    logPriceChange:   logPriceChange,
    logOrderStatus:   logOrderStatus,
    logUserAction:    logUserAction,
    setLogManager:    setLogManager,
    getLogs:          getLogs,
    getLogsForEntity: getLogsForEntity,
    getRecentLogs:    getRecentLogs,
  };
})();
