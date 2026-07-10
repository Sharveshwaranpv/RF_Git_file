// ============================================================
//  STORAGE.JS  —  Persistence Layer (Phase 2.0)
//  Handles all localStorage read/write for orders, history, and trash.
//  In production: replace with Firebase Firestore API calls.
// ============================================================

const STORAGE_KEY = 'rackfinder_orders_v2';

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

      return {
        orders: normalize(parsed.orders),
        completedOrders: normalize(parsed.completedOrders),
        trashOrders: normalize(parsed.trashOrders),
        nextRefSeq: parsed.nextRefSeq || 1
      };
    } catch (e) {
      console.error('Storage load error:', e);
      return { orders: [], completedOrders: [], trashOrders: [], nextRefSeq: 1 };
    }
  },

  // ── Save All Data ───────────────────────────────────────

  saveAll(data) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      console.error('Storage save error:', e);
      return false;
    }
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
    localStorage.removeItem(STORAGE_KEY);
  },

  exportAll() {
    const all = this.loadAll();
    const blob = new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rackfinder-backup-${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
};
