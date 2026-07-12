// ============================================================
//  APP.JS  —  Application Orchestrator (Phase 2.1)
//  Added: Sidebar navigation, fixed "All" category behavior,
//         temporary rack locations, mobile responsive sidebar.
// ============================================================

// ── STATE ─────────────────────────────────────────────────
let selectedProduct = null;
let currentView = 'productSearchView';
let productSearchQuery = '';
let productSearchCategory = 'All';
let orderSearchQuery = '';
let orderSearchCategory = 'All';
let historyFilters = { query: '', dateRange: 'all', sort: 'newest', dateFrom: '', dateTo: '' };

// Scroll memory per view
const scrollMemory = {
  productSearchView: 0,
  ordersListView: 0,
  orderDetailView: 0,
  searchView: 0,
  historyView: 0,
};

// State preservation for Home Page
const HomeState = {
  searchText: '',
  activeCategory: 'All',
  scrollY: 0
};

// State preservation for Customer Orders
const OrdersState = {
  scrollY: 0
};

// Tracks what action triggered the customer details modal
let pendingCustomerDetailsAction = null; // 'pickingList' | 'pdf' | null

// Walk-in anonymous customer counter (roman numerals, resets daily)
let walkInCounter = { date: '', count: 0 };

// ── SIDEBAR ───────────────────────────────────────────────

function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (sidebar) sidebar.classList.toggle('open');
  if (backdrop) backdrop.classList.toggle('open');
}

function closeSidebar() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (sidebar) sidebar.classList.remove('open');
  if (backdrop) backdrop.classList.remove('open');
}

function updateSidebarActiveState() {
  // Update navigation items
  const navOrders = document.getElementById('sidebarNavOrders');
  const navProducts = document.getElementById('sidebarNavProducts');

  if (navOrders) {
    const isOrdersView = currentView === 'ordersListView' || currentView === 'orderDetailView' || currentView === 'searchView';
    navOrders.classList.toggle('active', isOrdersView);
  }
  if (navProducts) {
    navProducts.classList.toggle('active', currentView === 'productSearchView');
  }

  // Update category items
  renderSidebarCategories();
}

function renderSidebarCategories() {
  const container = document.getElementById('sidebarCategories');
  if (!container) return;

  const cats = SearchManager.getCategories();
  const isProductView = currentView === 'productSearchView';

  container.innerHTML = cats.map(c => {
    const isActive = isProductView && c === productSearchCategory;
    return `<button class="sidebar-item${isActive ? ' active' : ''}" onclick="window._setProductCategory('${c}')">${c}</button>`;
  }).join('');
}


// ── BOOT ──────────────────────────────────────────────────

function initServices() {
  // Phase 1: ProductService auto-initializes from database.js
  // InventoryService and PurchaseService are dormant until activated
  console.log('[RackFinder] Phase 1 services initialized');
}

document.addEventListener('DOMContentLoaded', () => {
  initServices();
  const saved = storage.loadAll();
  OrderManager.init(saved);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      UIRenderer.closeModal();
      UIRenderer.closeNewOrderModal();
      // Also close mobile sidebar on Escape
      closeSidebar();
    }
    // Enter on the product modal (but NOT when focus is on the qty input —
    // that input handles Enter itself to avoid double-firing).
    if (e.key === 'Enter' && !e.repeat) {
      const modal = document.getElementById('modalWrap');
      const isModalOpen = modal && modal.classList.contains('open');
      const focusOnQtyInput = document.activeElement && document.activeElement.id === 'mQtyValue';
      if (isModalOpen && selectedProduct && !focusOnQtyInput) {
        e.preventDefault();
        window._modalQtyCommitAndAdd();
      }
    }
  });

  const newOrderForm = document.getElementById('newOrderForm');
  if (newOrderForm) {
    newOrderForm.addEventListener('submit', e => {
      e.preventDefault();
      handleCreateOrder();
    });
  }

  showProductSearch();
  console.log('[RackFinder] Phase 2.1 initialized. Active orders:', OrderManager.getAllOrders().length,
    'History:', OrderManager.getCompletedOrders().length,
    'Trash:', OrderManager.getTrashOrders().length);
});

// ── VIEW NAVIGATION WITH SCROLL MEMORY ────────────────────

function saveScroll() {
  scrollMemory[currentView] = window.scrollY;
}

function switchTo(viewName) {
  saveScroll();
  currentView = viewName;
  UIRenderer.showView(viewName);
  updateSidebarActiveState();
  window.scrollTo({ top: scrollMemory[viewName], behavior: 'instant' });
}

// Track scroll position for Home Page and Customer Orders
window.addEventListener('scroll', () => {
  if (currentView === 'productSearchView') {
    HomeState.scrollY = window.scrollY;
  } else if (currentView === 'ordersListView') {
    OrdersState.scrollY = window.scrollY;
  }
});

