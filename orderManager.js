// ============================================================
//  ORDERMANAGER.JS  —  Order State & Business Logic (Phase 2.0)
//  Added: Reference Numbers, Completed History, Trash Bin,
//         Order Lifecycle, History Filters, Future Compatibility
//  Single source of truth for all order operations.
//  No DOM manipulation here — pure data layer.
// ============================================================

const OrderManager = (function () {
  // ── STATE ─────────────────────────────────────────────────
  let orders = [];           // active orders (pending + picking)
  let completedOrders = [];  // completed history
  let trashOrders = [];      // trash bin (auto-delete after 3 days)
  let currentOrderId = null; // order being actively edited
  let nextId = 1;
  let nextRefSeq = 1;        // next reference number sequence

  // ── STATUS CONFIG ─────────────────────────────────────────
  const STATUS = {
    PENDING:   { value: 'pending',   label: 'Pending',   color: '#DC2626', bg: '#FEF2F2' },
    PICKING:   { value: 'picking',   label: 'Picking',   color: '#D97706', bg: '#FFFBEB' },
    COMPLETED: { value: 'completed', label: 'Completed', color: '#16A34A', bg: '#F0FDF4' }
  };

  // ── REFERENCE NUMBER GENERATOR ──────────────────────────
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

  // ── INIT ──────────────────────────────────────────────────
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
  }

  function _expireTrash() {
    const cutoff = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    trashOrders = trashOrders.filter(o => {
      const deletedAt = new Date(o.deletedAt || o.createdAt);
      return deletedAt >= cutoff;
    });
  }

  // ── REFERENCE NUMBER HELPERS ──────────────────────────────
  function getNextRefNumber() {
    return generateRefNumber(nextRefSeq);
  }

  function consumeRefNumber() {
    const ref = generateRefNumber(nextRefSeq);
    nextRefSeq++;
    return ref;
  }

  // ── CRUD ──────────────────────────────────────────────────

  function createOrder({ customerName = '', phone = '', notes = '' }) {
    const ref = consumeRefNumber();
    const order = {
      id: nextId++,
      ref: ref,
      refSeq: nextRefSeq - 1,
      customerName: customerName.trim(),
      phone: phone.trim(),
      notes: notes.trim(),
      status: STATUS.PENDING.value,
      createdAt: new Date(),
      completedAt: null,
      deletedAt: null,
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
    const order = getOrder(id);
    if (!order) return null;
    Object.assign(order, updates);
    return order;
  }

  // ── STATUS & LIFECYCLE ────────────────────────────────────

  function cycleStatus(id) {
    const order = getActiveOrder(id);
    if (!order) return null;
    const seq = [STATUS.PENDING.value, STATUS.PICKING.value, STATUS.COMPLETED.value];
    const idx = seq.indexOf(order.status);
    const newStatus = seq[(idx + 1) % seq.length];
    order.status = newStatus;

    // If completed, move to history
    if (newStatus === STATUS.COMPLETED.value) {
      order.completedAt = new Date();
      const idx2 = orders.findIndex(o => o.id === id);
      if (idx2 !== -1) {
        completedOrders.unshift(orders[idx2]);
        orders.splice(idx2, 1);
      }
    }

    return newStatus;
  }

  function setStatus(id, statusValue) {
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
    order.status = statusValue;

    if (statusValue === STATUS.COMPLETED.value) {
      order.completedAt = new Date();
      if (!fromCompleted) {
        const idx = orders.findIndex(o => o.id === id);
        if (idx !== -1) {
          completedOrders.unshift(orders[idx]);
          orders.splice(idx, 1);
        }
      }
    } else if (fromCompleted) {
      // Moving from completed back to active
      order.completedAt = null;
      const cidx = completedOrders.findIndex(o => o.id === id);
      if (cidx !== -1) {
        orders.unshift(completedOrders[cidx]);
        completedOrders.splice(cidx, 1);
      }
    }
    return true;
  }

  function getStatusConfig(statusValue) {
    return Object.values(STATUS).find(s => s.value === statusValue) || STATUS.PENDING;
  }

  // ── DELETE / TRASH / RESTORE ────────────────────────────

  function deleteOrder(id) {
    // Move to trash instead of permanent delete
    const idx = orders.findIndex(o => o.id === id);
    if (idx !== -1) {
      const order = orders[idx];
      order.deletedAt = new Date();
      order.status = 'deleted';
      trashOrders.unshift(order);
      orders.splice(idx, 1);
      if (currentOrderId === id) currentOrderId = null;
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
      return true;
    }

    return false;
  }

  function restoreOrder(id) {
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
    const idx = trashOrders.findIndex(o => o.id === id);
    if (idx === -1) return false;
    trashOrders.splice(idx, 1);
    if (currentOrderId === id) currentOrderId = null;
    return true;
  }

  // ── ITEMS ─────────────────────────────────────────────────

  function addItem(orderId, product, qty = 1, unitId = null, grade = null) {
    const order = getOrder(orderId);
    if (!order) return null;

    const p = ProductService.getProduct(product.id);
    const units = p ? p.allowedUnits || [] : [];
    const defaultUnitId = units.find(u => u.isDefault)?.unitId || units[0]?.unitId || 'piece';
    const activeUnitId = unitId || defaultUnitId;
    const activeGrade = grade || null;

    const existing = order.items.find(i => i.productId === product.id && i.unit === activeUnitId && i.grade === activeGrade);
    if (existing) {
      existing.qty += qty;
      existing.totalPrice = existing.qty * (existing.unitPrice || 0);
      return { action: 'updated', item: existing };
    }

    const calc = ProductService.calculateLineItem(product.id, qty, activeUnitId);
    const item = {
      productId: product.id,
      name: product.name,
      cat: product.cat || (p ? p._cat : ''),
      rack: product.rack || (p ? p._rack : null),
      row: product.row || (p ? p._row : null),
      col: product.col || (p ? p._col : null),
      qty: qty,
      unit: activeUnitId,
      unitLabel: calc ? calc.unitLabel : activeUnitId,
      grade: activeGrade,
      unitPrice: calc ? calc.unitPrice : 0,
      totalPrice: calc ? calc.totalPrice : 0,
      // Backward compatibility fields
      variantId: null,
      sku: null,
      locationId: null
    };
    order.items.push(item);
    return { action: 'added', item };
  }

  function updateItemQty(orderId, productId, unitId, grade, qty) {
    const order = getOrder(orderId);
    if (!order) return false;
    const activeGrade = grade || null;
    const item = order.items.find(i => i.productId === productId && i.unit === unitId && i.grade === activeGrade);
    if (!item) return false;
    item.qty = Math.max(1, parseInt(qty) || 1);
    item.totalPrice = item.qty * (item.unitPrice || 0);
    return true;
  }

  function updateItemPrice(orderId, productId, unitId, grade, newPrice) {
    const order = getOrder(orderId);
    if (!order) return false;
    const activeGrade = grade || null;
    const item = order.items.find(i => i.productId === productId && i.unit === unitId && i.grade === activeGrade);
    if (!item) return false;
    const val = parseFloat(newPrice);
    if (!isNaN(val) && val >= 0) {
      item.unitPrice = val;
      item.totalPrice = item.qty * val;
      return true;
    }
    return false;
  }

  function updateItemTotalPrice(orderId, productId, unitId, grade, newTotalPrice) {
    const order = getOrder(orderId);
    if (!order) return false;
    const activeGrade = grade || null;
    const item = order.items.find(i => i.productId === productId && i.unit === unitId && i.grade === activeGrade);
    if (!item) return false;
    const val = parseFloat(newTotalPrice);
    if (!isNaN(val) && val >= 0) {
      item.totalPrice = val;
      item.unitPrice = item.qty > 0 ? (val / item.qty) : 0;
      return true;
    }
    return false;
  }

  function removeItem(orderId, productId, unitId, grade) {
    const order = getOrder(orderId);
    if (!order) return false;
    const activeGrade = grade || null;
    const idx = order.items.findIndex(i => i.productId === productId && i.unit === unitId && i.grade === activeGrade);
    if (idx === -1) return false;
    order.items.splice(idx, 1);
    return true;
  }

  function clearItems(orderId) {
    const order = getOrder(orderId);
    if (!order) return false;
    order.items = [];
    return true;
  }

  // ── PICKING LIST GENERATOR ──────────────────────────────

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

  // ── SERIALIZATION ─────────────────────────────────────────

  function toJSON() {
    const result = {
      orders: orders.map(o => ({ ...o, createdAt: o.createdAt.toISOString(), completedAt: o.completedAt ? o.completedAt.toISOString() : null, deletedAt: o.deletedAt ? o.deletedAt.toISOString() : null })),
      completedOrders: completedOrders.map(o => ({ ...o, createdAt: o.createdAt.toISOString(), completedAt: o.completedAt ? o.completedAt.toISOString() : null, deletedAt: o.deletedAt ? o.deletedAt.toISOString() : null })),
      trashOrders: trashOrders.map(o => ({ ...o, createdAt: o.createdAt.toISOString(), completedAt: o.completedAt ? o.completedAt.toISOString() : null, deletedAt: o.deletedAt ? o.deletedAt.toISOString() : null })),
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

  // ── DBAdapter SYNC ──────────────────────────────────────

  function syncToDBAdapter() {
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

  // ── PUBLIC API ────────────────────────────────────────────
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
    getStatusConfig,
    addItem,
    updateItemQty,
    updateItemPrice,
    updateItemTotalPrice,
    removeItem,
    clearItems,
    generatePickingList,
    toJSON,
    syncToDBAdapter,
    STATUS,
    getNextRefNumber,
    generateRefNumber
  };
})();
