// ============================================================
//  STORAGE.JS  —  Persistence Layer (Phase 1)
//  Delegates to DBAdapter for unified storage.
//  Maintains backward compatibility with OrderManager.
//  Future: remove this file when all modules use DBAdapter directly.
//  Added: write debouncing — rapid saves collapse into one write.
// ============================================================

const STORAGE_KEY = 'rackfinder_orders_v2';
const DEBOUNCE_MS = 300; // collapse saves within 300ms of each other

let _pendingSave = null;
let _pendingData = null;

// Read-only (DEMO) users must never persist order changes, even if a
// mutation is triggered directly from DevTools.
function _isReadOnly() {
  return typeof AuthService !== 'undefined' &&
    typeof AuthService.isReadOnly === 'function' &&
    AuthService.isReadOnly();
}

const storage = {
  // ── Load All Data ─────────────────────────────────────────

  loadAll() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { orders: [], completedOrders: [], trashOrders: [], nextRefSeq: 1 };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        return { orders: [], completedOrders: [], trashOrders: [], nextRefSeq: 1 };
      }

      // Migrate v1 data (flat orders array) to v2 structure
      if (Array.isArray(parsed) && !parsed.orders) {
        return {
          orders: parsed.map(o => ({
            ...o,
            createdAt: new Date(o.createdAt),
            completedAt: null,
            deletedAt: null,
            ref: o.ref || String(o.id),
            refSeq: o.refSeq || o.id,
            items: o.items || []
          })),
          completedOrders: [],
          trashOrders: [],
          nextRefSeq: Math.max(...parsed.map(o => o.id), 0) + 1
        };
      }

      // Normalize dates for v2 structure
      const normalize = (arr) => (arr || []).map(o => ({
        ...o,
        createdAt: new Date(o.createdAt),
        completedAt: o.completedAt ? new Date(o.completedAt) : null,
        deletedAt: o.deletedAt ? new Date(o.deletedAt) : null,
        items: o.items || []
      }));

      const result = {
        orders: normalize(parsed.orders),
        completedOrders: normalize(parsed.completedOrders),
        trashOrders: normalize(parsed.trashOrders),
        nextRefSeq: parsed.nextRefSeq || 1
      };

      // Seed DBAdapter with order data for future cross-module queries
      _seedDBAdapter(result);

      return result;
    } catch (e) {
      ErrorLogger.error('Storage load error', { module: 'storage', fn: 'loadAll', stack: e.stack });
      return { orders: [], completedOrders: [], trashOrders: [], nextRefSeq: 1 };
    }
  },

  // ── Save All Data (debounced) ─────────────────────────────
  // Multiple rapid calls within DEBOUNCE_MS collapse into one write.
  // This prevents N writes during rapid stepper taps in the Sales Panel.

  saveAll(data) {
    if (_isReadOnly()) return false;
    _pendingData = data;
    if (_pendingSave) clearTimeout(_pendingSave);
    _pendingSave = setTimeout(() => {
      _saveImmediate(_pendingData);
      _pendingSave = null;
      _pendingData = null;
    }, DEBOUNCE_MS);
    return true;
  },

  // ── Force immediate save (bypass debounce) ────────────────

  saveNow(data) {
    if (_isReadOnly()) return false;
    if (_pendingSave) {
      clearTimeout(_pendingSave);
      _pendingSave = null;
    }
    return _saveImmediate(data || _pendingData);
  },

  // ── Legacy compatibility ──────────────────────────────────

  loadOrders() {
    return this.loadAll().orders;
  },

  saveOrders(orders) {
    const all = this.loadAll();
    all.orders = orders;
    return this.saveAll(all);
  },

  // ── Helpers ─────────────────────────────────────────────

  clearAll() {
    if (_isReadOnly()) return;
    localStorage.removeItem(STORAGE_KEY);
    DBAdapter.clearAll();
  },

  exportAll() {
    const all = this.loadAll();
    const blob = new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'storepilot-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    URL.revokeObjectURL(url);
  }
};

// ── INTERNAL: Actual write (called by debounce timer) ───────

function _saveImmediate(data) {
  if (!data) return false;
  if (_isReadOnly()) return false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    if (data.orders) {
      DBAdapter.seed('orders', data.orders.map(o => _orderToSchema(o)));
    }
    if (data.completedOrders) {
      DBAdapter.seed('completedOrders', data.completedOrders.map(o => _orderToSchema(o)));
    }
    if (data.trashOrders) {
      DBAdapter.seed('trashOrders', data.trashOrders.map(o => _orderToSchema(o)));
    }
    return true;
  } catch (e) {
    ErrorLogger.error('Storage save error', { module: 'storage', fn: '_saveImmediate', stack: e.stack });
    return false;
  }
}

// ── INTERNAL: Seed DBAdapter with normalized data ───────────

function _seedDBAdapter(data) {
  if (data.orders) {
    DBAdapter.seed('orders', data.orders.map(o => _orderToSchema(o)));
  }
  if (data.completedOrders) {
    DBAdapter.seed('completedOrders', data.completedOrders.map(o => _orderToSchema(o)));
  }
  if (data.trashOrders) {
    DBAdapter.seed('trashOrders', data.trashOrders.map(o => _orderToSchema(o)));
  }
}

function _orderToSchema(order) {
  return {
    id: String(order.id),
    storeId: 'store_001',
    customerId: null,
    ref: order.ref,
    refSeq: order.refSeq,
    status: order.status,
    customerName: order.customerName || '',
    phone: order.phone || '',
    notes: order.notes || '',
    items: (order.items || []).map(item => ({
      productId: item.productId ? (String(item.productId).startsWith('prod_') ? item.productId : 'prod_' + item.productId) : null,
      variantId: null,
      name: item.name,
      sku: null,
      locationId: item.rack ? 'loc_' + item.rack.toLowerCase().replace(/[^a-z0-9]+/g, '_') : null,
      rack: item.rack,
      row: item.row,
      col: item.col,
      qty: item.qty,
      unit: 'piece',
      unitPrice: null,
      totalPrice: null
    })),
    createdAt: order.createdAt instanceof Date ? order.createdAt.toISOString() : order.createdAt,
    completedAt: order.completedAt instanceof Date ? order.completedAt.toISOString() : order.completedAt,
    deletedAt: order.deletedAt instanceof Date ? order.deletedAt.toISOString() : order.deletedAt
  };
}