// ── PRODUCT SEARCH (DEFAULT LANDING PAGE) ───────────────

function showProductSearch() {
  switchTo('productSearchView');
  UIRenderer.hidePickingList();

  const input = document.getElementById('productSearchInput');
  if (input) {
    input.value = productSearchQuery;
    const newInput = input.cloneNode(true);
    input.parentNode.replaceChild(newInput, input);
    newInput.addEventListener('input', onProductSearchInput);
    newInput.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.target.value = ''; onProductSearchInput(); }
    });
  }

  renderProductSearchResults();

  requestAnimationFrame(() => {
    window.scrollTo(0, HomeState.scrollY);
  });
}

function onProductSearchInput() {
  const input = document.getElementById('productSearchInput');
  productSearchQuery = input ? input.value : '';
  renderProductSearchResults();
}

window._setProductCategory = function (cat) {
  productSearchCategory = cat;
  SearchManager.setCategory(cat);
  showProductSearch();
  // On mobile, close sidebar after selection
  if (window.innerWidth <= 768) closeSidebar();
};

function renderProductSearchResults() {
  const resultsEl = document.getElementById('productSearchResults');
  if (!resultsEl) return;

  SearchManager.setCategory(productSearchCategory);
  let results = SearchManager.search(productSearchQuery);

  // If "All" is selected and no search query, sort by priority
  if (productSearchCategory === 'All' && !productSearchQuery.trim()) {
    results = sortProductsByPriority(results);
  }

  UIRenderer.renderSearchResults('productSearchResults', results, SearchManager.formatShort, 'window._selectProductForQuickView');
}

// Sort products by priority: recently ordered first, then by category popularity
function sortProductsByPriority(products) {
  // Get all order items to determine product popularity
  const allOrders = OrderManager.getAllOrders();
  const completedOrders = OrderManager.getCompletedOrders();
  const allItems = [...allOrders, ...completedOrders].flatMap(o => o.items || []);

  // Build a map of productId -> last ordered timestamp and total order count
  const productStats = {};
  allItems.forEach(item => {
    if (!productStats[item.productId]) {
      productStats[item.productId] = { count: 0, lastOrdered: 0 };
    }
    productStats[item.productId].count += item.qty || 1;
  });

  // Also track from completed orders for last ordered time
  [...completedOrders].forEach(o => {
    (o.items || []).forEach(item => {
      if (productStats[item.productId]) {
        const orderTime = new Date(o.completedAt || o.createdAt).getTime();
        if (orderTime > productStats[item.productId].lastOrdered) {
          productStats[item.productId].lastOrdered = orderTime;
        }
      }
    });
  });

  // Category priority for high-demand products (common hardware store categories)
  const categoryPriority = {
    'Hardware': 1,
    'Paint': 2,
    'Electrical': 3,
    'Plumbing': 4,
    'Fasteners': 5,
    'Tools': 6,
    'Chemicals': 7,
    'Accessories': 8,
    'Materials': 9
  };

  return [...products].sort((a, b) => {
    const statsA = productStats[a.id];
    const statsB = productStats[b.id];

    // 1. Recently ordered first
    if (statsA && statsB) {
      if (statsB.lastOrdered !== statsA.lastOrdered) {
        return statsB.lastOrdered - statsA.lastOrdered;
      }
      return statsB.count - statsA.count;
    }
    if (statsA && !statsB) return -1;
    if (!statsA && statsB) return 1;

    // 2. Fall back to category priority
    const priA = categoryPriority[a.cat] || 99;
    const priB = categoryPriority[b.cat] || 99;
    if (priA !== priB) return priA - priB;

    // 3. Finally sort by name
    return (a.name || '').localeCompare(b.name || '');
  });
}

function selectProductForQuickView(productId) {
  selectedProduct = SearchManager.getProduct(productId);
  if (!selectedProduct) return;
  UIRenderer.openProductModal(selectedProduct, SearchManager.formatFull);
}

window._selectProductForQuickView = selectProductForQuickView;

// ── ORDERS LIST VIEW ──────────────────────────────────────

function showOrdersList() {
  const input = document.getElementById('productSearchInput');
  if (input) {
    HomeState.searchText = input.value;
  }
  HomeState.activeCategory = productSearchCategory;
  HomeState.scrollY = window.scrollY;

  switchTo('ordersListView');
  UIRenderer.hidePickingList();

  const orders = OrderManager.getAllOrders();
  UIRenderer.renderOrdersList(orders, OrderManager.getStatusConfig);

  requestAnimationFrame(() => {
    window.scrollTo(0, OrdersState.scrollY);
  });
}

window._showOrdersList = showOrdersList;

// ── NEW ORDER ─────────────────────────────────────────────

function openNewOrder() {
  const order = OrderManager.createOrder({ customerName: '', phone: '', notes: '' });
  storage.saveAll(OrderManager.toJSON());
  UIRenderer.showToast(`Order ${order.ref} created`, 'success');
  openOrderDetail(order.id);
}

