// ============================================================
//  SEARCHMANAGER.JS  —  Product Search & Discovery (Phase 1)
//  Wraps ProductService for all search operations.
//  UI never knows whether data comes from database.js or Firebase.
//  Stage 2: UI -> Search -> ProductService -> database.js
//  Stage 3: UI -> Search -> ProductService -> Firebase
// ============================================================

const SearchManager = (function () {
  let activeCategory = 'All';
  let lastQuery = '';

  const CUSTOMER_ORDERS = 'Customer Orders';

  // ── CATEGORY FILTERS ──────────────────────────────────────

  function getCategories() {
    return ProductService.getCategoryNames();
  }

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

  function search(query, subcategory) {
    lastQuery = query;

    // Use ProductService for all product searches
    const schemaResults = ProductService.searchProducts(query, activeCategory, subcategory);

    // Convert to legacy format for current UI compatibility
    return ProductService.toLegacyProducts(schemaResults);
  }

  function getLastQuery() {
    return lastQuery;
  }

  // ── PRODUCT ACCESS ────────────────────────────────────────

  function getProduct(id) {
    // Try schema-first, fallback to legacy
    const schemaProduct = ProductService.getProduct(id);
    if (schemaProduct) {
      return ProductService.toLegacyProduct(schemaProduct);
    }
    // Fallback to raw database.js for edge cases
    return db_getProduct(id);
  }

  // ── LOCATION FORMATTERS ───────────────────────────────────
  // Delegated to ProductService for future flexibility

  function formatShort(productOrItem) {
    return ProductService.formatLocationShort(productOrItem);
  }

  function formatFull(productOrItem) {
    return ProductService.formatLocationFull(productOrItem);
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
