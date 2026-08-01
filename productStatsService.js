// ============================================================
//  PRODUCTSTATSSERVICE.JS — Behavior Memory / Order Memory
//  One row per product, updated incrementally on order completion.
//  Storage bounded by catalog size, not order volume.
//  Powers sortProductsByPriority with O(1) per product lookup.
// ============================================================

const ProductStatsService = (function () {
  const COLLECTION = 'productStats';
  const CO_OCCURRENCE_CAP = 10;
  const DECAY_FACTOR = 0.98; // per day — configurable

  let _cache = {}; // productId -> stats (in-memory, rebuilt from DBAdapter on init)

  // ── INIT ──────────────────────────────────────────────────

  function init() {
    _cache = {};
    const all = DBAdapter.query(COLLECTION);
    all.forEach(s => {
      if (s.productId) _cache[s.productId] = s;
    });
  }

  // ── GET STATS ─────────────────────────────────────────────

  function get(productId) {
    return _cache[productId] || null;
  }

  function _getOrCreate(productId) {
    if (_cache[productId]) return _cache[productId];
    const id = 'pstats_' + productId;
    const stats = Schema.ProductStats({ id, productId });
    _cache[productId] = stats;
    return stats;
  }

  // ── DECAY ─────────────────────────────────────────────────
  // Decay recency lazily at read time, not on a schedule.
  // score *= decayFactor ^ daysSinceLastOrdered

  function _daysSince(dateStr) {
    if (!dateStr) return 365;
    const then = new Date(dateStr).getTime();
    return Math.max(0, (Date.now() - then) / 86400000);
  }

  function _decayedScore(stats) {
    if (!stats.lastOrderedAt) return 0;
    const days = _daysSince(stats.lastOrderedAt);
    return stats.recencyScore * Math.pow(DECAY_FACTOR, days);
  }

  // ── UPDATE (called when order completes) ──────────────────

  function updateFromCompletedOrder(order) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return;
    if (!order || !order.items || order.items.length === 0) return;

    const productIds = order.items.map(i => i.productId).filter(Boolean);
    const now = new Date().toISOString();

    for (let i = 0; i < order.items.length; i++) {
      const item = order.items[i];
      if (!item.productId) continue;

      const stats = _getOrCreate(item.productId);

      // Decay existing score to "now", then add 1 for this order
      const decayed = _decayedScore(stats);
      stats.orderCount += 1;
      stats.totalQtyOrdered += (item.qty || 1);
      stats.lastOrderedAt = now;
      stats.recencyScore = decayed + 1;

      // Co-occurrence: which other products were in this same order
      for (let j = 0; j < order.items.length; j++) {
        if (i === j) continue;
        const otherId = order.items[j].productId;
        if (!otherId) continue;
        stats.coOccurrence[otherId] = (stats.coOccurrence[otherId] || 0) + 1;
      }

      // Cap co-occurrence to top N
      const entries = Object.entries(stats.coOccurrence);
      if (entries.length > CO_OCCURRENCE_CAP) {
        entries.sort((a, b) => b[1] - a[1]);
        stats.coOccurrence = Object.fromEntries(entries.slice(0, CO_OCCURRENCE_CAP));
      }

      stats.updatedAt = now;
      _cache[item.productId] = stats;
      DBAdapter.write(COLLECTION, stats.id, stats);
    }
  }

  // ── GET RANKED SCORE (for sort) ──────────────────────────

  function getRankScore(productId) {
    const stats = _cache[productId];
    if (!stats) return { score: 0, count: 0 };
    return {
      score: _decayedScore(stats),
      count: stats.orderCount
    };
  }

  // ── CO-OCCURRENCE RECOMMENDATIONS ─────────────────────────

  function getCoOccurring(productId, limit = 5) {
    const stats = _cache[productId];
    if (!stats || !stats.coOccurrence) return [];
    return Object.entries(stats.coOccurrence)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id, count]) => ({ productId: id, count }));
  }

  // ── PUBLIC API ────────────────────────────────────────────
  return {
    init,
    get,
    updateFromCompletedOrder,
    getRankScore,
    getCoOccurring,
  };
})();