function getWalkInName() {
  const today = new Date().toDateString();
  if (walkInCounter.date !== today) {
    walkInCounter = { date: today, count: 0 };
  }
  walkInCounter.count += 1;
  const numerals = ['I','II','III','IV','V','VI','VII','VIII','IX','X',
    'XI','XII','XIII','XIV','XV','XVI','XVII','XVIII','XIX','XX'];
  const num = numerals[walkInCounter.count - 1] || walkInCounter.count;
  return `Walk-in ${num}`;
}

function handleCreateOrder() {
  const name = document.getElementById('newOrderName').value.trim();
  const phone = document.getElementById('newOrderPhone').value.trim();
  const notes = document.getElementById('newOrderNotes').value.trim();

  const order = OrderManager.getCurrentOrder();
  if (!order) return;

  OrderManager.updateOrder(order.id, { customerName: name, phone, notes });
  storage.saveAll(OrderManager.toJSON());

  UIRenderer.closeNewOrderModal();
  UIRenderer.showToast('Customer details saved', 'success');

  if (currentView === 'orderDetailView') {
    UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
  }

  if (pendingCustomerDetailsAction === 'pickingList') {
    pendingCustomerDetailsAction = null;
    _doGeneratePickingList(order.id);
  } else if (pendingCustomerDetailsAction === 'pdf') {
    pendingCustomerDetailsAction = null;
    _doExportOrderPDF(order.id);
  }
}

function handleSkipCustomerDetails() {
  UIRenderer.closeNewOrderModal();

  const order = OrderManager.getCurrentOrder();
  if (!order) return;

  if (pendingCustomerDetailsAction === 'pickingList') {
    pendingCustomerDetailsAction = null;
    _doGeneratePickingList(order.id);
  } else if (pendingCustomerDetailsAction === 'pdf') {
    pendingCustomerDetailsAction = null;
    _doExportOrderPDF(order.id);
  }
}

// ── NEW ORDER FROM DETAIL (Task 2) ────────────────────────

function openNewOrderFromDetail() {
  const newOrder = OrderManager.createOrder({ customerName: '', phone: '', notes: '' });
  storage.saveAll(OrderManager.toJSON());
  UIRenderer.showToast(`Order ${newOrder.ref} created`, 'success');
  openOrderDetail(newOrder.id);
}

window._openNewOrderFromDetail = openNewOrderFromDetail;

function _hasCustomerDetails(order) {
  return !!(order.customerName || order.phone || order.notes);
}

function _promptCustomerDetails(action, orderId) {
  pendingCustomerDetailsAction = action;
  const order = OrderManager.getOrder(orderId);
  if (!order) return;

  document.getElementById('newOrderName').value = order.customerName || '';
  document.getElementById('newOrderPhone').value = order.phone || '';
  document.getElementById('newOrderNotes').value = order.notes || '';

  const titleEl = document.getElementById('newOrderTitle');
  const subEl = document.getElementById('newOrderSub');
  if (titleEl) titleEl.textContent = 'Customer Details';
  if (subEl) {
    subEl.textContent = action === 'pickingList'
      ? 'Add details before generating the picking list'
      : 'Add details before exporting the PDF';
  }

  UIRenderer.openNewOrderModal();
}

// ── ORDER DETAIL VIEW ─────────────────────────────────────

function openOrderDetail(orderId) {
  OrderManager.setCurrentOrder(orderId);
  const order = OrderManager.getOrder(orderId);
  if (!order) return;

  switchTo('orderDetailView');
  UIRenderer.hidePickingList();
  UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
}

window._openOrder = openOrderDetail;

// ── BACK NAVIGATION ───────────────────────────────────────

function goBack() {
  if (currentView === 'searchView') {
    const orderId = OrderManager.getCurrentOrder()?.id;
    if (orderId) {
      openOrderDetail(orderId);
    } else {
      showOrdersList();
    }
  } else if (currentView === 'orderDetailView') {
    showOrdersList();
  } else if (currentView === 'ordersListView') {
    OrdersState.scrollY = window.scrollY;
    showProductSearch();
  } else if (currentView === 'historyView') {
    showOrdersList();
  }
}

window._goBack = goBack;

// ── HOME NAVIGATION ─────────────────────────────────────

function goHome() {
  if (currentView === 'ordersListView') {
    OrdersState.scrollY = window.scrollY;
  }
  showProductSearch();
}

// ── HISTORY VIEW ──────────────────────────────────────────

// 'completed' | 'trash' — persists while historyView is active
let historyActiveTab = 'completed';

function showHistoryView(tab) {
  historyActiveTab = tab || historyActiveTab || 'completed';
  switchTo('historyView');
  UIRenderer.hidePickingList();
  renderHistoryView();
}

