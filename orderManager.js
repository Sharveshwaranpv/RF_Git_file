// ============================================================
//  ORDERMANAGER.JS  —  Order State & Business Logic (Phase 2.0)
//  Added: Reference Numbers, Completed History, Trash Bin,
//         Order Lifecycle, History Filters, Future Compatibility
//  Single source of truth for all order operations.
//  No DOM manipulation here — pure data layer.
//
//  Future Pipeline (Priority 8):
//    Quotation → Pending → Picking → Invoiced → Completed → Returned → History
//    cycleStatus() currently walks: pending → picking → completed
//    Other states are available via setStatus() for future modules.
// ============================================================

const OrderManager = (function () {
  let orders = [];           // active orders (pending + picking)
  let completedOrders = [];  // completed history
  let trashOrders = [];      // trash bin (auto-delete after 3 days)
  let currentOrderId = null; // order being actively edited
  let nextId = 1;
  let nextRefSeq = 1;        // next reference number sequence
  const undoHistory = {};    // orderId → [{items, timestamp}] — undo snapshots
  const MAX_UNDO = 50;

  // Read-only (DEMO) users must never be able to mutate order state,
  // even through direct service calls from DevTools.
  function _canWrite() {
    return typeof AuthService === 'undefined' ||
      typeof AuthService.canWrite !== 'function' ||
      AuthService.canWrite();
  }

  function _pushSnapshot(orderId) {
    const order = getOrder(orderId);
    if (!order) return;
    if (!undoHistory[orderId]) undoHistory[orderId] = [];
    undoHistory[orderId].push({
      items: JSON.parse(JSON.stringify(order.items)),
      timestamp: Date.now()
    });
    if (undoHistory[orderId].length > MAX_UNDO) {
      undoHistory[orderId].shift();
    }
  }

  function _cloneItems(orderId) {
    const order = getOrder(orderId);
    if (!order) return null;
    return JSON.parse(JSON.stringify(order.items));
  }

  function undo(orderId) {
    if (!_canWrite()) return false;
    const order = getActiveOrder(orderId);
    if (!order) return false;
    const stack = undoHistory[orderId];
    if (!stack || stack.length === 0) return false;
    const snapshot = stack.pop();
    order.items = snapshot.items;
    return true;
  }

  function canUndo(orderId) {
    const stack = undoHistory[orderId];
    return !!(stack && stack.length > 0);
  }

  function clearUndo(orderId) {
    if (orderId !== undefined) {
      delete undoHistory[orderId];
    } else {
      Object.keys(undoHistory).forEach(k => delete undoHistory[k]);
    }
  }

  // Future pipeline: Quotation → Pending → Picking → Invoiced → Completed → Returned
  // cycleStatus() walks the active flow: pending → picking → completed
  // Other states are for explicit use by future modules.

  const STATUS = {
    QUOTATION: { value: 'quotation', label: 'Quotation', color: '#7C3AED', bg: '#F5F3FF' },
    PENDING:   { value: 'pending',   label: 'Pending',   color: '#DC2626', bg: '#FEF2F2' },
    PICKING:   { value: 'picking',   label: 'Picking',   color: '#D97706', bg: '#FFFBEB' },
    INVOICED:  { value: 'invoiced',  label: 'Invoiced',  color: '#2563EB', bg: '#EFF6FF' },
    COMPLETED: { value: 'completed', label: 'Completed', color: '#16A34A', bg: '#F0FDF4' },
    RETURNED:  { value: 'returned',  label: 'Returned',  color: '#9333EA', bg: '#FAF5FF' },
    CANCELLED: { value: 'cancelled', label: 'Cancelled', color: '#6B7280', bg: '#F9FAFB' },
  };

  // Excel-style alphabetical sequence: 1..999, A1..A999, B1..B999, ... Z999, AA1..AA999, ...
  function numToExcelAlpha(n) {
    n -= 1; // 1-based to 0-based
    let result = "";
    while (n >= 0) {
      result = String.fromCharCode(n % 26 + 65) + result;
      n = Math.floor(n / 26) - 1;
    }
    return result;
  }

  function generateRefNumber(seq) {
    if (seq <= 999) return String(seq);
    const cycle = Math.floor((seq - 1) / 999);
    const num = ((seq - 1) % 999) + 1;
    const prefix = numToExcelAlpha(cycle);
    return prefix + num;
  }

  function init(savedData) {
    const data = savedData || {};
    orders = data.orders || [];
    completedOrders = data.completedOrders || [];
    trashOrders = data.trashOrders || [];

    // Sanitize order items (set default units/pricing/grade if missing)
    const sanitizeItems = (orderList) => {
      for (const order of orderList) {
        if (!order.items) order.items = [];
        for (const item of order.items) {
          if (!item.unit) {
            item.unit = 'piece';
            item.unitLabel = 'Piece';
          }
          if (item.grade === undefined) {
            item.grade = null;
          }
          if (item.unitPrice === undefined || item.unitPrice === null) {
            const calc = ProductService.calculateLineItem(item.productId, item.qty, item.unit);
            if (calc) {
              item.unitPrice = calc.unitPrice;
              item.totalPrice = calc.totalPrice;
            } else {
              item.unitPrice = 0;
              item.totalPrice = 0;
            }
          }
        }
      }
    };

    sanitizeItems(orders);
    sanitizeItems(completedOrders);
    sanitizeItems(trashOrders);

    // Ensure future fields exist on all orders (backward compat)
    const ensureFields = (list) => {
      for (const o of list) {
        if (!o.type) o.type = 'order';
        if (o.invoiceNumber === undefined) o.invoiceNumber = null;
        if (o.returnOf === undefined) o.returnOf = null;
        if (o.returnReason === undefined) o.returnReason = null;
        if (o.returnedAt === undefined) o.returnedAt = null;
        if (o.cancelledAt === undefined) o.cancelledAt = null;
      }
    };
    ensureFields(orders);
    ensureFields(completedOrders);
    ensureFields(trashOrders);

    // Compute nextId from all collections
    const allIds = [
      ...orders.map(o => o.id),
      ...completedOrders.map(o => o.id),
      ...trashOrders.map(o => o.id)
    ];
    if (allIds.length > 0) {
      nextId = Math.max(...allIds) + 1;
    }

    // Compute nextRefSeq from all collections
    const allRefs = [
      ...orders.map(o => o.refSeq),
      ...completedOrders.map(o => o.refSeq),
      ...trashOrders.map(o => o.refSeq)
    ].filter(Boolean);
    if (allRefs.length > 0) {
      nextRefSeq = Math.max(...allRefs) + 1;
    }

    // Auto-expire trash older than 3 days
    _expireTrash();

    // Clear undo history (snapshots not persisted)
    Object.keys(undoHistory).forEach(k => delete undoHistory[k]);
  }

  function _expireTrash() {
    if (!_canWrite()) return;
    const cutoff = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    trashOrders = trashOrders.filter(o => {
      const deletedAt = new Date(o.deletedAt || o.createdAt);
      return deletedAt >= cutoff;
    });
  }

  function getNextRefNumber() {
    return generateRefNumber(nextRefSeq);
  }

  function consumeRefNumber() {
    if (!_canWrite()) return null;
    const ref = generateRefNumber(nextRefSeq);
    nextRefSeq++;
    return ref;
  }


  function createOrder({ customerName = '', phone = '', notes = '', type = 'order' }) {
    if (!_canWrite()) return null;
    const ref = consumeRefNumber();
    const order = {
      id: nextId++,
      ref: ref,
      refSeq: nextRefSeq - 1,
      customerName: customerName.trim(),
      phone: phone.trim(),
      notes: notes.trim(),
      type: type,               // 'order' | 'quotation' | 'return'
      status: STATUS.PENDING.value,
      createdAt: new Date(),
      completedAt: null,
      deletedAt: null,
      // Future fields (Priority 8 — leave room now)
      invoiceNumber: null,
      returnOf: null,            // orderId this return references
      returnReason: null,
      returnedAt: null,
      cancelledAt: null,
      items: []
    };
    orders.unshift(order);
    currentOrderId = order.id;
    return order;
  }

  function getOrder(id) {
    // Search active, completed, and trash
    return orders.find(o => o.id === id)
      || completedOrders.find(o => o.id === id)
      || trashOrders.find(o => o.id === id)
      || null;
  }

  function getActiveOrder(id) {
    return orders.find(o => o.id === id) || null;
  }

  function getCurrentOrder() {
    return currentOrderId ? getOrder(currentOrderId) : null;
  }

  function setCurrentOrder(id) {
    currentOrderId = id;
  }

  function getAllOrders() {
    // Active orders only (pending + picking)
    return [...orders].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  function getCompletedOrders(filters = {}) {
    let result = [...completedOrders];

    // Date filter
    if (filters.dateRange) {
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);
      const weekStart = new Date(today); weekStart.setDate(weekStart.getDate() - weekStart.getDay());
      const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);

      result = result.filter(o => {
        const d = new Date(o.completedAt || o.createdAt);
        switch (filters.dateRange) {
          case 'today': return d >= today;
          case 'yesterday': return d >= yesterday && d < today;
          case 'thisWeek': return d >= weekStart;
          case 'thisMonth': return d >= monthStart;
          case 'custom':
            if (filters.dateFrom && filters.dateTo) {
              return d >= new Date(filters.dateFrom) && d <= new Date(filters.dateTo);
            }
            return true;
          default: return true;
        }
      });
    }

    // Search filter
    if (filters.query) {
      const q = filters.query.toLowerCase().trim();
      result = result.filter(o => {
        const haystack = [
          o.customerName || '',
          o.ref || '',
          String(o.id),
          o.phone || '',
          ...(o.items || []).map(i => i.name)
        ].join(' ').toLowerCase();
        return haystack.includes(q);
      });
    }

    // Sort
    if (filters.sort === 'oldest') {
      result.sort((a, b) => new Date(a.completedAt || a.createdAt) - new Date(b.completedAt || b.createdAt));
    } else {
      result.sort((a, b) => new Date(b.completedAt || b.createdAt) - new Date(a.completedAt || a.createdAt));
    }

    return result;
  }

  function getTrashOrders() {
    _expireTrash();
    return [...trashOrders].sort((a, b) => new Date(b.deletedAt) - new Date(a.deletedAt));
  }

  function updateOrder(id, updates) {
    if (!_canWrite()) return null;
    const order = getOrder(id);
    if (!order) return null;
    Object.assign(order, updates);
    return order;
  }

  // Active flow: pending → picking → completed (what cycleStatus walks)
  // Full pipeline: quotation → pending → picking → invoiced → completed → returned
  // Other transitions use setStatus() directly.

  // ── Strict Sales Stock Control (Phase 34B) ──────────────────
  // On completion, requested quantities are validated against each
  // product's live currentStock (the value the Inventory dashboard
  // reads). A shortage blocks the whole completion; a successful
  // completion deducts every line all-or-nothing and never allows a
  // negative balance. ProductService owns persistence (local + Firestore).

  function _resolveStockProduct(productId) {
    if (typeof ProductService === 'undefined' || typeof ProductService.getProduct !== 'function') return null;
    try { return ProductService.getProduct(productId) || null; } catch (e) { return null; }
  }

  function _availableStock(product) {
    if (!product) return 0;
    const n = Number(product.currentStock);
    return Number.isFinite(n) ? n : 0;
  }

  // Merge the order's lines per resolved product (an order may list the
  // same product across units/grades; the shortage must consider the total).
  function _aggregateRequestedByProduct(order) {
    const map = {};
    const lines = [];
    const items = (order && order.items) ? order.items : [];
    items.forEach(function (item) {
      const qty = Number(item && item.qty);
      if (!Number.isFinite(qty) || qty <= 0) return;
      const product = _resolveStockProduct(item.productId);
      const key = product ? product.id : ('unknown:' + String(item.productId));
      if (!map[key]) {
        map[key] = { productId: key, product: product, name: (product && product.name) || (item.name || 'Unknown product'), qty: 0 };
        lines.push(map[key]);
      }
      map[key].qty += qty;
    });
    return lines;
  }

  // Read-only check used by the UI to warn before attempting completion.
  function validateStockForCompletion(orderId) {
    const order = getOrder(orderId);
    if (!order) return { ok: false, orderId: orderId, shortages: [], error: 'order_not_found' };
    const shortages = [];
    _aggregateRequestedByProduct(order).forEach(function (line) {
      const available = _availableStock(line.product);
      if (!line.product || available < line.qty) {
        shortages.push({ productId: line.productId, name: line.name, requested: line.qty, available: available });
      }
    });
    return { ok: shortages.length === 0, orderId: order.id, shortages: shortages };
  }

  // Phase 34C: reject an over-draw as soon as the product is added to the
  // order, so the user sees the warning immediately instead of at completion.
  // Mirrors the completion-time aggregate: the quantity being added PLUS what
  // this order already commits for the same canonical product must not exceed
  // the product's live currentStock. currentStock is NEVER mutated here (only
  // a successful completion deducts). When a block is returned, the shortage's
  // `available` reports the REMAINING quantity left for this order
  // (max(0, currentStock - committed)), not the raw stock.
  function validateStockForAddItem(orderId, product, qty) {
    const order = getOrder(orderId);
    const qtyNum = Number(qty);
    if (!order || !Number.isFinite(qtyNum) || qtyNum <= 0) {
      return { ok: true, orderId: orderId, shortages: [], reason: 'not_applicable' };
    }
    const resolved = _resolveStockProduct(product && product.id);
    if (!resolved) {
      return { ok: true, orderId: orderId, shortages: [], reason: 'unresolved' };
    }
    let committed = 0;
    (order.items || []).forEach(function (item) {
      const p = _resolveStockProduct(item.productId);
      if (p && p.id === resolved.id) {
        const q = Number(item && item.qty);
        if (Number.isFinite(q) && q > 0) committed += q;
      }
    });
    const available = _availableStock(resolved);
    const remainingAvailable = Math.max(0, available - committed);
    const totalRequested = committed + qtyNum;
    if (totalRequested > available) {
      return {
        ok: false,
        orderId: order.id,
        shortages: [{
          productId: resolved.id,
          name: resolved.name || (product && product.name) || 'Product',
          requested: qtyNum,
          committed: committed,
          totalRequested: totalRequested,
          available: remainingAvailable
        }]
      };
    }
    return { ok: true, orderId: order.id, shortages: [], available: remainingAvailable };
  }

  function _revertAppliedStock(applied) {
    if (typeof ProductService === 'undefined' || typeof ProductService.adjustCurrentStock !== 'function') return;
    applied.forEach(function (entry) {
      try { ProductService.adjustCurrentStock(entry.productId, entry.qty); } catch (e) { /* best effort */ }
    });
  }

  // Validate + deduct every line atomically. Returns {ok, shortages}.
  function _applyStockForCompletion(order) {
    const lines = _aggregateRequestedByProduct(order);
    const applied = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const available = _availableStock(line.product);
      const shortage = { productId: line.productId, name: line.name, requested: line.qty, available: available };
      if (!line.product || available < line.qty) {
        _revertAppliedStock(applied);
        return { ok: false, shortages: [shortage] };
      }
      const updated = (typeof ProductService !== 'undefined' && typeof ProductService.adjustCurrentStock === 'function')
        ? ProductService.adjustCurrentStock(line.product.id, -line.qty)
        : null;
      if (!updated) {
        _revertAppliedStock(applied);
        return { ok: false, shortages: [shortage] };
      }
      applied.push({ productId: line.product.id, qty: line.qty });
    }
    return { ok: true, shortages: [] };
  }

  function cycleStatus(id) {
    if (!_canWrite()) return null;
    const order = getActiveOrder(id);
    if (!order) return null;

    // Active flow cycle (current UI behavior)
    const activeSeq = [STATUS.PENDING.value, STATUS.PICKING.value, STATUS.COMPLETED.value];
    const idx = activeSeq.indexOf(order.status);

    let newStatus;
    if (idx !== -1) {
      // Within active flow — cycle normally
      newStatus = activeSeq[(idx + 1) % activeSeq.length];
    } else {
      // In an external state (quotation/invoiced/etc) — jump into active flow
      newStatus = STATUS.PENDING.value;
    }

    if (newStatus === STATUS.COMPLETED.value && !_applyStockForCompletion(order).ok) {
      return null;
    }

    const oldStatus = order.status;
    order.status = newStatus;

    // Audit log
    if (typeof AuditService !== 'undefined') {
      AuditService.logOrderStatus(id, oldStatus, newStatus, order.ref);
    }

    // If completed, move to history
    if (newStatus === STATUS.COMPLETED.value) {
      order.completedAt = new Date();

      // Update ProductStats (behavior memory)
      if (typeof ProductStatsService !== 'undefined') {
        ProductStatsService.updateFromCompletedOrder(order);
      }

      const idx2 = orders.findIndex(o => o.id === id);
      if (idx2 !== -1) {
        completedOrders.unshift(orders[idx2]);
        orders.splice(idx2, 1);
      }
    }

    return newStatus;
  }

  function setStatus(id, statusValue) {
    if (!_canWrite()) return false;
    // Search in active, completed, and trash
    let order = getActiveOrder(id);
    let fromCompleted = false;

    if (!order) {
      const cidx = completedOrders.findIndex(o => o.id === id);
      if (cidx !== -1) {
        order = completedOrders[cidx];
        fromCompleted = true;
      }
    }

    if (!order) return false;

    // Strict stock control: only deduct on the transition INTO completed,
    // so re-setting an already-completed order never deducts twice.
    const enteringCompletion = statusValue === STATUS.COMPLETED.value && order.status !== STATUS.COMPLETED.value;
    if (enteringCompletion && !_applyStockForCompletion(order).ok) {
      return false;
    }

    order.status = statusValue;

    // Handle special timestamp fields
    if (statusValue === STATUS.COMPLETED.value) {
      order.completedAt = new Date();
      // Update ProductStats (behavior memory)
      if (typeof ProductStatsService !== 'undefined') {
        ProductStatsService.updateFromCompletedOrder(order);
      }
    } else if (statusValue === STATUS.RETURNED.value) {
      order.returnedAt = new Date();
    } else if (statusValue === STATUS.CANCELLED.value) {
      order.cancelledAt = new Date();
    }

    // Move between active ↔ history based on status
    const activeStatuses = [STATUS.PENDING.value, STATUS.PICKING.value, STATUS.QUOTATION.value, STATUS.INVOICED.value];
    const historyStatuses = [STATUS.COMPLETED.value, STATUS.RETURNED.value, STATUS.CANCELLED.value];

    if (historyStatuses.includes(statusValue) && !fromCompleted) {
      // Move from active to history
      const idx = orders.findIndex(o => o.id === id);
      if (idx !== -1) {
        completedOrders.unshift(orders[idx]);
        orders.splice(idx, 1);
      }
    } else if (activeStatuses.includes(statusValue) && fromCompleted) {
      // Move from history back to active
      order.completedAt = null;
      order.returnedAt = null;
      order.cancelledAt = null;
      const cidx = completedOrders.findIndex(o => o.id === id);
      if (cidx !== -1) {
        orders.unshift(completedOrders[cidx]);
        completedOrders.splice(cidx, 1);
      }
    }

    return true;
  }

  // Creates a return order linked to the original.

  function createReturnOrder(originalOrderId, { reason = '', items = [] } = {}) {
    if (!_canWrite()) return null;
    const original = getOrder(originalOrderId);
    if (!original) return null;

    const ret = createOrder({
      customerName: original.customerName,
      phone: original.phone,
      notes: reason || 'Return of order #' + original.ref,
      type: 'return'
    });

    ret.type = 'return';
    ret.returnOf = originalOrderId;
    ret.returnReason = reason;
    ret.status = STATUS.RETURNED.value;
    ret.returnedAt = new Date();

    // Copy specified items (or all items if none specified)
    const returnItems = items.length > 0 ? items : original.items;
    for (const item of returnItems) {
      const returnQty = item.returnedQty || item.qty;
      ret.items.push({
        ...item,
        qty: returnQty,
        totalPrice: returnQty * (item.unitPrice || 0),
        returnedQty: returnQty,
        returnReason: item.returnReason || reason || null
      });
    }

    // Move to history
    const idx = orders.findIndex(o => o.id === ret.id);
    if (idx !== -1) {
      completedOrders.unshift(orders[idx]);
      orders.splice(idx, 1);
    }

    return ret;
  }

  function getStatusConfig(statusValue) {
    return Object.values(STATUS).find(s => s.value === statusValue) || STATUS.PENDING;
  }


  function deleteOrder(id) {
    if (!_canWrite()) return false;
    // Move to trash instead of permanent delete
    const idx = orders.findIndex(o => o.id === id);
    if (idx !== -1) {
      const order = orders[idx];
      order.deletedAt = new Date();
      order.status = 'deleted';
      trashOrders.unshift(order);
      orders.splice(idx, 1);
      if (currentOrderId === id) currentOrderId = null;

      // Audit log
      if (typeof AuditService !== 'undefined') {
        AuditService.logOrderStatus(id, 'pending', 'deleted', order.ref);
      }

      return true;
    }

    // Also allow deleting from completed (moves to trash)
    const cidx = completedOrders.findIndex(o => o.id === id);
    if (cidx !== -1) {
      const order = completedOrders[cidx];
      order.deletedAt = new Date();
      order.status = 'deleted';
      trashOrders.unshift(order);
      completedOrders.splice(cidx, 1);
      if (currentOrderId === id) currentOrderId = null;

      // Audit log
      if (typeof AuditService !== 'undefined') {
        AuditService.logOrderStatus(id, 'completed', 'deleted', order.ref);
      }

      return true;
    }

    return false;
  }

  function restoreOrder(id) {
    if (!_canWrite()) return false;
    const idx = trashOrders.findIndex(o => o.id === id);
    if (idx === -1) return false;
    const order = trashOrders[idx];
    order.deletedAt = null;
    order.status = order.completedAt ? STATUS.COMPLETED.value : STATUS.PENDING.value;

    if (order.completedAt) {
      completedOrders.unshift(order);
    } else {
      orders.unshift(order);
    }
    trashOrders.splice(idx, 1);
    return true;
  }

  function permanentlyDelete(id) {
    if (!_canWrite()) return false;
    const idx = trashOrders.findIndex(o => o.id === id);
    if (idx === -1) return false;
    trashOrders.splice(idx, 1);
    if (currentOrderId === id) currentOrderId = null;
    return true;
  }


  function addItem(orderId, product, qty = 1, unitId = null, grade = null, variant = null) {
    if (!_canWrite()) return null;
    const order = getOrder(orderId);
    if (!order) return null;

    // Early stock guard: a blocked add mutates nothing and returns a
    // non-mutating result the UI surfaces as a warning toast.
    const stockCheck = validateStockForAddItem(orderId, product, qty);
    if (!stockCheck.ok) {
      return {
        action: 'blocked',
        orderId: orderId,
        shortages: stockCheck.shortages || [],
        available: (stockCheck.shortages && stockCheck.shortages[0]) ? stockCheck.shortages[0].available : null
      };
    }

    _pushSnapshot(orderId);

    const p = ProductService.getProduct(product.id);
    const units = p ? p.allowedUnits || [] : [];
    const defaultUnitId = units.find(u => u.isDefault)?.unitId || units[0]?.unitId || 'piece';
    const activeUnitId = unitId || defaultUnitId;
    const activeGrade = grade || null;
    const activeVariant = variant || null;
    const variantLabel = ProductService.getVariantLabel(activeVariant);

    const existing = order.items.find(i =>
      i.productId === product.id &&
      i.unit === activeUnitId &&
      i.grade === activeGrade &&
      JSON.stringify(i.variant) === JSON.stringify(activeVariant)
    );
    if (existing) {
      existing.qty += qty;
      existing.totalPrice = existing.qty * (existing.unitPrice || 0);
      return { action: 'updated', item: existing };
    }

    const calc = ProductService.calculateLineItem(product.id, qty, activeUnitId);
    const defaultUnitConf = units.find(u => u.isDefault) || units[0] || { unitId: 'piece', label: 'Piece' };
    const item = Schema.OrderItem({
      productId: product.id,
      name: product.name,
      qty: qty,
      unit: activeUnitId,
      unitLabel: calc ? calc.unitLabel : activeUnitId,
      defaultUnit: defaultUnitConf.unitId,
      defaultUnitLabel: defaultUnitConf.label,
      unitPrice: calc ? calc.unitPrice : 0,
      totalPrice: calc ? calc.totalPrice : 0,
      variant: activeVariant,
      variantLabel: variantLabel,
      grade: activeGrade,
      rack: product.rack || (p ? p._rack : null),
      row: product.row || (p ? p._row : null),
      col: product.col || (p ? p._col : null)
    });
    item.cat = product.cat || (p ? p._cat : '');
    order.items.push(item);

    // Audit log
    if (typeof AuditService !== 'undefined') {
      AuditService.logSale(order.id, item, 'added');
    }

    return { action: 'added', item };
  }

  function _findItem(order, productId, unitId, grade, variant) {
    const activeGrade = grade || null;
    const activeVariant = variant || null;
    return order.items.find(i =>
      String(i.productId) === String(productId) &&
      i.unit === unitId &&
      i.grade === activeGrade &&
      JSON.stringify(i.variant) === JSON.stringify(activeVariant)
    );
  }

  function updateItemQty(orderId, productId, unitId, grade, qty, variant) {
    if (!_canWrite()) return false;
    const order = getOrder(orderId);
    if (!order) return false;
    const item = _findItem(order, productId, unitId, grade, variant);
    if (!item) return false;
    _pushSnapshot(orderId);
    item.qty = Math.max(0.001, parseFloat(qty) || 1);
    item.totalPrice = item.qty * (item.unitPrice || 0);
    return true;
  }

  function updateItemPrice(orderId, productId, unitId, grade, newPrice, variant) {
    if (!_canWrite()) return false;
    const order = getOrder(orderId);
    if (!order) return false;
    const item = _findItem(order, productId, unitId, grade, variant);
    if (!item) return false;
    _pushSnapshot(orderId);
    const val = parseFloat(newPrice);
    if (!isNaN(val) && val >= 0) {
      item.unitPrice = val;
      item.totalPrice = item.qty * val;
      return true;
    }
    return false;
  }

  function updateItemTotalPrice(orderId, productId, unitId, grade, newTotalPrice, variant) {
    if (!_canWrite()) return false;
    const order = getOrder(orderId);
    if (!order) return false;
    const item = _findItem(order, productId, unitId, grade, variant);
    if (!item) return false;
    _pushSnapshot(orderId);
    const val = parseFloat(newTotalPrice);
    if (!isNaN(val) && val >= 0) {
      item.totalPrice = val;
      item.unitPrice = item.qty > 0 ? (val / item.qty) : 0;
      return true;
    }
    return false;
  }

  function removeItem(orderId, productId, unitId, grade, variant) {
    if (!_canWrite()) return false;
    const order = getOrder(orderId);
    if (!order) return false;
    _pushSnapshot(orderId);
    const idx = order.items.findIndex(i =>
      String(i.productId) === String(productId) &&
      i.unit === unitId &&
      i.grade === (grade || null) &&
      JSON.stringify(i.variant) === JSON.stringify(variant || null)
    );
    if (idx === -1) return false;
    order.items.splice(idx, 1);
    return true;
  }

  function changeItemUnit(orderId, productId, oldUnitId, grade, newUnitId, variant) {
    if (!_canWrite()) return null;
    const order = getOrder(orderId);
    if (!order) return null;

    _pushSnapshot(orderId);

    const activeGrade = grade || null;
    const activeVariant = variant || null;

    const oldItem = _findItem(order, productId, oldUnitId, activeGrade, activeVariant);
    if (!oldItem) return null;

    if (oldUnitId === newUnitId) return { action: 'unchanged', item: oldItem };

    const existingNewItem = _findItem(order, productId, newUnitId, activeGrade, activeVariant);
    const qty = oldItem.qty;

    const idx = order.items.findIndex(i =>
      i.productId === productId &&
      i.unit === oldUnitId &&
      i.grade === activeGrade &&
      JSON.stringify(i.variant) === JSON.stringify(activeVariant)
    );
    if (idx === -1) return null;
    order.items.splice(idx, 1);

    if (existingNewItem) {
      existingNewItem.qty += qty;
      existingNewItem.totalPrice = existingNewItem.qty * (existingNewItem.unitPrice || 0);
      return { action: 'merged', item: existingNewItem };
    }

    const product = ProductService.getProduct(productId);
    if (!product) return null;

    const calc = ProductService.calculateLineItem(productId, qty, newUnitId);
    const registryUnit = Schema.UNITS[newUnitId] || { symbol: newUnitId, label: newUnitId };

    const newItem = Schema.OrderItem({
      productId: product.id,
      name: product.name,
      qty: qty,
      unit: newUnitId,
      unitLabel: calc ? calc.unitLabel : registryUnit.label,
      defaultUnit: oldItem.defaultUnit || oldItem.unit,
      defaultUnitLabel: oldItem.defaultUnitLabel || oldItem.unitLabel || oldItem.unit,
      unitPrice: calc ? calc.unitPrice : 0,
      totalPrice: calc ? calc.totalPrice : 0,
      variant: activeVariant,
      variantLabel: oldItem.variantLabel,
      grade: activeGrade,
      rack: oldItem.rack,
      row: oldItem.row,
      col: oldItem.col
    });
    newItem.cat = oldItem.cat;

    order.items.push(newItem);

    if (typeof AuditService !== 'undefined') {
      AuditService.logSale(order.id, newItem, 'unitChanged');
    }

    return { action: 'changed', item: newItem };
  }

  function clearItems(orderId) {
    if (!_canWrite()) return false;
    const order = getOrder(orderId);
    if (!order) return false;
    order.items = [];
    return true;
  }


  function generatePickingList(orderId) {
    const order = getOrder(orderId);
    if (!order) return null;

    const sorted = [...order.items].sort((a, b) => {
      if (a.rack !== b.rack) return a.rack.localeCompare(b.rack);
      if ((a.row || 0) !== (b.row || 0)) return (a.row || 0) - (b.row || 0);
      return (a.col || '').localeCompare(b.col || '');
    });

    return {
      orderId: order.id,
      ref: order.ref,
      customerName: order.customerName,
      status: order.status,
      createdAt: order.createdAt,
      items: sorted
    };
  }


  function toJSON() {
    const _ser = (list) => list.map(o => ({
      ...o,
      createdAt: o.createdAt.toISOString(),
      completedAt: o.completedAt ? o.completedAt.toISOString() : null,
      deletedAt: o.deletedAt ? o.deletedAt.toISOString() : null,
      returnedAt: o.returnedAt ? o.returnedAt.toISOString() : null,
      cancelledAt: o.cancelledAt ? o.cancelledAt.toISOString() : null,
    }));

    const result = {
      orders: _ser(orders),
      completedOrders: _ser(completedOrders),
      trashOrders: _ser(trashOrders),
      nextRefSeq: nextRefSeq
    };

    // Sync to unified storage for future module access
    try {
      if (typeof DBAdapter !== 'undefined') {
        DBAdapter.seed('orders', result.orders);
        DBAdapter.seed('completedOrders', result.completedOrders);
        DBAdapter.seed('trashOrders', result.trashOrders);
      }
    } catch (e) {
      // DBAdapter may not be available during tests
    }

    return result;
  }


  function syncToDBAdapter() {
    if (!_canWrite()) return;
    const data = toJSON();
    try {
      if (typeof DBAdapter !== 'undefined') {
        DBAdapter.seed('orders', data.orders);
        DBAdapter.seed('completedOrders', data.completedOrders);
        DBAdapter.seed('trashOrders', data.trashOrders);
      }
    } catch (e) {
      // DBAdapter may not be available
    }
  }

  return {
    init,
    createOrder,
    getOrder,
    getActiveOrder,
    getCurrentOrder,
    setCurrentOrder,
    getAllOrders,
    getCompletedOrders,
    getTrashOrders,
    updateOrder,
    deleteOrder,
    restoreOrder,
    permanentlyDelete,
    cycleStatus,
    setStatus,
    validateStockForCompletion,
    validateStockForAddItem,
    getStatusConfig,
    createReturnOrder,
    addItem,
    updateItemQty,
    updateItemPrice,
    updateItemTotalPrice,
    removeItem,
    changeItemUnit,
    clearItems,
    generatePickingList,
    undo,
    canUndo,
    clearUndo,
    toJSON,
    syncToDBAdapter,
    STATUS,
    getNextRefNumber,
    generateRefNumber
  };
})();
