// ============================================================
//  SEARCHMANAGER.JS  —  Product Search & Discovery
//  Wraps database.js search functions with UI helpers.
// ============================================================

const SearchManager = (function () {
  let activeCategory = 'All';
  let lastQuery = '';

  const CUSTOMER_ORDERS = 'Customer Orders';

  // ── CATEGORY FILTERS ──────────────────────────────────────

  function getCategories() {
    return db_getCategories();
  }

  /**
   * Full pill list for the search/category bar.
   * "Customer Orders" is pinned as the first pill, then normal
   * product categories (All, Electrical, Fittings, ...).
   */
  function getDisplayCategories() {
    return [CUSTOMER_ORDERS, ...getCategories()];
  }

  function isCustomerOrders(cat) {
    return cat === CUSTOMER_ORDERS;
  }

  function setCategory(cat) {
    activeCategory = cat;
  }

  function getActiveCategory() {
    return activeCategory;
  }

  // ── SEARCH ────────────────────────────────────────────────

  function search(query) {
    lastQuery = query;
    return db_search(query, activeCategory);
  }

  function getLastQuery() {
    return lastQuery;
  }

  // ── PRODUCT ACCESS ────────────────────────────────────────

  function getProduct(id) {
    return db_getProduct(id);
  }

  // ── LOCATION FORMATTERS ───────────────────────────────────

  function formatShort(productOrItem) {
    const p = productOrItem;
    if (!p.row) return p.rack;
    return `${p.rack}[${p.row},${p.col}]`;
  }

  function formatFull(productOrItem) {
    const p = productOrItem;
    if (!p.row) {
      return { rack: p.rack, detail: 'Special zone — check floor area' };
    }
    return { rack: `Rack — ${p.rack}`, detail: `Row ${p.row}, Column ${p.col}` };
  }

  // ── PUBLIC API ────────────────────────────────────────────
  return {
    CUSTOMER_ORDERS,
    getCategories,
    getDisplayCategories,
    isCustomerOrders,
    setCategory,
    getActiveCategory,
    search,
    getLastQuery,
    getProduct,
    formatShort,
    formatFull
  };
})();