window._showHistoryView = showHistoryView;

function renderHistoryView() {
  const orders = OrderManager.getCompletedOrders(historyFilters);
  UIRenderer.renderHistoryView(orders, OrderManager.getStatusConfig, historyFilters, historyActiveTab);
}

window._onHistoryFilterChange = function () {
  const searchInput = document.getElementById('historySearchInput');
  const dateFilter = document.getElementById('historyDateFilter');
  const sortFilter = document.getElementById('historySortFilter');
  const dateFrom = document.getElementById('historyDateFrom');
  const dateTo = document.getElementById('historyDateTo');

  historyFilters = {
    query: searchInput ? searchInput.value : '',
    dateRange: dateFilter ? dateFilter.value : 'all',
    sort: sortFilter ? sortFilter.value : 'newest',
    dateFrom: dateFrom ? dateFrom.value : '',
    dateTo: dateTo ? dateTo.value : ''
  };

  renderHistoryView();
};

// Switch between Completed and Trash sub-tabs inside History
window._switchHistoryTab = function (tab) {
  historyActiveTab = tab;
  const completedPanel = document.getElementById('historyCompletedPanel');
  const trashPanel = document.getElementById('historyTrashPanel');
  const tabs = document.querySelectorAll('.history-tab');

  // Update tab active states
  tabs.forEach(btn => {
    const isActive = btn.textContent.trim().toLowerCase().includes(tab);
    btn.classList.toggle('active', isActive);
  });

  if (completedPanel) completedPanel.style.display = tab === 'completed' ? '' : 'none';
  if (trashPanel) trashPanel.style.display = tab === 'trash' ? '' : 'none';

  if (tab === 'trash') window._renderTrashPanel();
};

// ── TRASH PANEL (within History) ──────────────────────────

function renderTrashPanel() {
  const orders = OrderManager.getTrashOrders();
  UIRenderer.renderTrashPanel(orders);
}

window._renderTrashPanel = renderTrashPanel;

// Restore a single order (existing per-item button)
window._restoreOrder = function (orderId) {
  OrderManager.restoreOrder(orderId);
  storage.saveAll(OrderManager.toJSON());
  UIRenderer.showToast('Order restored', 'success');
  renderTrashPanel();
};

// Single-item permanent delete (per-item Delete button)
window._permanentlyDeleteSingle = function (orderId) {
  if (!confirm('Permanently delete this order? This cannot be undone.')) return;
  OrderManager.permanentlyDelete(orderId);
  storage.saveAll(OrderManager.toJSON());
  UIRenderer.showToast('Order permanently deleted');
  renderTrashPanel();
};

// Legacy alias kept in case any reference survives
window._permanentlyDelete = window._permanentlyDeleteSingle;

// ── TRASH BATCH SELECTION ─────────────────────────────────

window._onTrashSelectAll = function (checkbox) {
  const checks = document.querySelectorAll('.trash-item-check');
  checks.forEach(c => { c.checked = checkbox.checked; });
  _updateDeleteSelectedBtn();
};

window._onTrashSelectionChange = function () {
  const checks = document.querySelectorAll('.trash-item-check');
  const selectAll = document.getElementById('trashSelectAll');
  const allChecked = [...checks].every(c => c.checked);
  const anyChecked = [...checks].some(c => c.checked);
  if (selectAll) selectAll.checked = allChecked && checks.length > 0;
  _updateDeleteSelectedBtn(anyChecked);
};

function _updateDeleteSelectedBtn(anyChecked) {
  const btn = document.getElementById('trashDeleteSelectedBtn');
  if (!btn) return;
  const hasSelection = anyChecked !== undefined
    ? anyChecked
    : [...document.querySelectorAll('.trash-item-check')].some(c => c.checked);
  btn.disabled = !hasSelection;
}

window._deleteSelected = function () {
  const checked = [...document.querySelectorAll('.trash-item-check:checked')];
  if (!checked.length) return;

  const count = checked.length;
  const label = `${count} selected order${count === 1 ? '' : 's'}`;
  if (!confirm(`Permanently delete ${label}?\n\nThis action cannot be undone.`)) return;

  checked.forEach(el => {
    const id = parseInt(el.dataset.id, 10);
    OrderManager.permanentlyDelete(id);
  });

  storage.saveAll(OrderManager.toJSON());
  UIRenderer.showToast(`${count} order${count === 1 ? '' : 's'} permanently deleted`);
  renderTrashPanel();
};

// ── HISTORY COMPLETED BATCH SELECTION ─────────────────────

window._onHistorySelectAll = function (checkbox) {
  const checks = document.querySelectorAll('.history-item-check');
  checks.forEach(c => { c.checked = checkbox.checked; });
  _updateHistoryDeleteSelectedBtn();
};

