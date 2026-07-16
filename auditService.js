// ============================================================
//  AUDITSERVICE.JS  —  Audit Logging Service (DORMANT)
//
//  Every important action creates a log entry.
//  Reports will later read these logs.
//
//  Log Types:
//    sale              — item added/removed from order
//    purchase          — purchase created/received
//    stock_movement    — inventory adjust/damage/transfer
//    price_change      — unit price updated
//    order_status      — order lifecycle change
//    user_action       — generic user action
//    suggestion_approve — AI suggestion approved
//    suggestion_reject  — AI suggestion rejected
//
//  AI never writes logs directly.
//  AI creates Suggestion → user approves → audit log records it.
// ============================================================

const AuditService = (function () {
  const COLLECTION = 'auditLogs';

  // ── LOG ───────────────────────────────────────────────

  function log(action, entityType, entityId, before, after, metadata, userId) {
    const entry = Schema.AuditLog({
      id: 'aud_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
      action: action,
      entityType: entityType || null,
      entityId: entityId || null,
      userId: userId || null,
      before: before || null,
      after: after || null,
      metadata: metadata || {}
    });

    DBAdapter.write(COLLECTION, entry.id, entry);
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

  // ── QUERY ─────────────────────────────────────────────

  function getLogs(filters) {
    filters = filters || {};
    const where = [];
    if (filters.action) {
      where.push(['action', '==', filters.action]);
    }
    if (filters.entityType) {
      where.push(['entityType', '==', filters.entityType]);
    }
    if (filters.entityId) {
      where.push(['entityId', '==', filters.entityId]);
    }
    return DBAdapter.query(COLLECTION, {
      where: where,
      orderBy: ['createdAt', 'desc']
    });
  }

  function getLogsForEntity(entityType, entityId) {
    return DBAdapter.query(COLLECTION, {
      where: [
        ['entityType', '==', entityType],
        ['entityId', '==', entityId]
      ],
      orderBy: ['createdAt', 'desc']
    });
  }

  function getRecentLogs(limit) {
    const results = DBAdapter.query(COLLECTION, {
      orderBy: ['createdAt', 'desc']
    });
    return limit ? results.slice(0, limit) : results;
  }

  // ── PUBLIC API ────────────────────────────────────────
  return {
    log,
    logSale,
    logPurchase,
    logStockMovement,
    logPriceChange,
    logOrderStatus,
    logUserAction,
    getLogs,
    getLogsForEntity,
    getRecentLogs,
  };
})();