window._onHistorySelectionChange = function () {
  const checks = document.querySelectorAll('.history-item-check');
  const selectAll = document.getElementById('historySelectAll');
  const allChecked = [...checks].every(c => c.checked);
  const anyChecked = [...checks].some(c => c.checked);
  if (selectAll) selectAll.checked = allChecked && checks.length > 0;
  _updateHistoryDeleteSelectedBtn(anyChecked);
};

function _updateHistoryDeleteSelectedBtn(anyChecked) {
  const btn = document.getElementById('historyDeleteSelectedBtn');
  if (!btn) return;
  const hasSelection = anyChecked !== undefined
    ? anyChecked
    : [...document.querySelectorAll('.history-item-check')].some(c => c.checked);
  btn.disabled = !hasSelection;
}

window._deleteHistorySelected = function () {
  const checked = [...document.querySelectorAll('.history-item-check:checked')];
  if (!checked.length) return;

  const count = checked.length;
  const label = `${count} selected order${count === 1 ? '' : 's'}`;
  if (!confirm(`Move ${label} to trash?`)) return;

  checked.forEach(el => {
    const id = parseInt(el.dataset.id, 10);
    OrderManager.deleteOrder(id);
  });

  storage.saveAll(OrderManager.toJSON());
  UIRenderer.showToast(`${count} order${count === 1 ? '' : 's'} moved to trash`);
  renderHistoryView();
};

// ── STATUS MANAGEMENT ─────────────────────────────────────

function setOrderStatus(orderId, newStatus) {
  // Close any open dropdown
  _closeAllStatusDropdowns();

  const prevStatus = OrderManager.getOrder(orderId)?.status;
  if (prevStatus === newStatus) return;

  const success = OrderManager.setStatus(orderId, newStatus);
  if (!success) return;

  storage.saveAll(OrderManager.toJSON());

  if (currentView === 'ordersListView') {
    const orders = OrderManager.getAllOrders();
    UIRenderer.renderOrdersList(orders, OrderManager.getStatusConfig);
  } else if (currentView === 'orderDetailView') {
    const order = OrderManager.getOrder(orderId);
    if (order) {
      UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
    } else {
      // Order was moved to history (completed) or was completed and moved back
      showOrdersList();
    }
  }

  const cfg = OrderManager.getStatusConfig(newStatus);
  UIRenderer.showToast(`Status updated to ${cfg.label}`, 'success');
}

window._setOrderStatus = setOrderStatus;

// Dropdown toggle
window._toggleStatusDropdown = function(orderId, event) {
  event.stopPropagation();
  const existing = document.querySelector('.status-dropdown.open');
  if (existing) existing.classList.remove('open');

  const wrap = document.getElementById('statusDropdown_' + orderId);
  if (!wrap) return;

  if (existing && existing.id === 'statusDropdown_' + orderId) {
    // Already open, close it
    wrap.classList.remove('open');
    return;
  }

  wrap.classList.add('open');
};

function _closeAllStatusDropdowns() {
  document.querySelectorAll('.status-dropdown.open').forEach(d => d.classList.remove('open'));
}

// Close dropdowns on outside click
document.addEventListener('click', function(e) {
  if (!e.target.closest('.status-dropdown-wrap')) {
    _closeAllStatusDropdowns();
  }
});

// Keep legacy alias for any surviving references
window._cycleStatus = function(orderId) {
  // Fallback: cycle to next status
  const order = OrderManager.getOrder(orderId);
  if (!order) return;
  const seq = ['pending', 'picking', 'completed'];
  const idx = seq.indexOf(order.status);
  const next = seq[(idx + 1) % seq.length];
  setOrderStatus(orderId, next);
};

// ── DELETE ORDER ──────────────────────────────────────────

function deleteOrder(orderId) {
  if (!confirm('Move this order to trash?')) return;

  OrderManager.deleteOrder(orderId);
  storage.saveAll(OrderManager.toJSON());
  UIRenderer.showToast('Order moved to trash');
  UIRenderer.hidePickingList();

  if (currentView === 'orderDetailView') {
    showOrdersList();
  } else if (currentView === 'ordersListView') {
    const orders = OrderManager.getAllOrders();
    UIRenderer.renderOrdersList(orders, OrderManager.getStatusConfig);
  }
}

window._deleteOrder = deleteOrder;

// ── ADD PRODUCTS SEARCH (within an order) ─────────────────

function openSearch(orderId) {
  OrderManager.setCurrentOrder(orderId);
  const order = OrderManager.getOrder(orderId);
  if (!order) return;

  switchTo('searchView');
  orderSearchQuery = '';
  orderSearchCategory = 'All';

  UIRenderer.renderSearchView(order);
  renderOrderSearchCategories();

  const input = document.getElementById('searchInput');
  if (input) {
    input.value = '';
    input.addEventListener('input', onOrderSearchInput);
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.target.value = ''; onOrderSearchInput(); }
    });
    setTimeout(() => input.focus(), 100);
  }

  const resultsEl = document.getElementById('searchResults');
  if (resultsEl) resultsEl.innerHTML = '';
}

window._openSearch = openSearch;

function closeSearch() {
  const orderId = OrderManager.getCurrentOrder()?.id;
  if (orderId) {
    openOrderDetail(orderId);
    refreshPickingListIfVisible();
  } else {
    showOrdersList();
  }
}

window._closeSearch = closeSearch;

function onOrderSearchInput() {
  const q = document.getElementById('searchInput')?.value || '';
  orderSearchQuery = q;
  renderOrderSearchResults();
}

function renderOrderSearchCategories() {
  const cats = SearchManager.getCategories();
  UIRenderer.renderCategoryPills('catPills', cats, orderSearchCategory, 'window._setOrderSearchCategory');
}

window._setOrderSearchCategory = function (cat) {
  orderSearchCategory = cat;
  SearchManager.setCategory(cat);
  renderOrderSearchCategories();
  renderOrderSearchResults();
};

function renderOrderSearchResults() {
  const shouldShow = orderSearchQuery.trim().length > 0 || orderSearchCategory !== 'All';
  const resultsEl = document.getElementById('searchResults');

  if (!shouldShow) {
    if (resultsEl) resultsEl.innerHTML = '';
    return;
  }

  SearchManager.setCategory(orderSearchCategory);
  const results = SearchManager.search(orderSearchQuery);
  UIRenderer.renderSearchResults('searchResults', results, SearchManager.formatShort, 'window._selectProductForOrder');
}

// ── ADD PRODUCT TO ORDER ──────────────────────────────────

function selectProductForOrder(productId) {
  selectedProduct = SearchManager.getProduct(productId);
  if (!selectedProduct) return;
  UIRenderer.openProductModal(selectedProduct, SearchManager.formatFull);
}

window._selectProductForOrder = selectProductForOrder;

function handleAddToOrder() {
  if (!selectedProduct) return;

  const qty = UIRenderer.getModalQty();
  const order = OrderManager.getCurrentOrder();
  if (!order) {
    UIRenderer.showToast('No active order', 'warn');
    return;
  }

  const result = OrderManager.addItem(order.id, selectedProduct, qty);
  storage.saveAll(OrderManager.toJSON());

  if (result.action === 'updated') {
    UIRenderer.showToast(`Updated: ${result.item.name} → ${result.item.qty} units`, 'success');
  } else {
    UIRenderer.showToast(`Added: ${selectedProduct.name}`, 'success');
  }

  UIRenderer.closeModal();
  selectedProduct = null;
  renderOrderSearchResults();

  // Return focus to search input so the user can immediately search for the next product.
  setTimeout(() => {
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.focus();
  }, 50);
}

window.addToList = handleAddToOrder;

// ── ITEM MANAGEMENT ───────────────────────────────────────

function stepItemQty(orderId, productId, delta) {
  const order = OrderManager.getOrder(orderId);
  const item = order?.items.find(i => i.productId === productId);
  if (!item) return;

  const newQty = item.qty + delta;
  if (newQty < 1) return;

  OrderManager.updateItemQty(orderId, productId, newQty);
  storage.saveAll(OrderManager.toJSON());

  if (currentView === 'orderDetailView') {
    UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
  }

  refreshPickingListIfVisible();
}

window._stepItemQty = stepItemQty;

function removeItem(orderId, productId) {
  const order = OrderManager.getOrder(orderId);
  const item = order.items.find(i => i.productId === productId);
  const name = item ? item.name : 'Item';

  OrderManager.removeItem(orderId, productId);
  storage.saveAll(OrderManager.toJSON());
  UIRenderer.showToast(`Removed: ${name}`);

  if (currentView === 'orderDetailView') {
    UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
  }

  refreshPickingListIfVisible();
}

window._removeItem = removeItem;

// ── PICKING LIST ──────────────────────────────────────────

function generatePickingList(orderId) {
  const order = OrderManager.getOrder(orderId);
  if (!order) return;

  if (!_hasCustomerDetails(order)) {
    _promptCustomerDetails('pickingList', orderId);
    return;
  }

  _doGeneratePickingList(orderId);
}

function _doGeneratePickingList(orderId) {
  const pickingList = OrderManager.generatePickingList(orderId);
  if (!pickingList) {
    UIRenderer.showToast('No items in this order', 'warn');
    return;
  }

  window._currentPickingList = pickingList;
  UIRenderer.renderPickingList(pickingList, SearchManager.formatShort);
  UIRenderer.showToast('Picking list generated', 'success');

  setTimeout(() => {
    document.getElementById('pickSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 30);
}

window._generatePickingList = generatePickingList;

function editOrderFromPickingList(orderId) {
  scrollMemory.orderDetailView = window.scrollY;
  openOrderDetail(orderId);
}

window._editOrderFromPickingList = editOrderFromPickingList;

function refreshPickingListIfVisible() {
  const section = document.getElementById('pickSection');
  if (section && section.style.display !== 'none') {
    const order = OrderManager.getCurrentOrder();
    if (order) {
      const pickingList = OrderManager.generatePickingList(order.id);
      if (pickingList) {
        window._currentPickingList = pickingList;
        UIRenderer.renderPickingList(pickingList, SearchManager.formatShort);
      }
    }
  }
}

window._refreshPickingListIfVisible = refreshPickingListIfVisible;

function closePickingList() {
  UIRenderer.hidePickingList();
}

window._closePickingList = closePickingList;

// ── PDF EXPORTS ─────────────────────────────────────────

const PDF_TABLE_CSS = `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, sans-serif; padding: 24px; color: #111; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
    h1 { font-size: 20px; font-weight: 700; margin-bottom: 2px; }
    .meta { font-size: 11px; color: #777; }
    .status-pill { display: inline-block; padding: 3px 10px; border-radius: 12px; font-size: 11px; font-weight: 600; text-transform: uppercase; }
    .route-note { background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 6px; padding: 8px 12px; margin-bottom: 10px; font-size: 11px; color: #0369a1; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; table-layout: auto; }
    th { background: #1c2b3a; color: #fff; padding: 7px 12px; font-size: 10px;
         text-align: left; text-transform: uppercase; letter-spacing: .06em; }
    td { padding: 6px 12px; border-bottom: 1px solid #e5e5e5; font-size: 13px; }
    th:nth-child(1), td:nth-child(1) { width: 1%; white-space: nowrap; text-align: center; color: #555; }
    th:nth-child(3), td:nth-child(3) { width: 1%; white-space: nowrap; font-family: monospace; font-size: 12px; }
    th:nth-child(4), td:nth-child(4) { width: 1%; white-space: nowrap; text-align: center; font-weight: 600; }
    tr:last-child td { border-bottom: 2px solid #1c2b3a; }
    tr:nth-child(even) { background: #f8f8f8; }
    tr:nth-child(odd)  { background: #ffffff; }
    .footer { margin-top: 16px; font-size: 10px; color: #aaa; text-align: right; }
    .print-btn { margin-top: 16px; padding: 8px 20px; background: #2563eb; color: #fff;
      border: none; border-radius: 6px; font-size: 13px; cursor: pointer; }
    @media print { .print-btn, .no-print { display: none !important; } }`;

function exportOrderPDF(orderId) {
  const order = OrderManager.getOrder(orderId);
  if (!order || !order.items.length) {
    UIRenderer.showToast('No items to export', 'warn');
    return;
  }

  if (!_hasCustomerDetails(order)) {
    _promptCustomerDetails('pdf', orderId);
    return;
  }

  _doExportOrderPDF(orderId);
}

function _doExportOrderPDF(orderId) {
  const order = OrderManager.getOrder(orderId);
  if (!order || !order.items.length) {
    UIRenderer.showToast('No items to export', 'warn');
    return;
  }

  const cfg = OrderManager.getStatusConfig(order.status);
  const dateStr = new Date(order.createdAt).toLocaleString('en-IN', {
    dateStyle: 'medium', timeStyle: 'short'
  });

  const rows = order.items.map((p, i) => `
    <tr>
      <td>${i + 1}</td>
      <td><strong>${p.name}</strong></td>
      <td>${SearchManager.formatShort(p)}</td>
      <td>${p.qty}</td>
    </tr>`
  ).join('');

  const phoneRow = order.phone ? `<div style="margin-top:4px;font-size:13px;color:#555">Phone: ${order.phone}</div>` : '';
  const notesRow = order.notes ? `<div style="margin-top:4px;font-size:13px;color:#555;font-style:italic">Notes: ${order.notes}</div>` : '';
  const displayName = order.customerName || 'Walk-in';

  const w = window.open('', '_blank');
  w.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Order ${order.ref} — ${displayName}</title>
  <style>${PDF_TABLE_CSS}</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>Order ${order.ref}</h1>
      <div style="font-size:14px;font-weight:600;margin-top:2px">${displayName}</div>
      ${phoneRow}
      ${notesRow}
      <div class="meta" style="margin-top:4px">${dateStr} &nbsp;|&nbsp; ${order.items.length} product(s)</div>
    </div>
    <div>
      <span class="status-pill" style="background:${cfg.bg};color:${cfg.color};border:1px solid ${cfg.color}">${cfg.label}</span>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Product Name</th>
        <th>Location</th>
        <th>Req Qty</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="footer">RackFinder — Hardware Store Operations</div>
  <div class="no-print">
    <button class="print-btn" onclick="window.print()">🖨 Print / Save as PDF</button>
  </div>
</body>
</html>`);
  w.document.close();
}

window._exportOrderPDF = exportOrderPDF;
window._promptCustomerDetails = _promptCustomerDetails;
window.handleSkipCustomerDetails = handleSkipCustomerDetails;

function exportPickingListPDF() {
  const pl = window._currentPickingList;
  if (!pl || !pl.items.length) {
    UIRenderer.showToast('Generate picking list first', 'warn');
    return;
  }

  const rows = pl.items.map((p, i) => `
    <tr>
      <td>${i + 1}</td>
      <td><strong>${p.name}</strong></td>
      <td>${SearchManager.formatShort(p)}</td>
      <td>${p.qty}</td>
    </tr>`
  ).join('');

  const now = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  const displayName = pl.customerName || 'Walk-in';

  const w = window.open('', '_blank');
  w.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Picking List — ${displayName} — ${now}</title>
  <style>${PDF_TABLE_CSS}</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>Picking List</h1>
      <div style="font-size:14px;font-weight:500;margin-top:2px">${displayName} — Ref: ${pl.ref}</div>
      <div class="meta">Generated: ${now} &nbsp;|&nbsp; ${pl.items.length} product(s)</div>
    </div>
  </div>
  <div class="route-note">
    <strong>📍 Optimized route:</strong> Items are sorted by Rack → Row → Column for efficient picking.
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Product Name</th>
        <th>Location</th>
        <th>Req Qty</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="footer">RackFinder — Hardware Store Operations</div>
  <div class="no-print">
    <button class="print-btn" onclick="window.print()">🖨 Print / Save as PDF</button>
  </div>
</body>
</html>`);
  w.document.close();
}

window._exportPickingListPDF = exportPickingListPDF;

// ── MODAL HANDLERS ────────────────────────────────────────

function closeModal(e) {
  if (e && e.target !== document.getElementById('modalWrap')) return;
  UIRenderer.closeModal();
  selectedProduct = null;
}

function closeModalBtn() {
  UIRenderer.closeModal();
  selectedProduct = null;
}

function closeNewOrderModalBtn() {
  UIRenderer.closeNewOrderModal();
}

function stepModalQty(delta) {
  const current = UIRenderer.getModalQty();
  UIRenderer.setModalQty(current + delta);
}

window._stepModalQty = stepModalQty;

// ── EDITABLE QTY HANDLERS (order detail stepper) ──────────

// Called when Enter is pressed or Arrow keys change value in an item stepper input.
// The input's onkeydown already updated its value — we just need to persist it.
window._onQtyInputCommit = function (input) {
  const raw = parseInt(input.value, 10);
  const safe = isNaN(raw) || raw < 1 ? 1 : raw;
  input.value = safe;

  // Resolve orderId and productId from sibling buttons' onclick attributes
  const stepper = input.closest('.qty-stepper');
  if (!stepper) return;
  const decBtn = stepper.querySelector('.qty-btn');
  if (!decBtn) return;

  // onclick is e.g. "event.stopPropagation();window._stepItemQty(3, 12, -1)"
  const match = decBtn.getAttribute('onclick').match(/_stepItemQty\((\d+),\s*(\d+)/);
  if (!match) return;

  const orderId = parseInt(match[1], 10);
  const productId = parseInt(match[2], 10);

  OrderManager.updateItemQty(orderId, productId, safe);
  storage.saveAll(OrderManager.toJSON());
  refreshPickingListIfVisible();
};

// Restore previous valid value if field is left empty or invalid.
window._onQtyInputBlur = function (input) {
  const raw = parseInt(input.value, 10);
  if (isNaN(raw) || raw < 1) {
    // Recover from OrderManager
    const stepper = input.closest('.qty-stepper');
    const decBtn = stepper ? stepper.querySelector('.qty-btn') : null;
    if (decBtn) {
      const match = decBtn.getAttribute('onclick').match(/_stepItemQty\((\d+),\s*(\d+)/);
      if (match) {
        const order = OrderManager.getOrder(parseInt(match[1], 10));
        const item = order?.items.find(i => i.productId === parseInt(match[2], 10));
        input.value = item ? item.qty : 1;
        return;
      }
    }
    input.value = 1;
  } else {
    window._onQtyInputCommit(input);
  }
};

// ── MODAL: Enter key adds product, then returns focus to search ──

// Prevent duplicate Enter submissions
let _modalAddPending = false;

window._modalQtyCommitAndAdd = function () {
  if (_modalAddPending) return;
  if (!selectedProduct) return;
  _modalAddPending = true;

  // Normalise the qty input value before reading
  const el = document.getElementById('mQtyValue');
  if (el) {
    const v = parseInt(el.value, 10);
    el.value = isNaN(v) || v < 1 ? 1 : v;
  }

  handleAddToOrder();
  _modalAddPending = false;

  // Return focus to the order search input (keyboard efficiency)
  setTimeout(() => {
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.focus();
  }, 50);
};
