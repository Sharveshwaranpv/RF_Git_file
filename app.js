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
let productSearchSubcategory = 'All'; // Active subcategory filter
let orderSearchQuery = '';
let orderSearchCategory = 'All';
let historyFilters = { query: '', dateRange: 'all', sort: 'newest', dateFrom: '', dateTo: '' };
let navigationHistory = []; // Tracks navigation state history stack
let orderChosenForSession = false; // Tracks if order was selected/created during active product modal session
let workspaceCollapsed = localStorage.getItem('workspaceCollapsed') === 'true'; // Collapse/expand state of the Order Workspace sidebar
let itemsCollapsed = false; // Accordion state for active order items list
let expandedOrderId = null; // ID of the inline expanded order card in the Customer Orders list
let showLocation = localStorage.getItem('showLocation') === 'true'; // Toggle for showing rack location in product list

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
    navProducts.classList.toggle('active', currentView === 'productSearchView' && productSearchCategory === 'All');
  }
  const navInventory = document.getElementById('sidebarInventory');
  if (navInventory) {
    navInventory.classList.toggle('active', currentView === 'inventoryView');
  }
  const navHistory = document.getElementById('sidebarNavHistory');
  if (navHistory) {
    navHistory.classList.toggle('active', currentView === 'historyView');
  }

  // Update category items structure
  renderSidebarCategories();

  // Update category and subcategory active states dynamically on existing DOM elements
  const groups = document.querySelectorAll('.sidebar-cat-group');
  groups.forEach(group => {
    const btn = group.querySelector('.sidebar-item');
    const arrow = group.querySelector('.cat-arrow');
    const wrapper = group.querySelector('.sidebar-sub-wrapper');
    if (!btn) return;

    const span = btn.querySelector('span');
    const catName = span ? span.textContent.trim() : btn.textContent.trim();
    
    const isCatActive = currentView === 'productSearchView' && catName === productSearchCategory;
    btn.classList.toggle('active', isCatActive);
    
    if (arrow) {
      arrow.classList.toggle('open', isCatActive);
    }
    if (wrapper) {
      wrapper.classList.toggle('expanded', isCatActive);
      
      const subButtons = wrapper.querySelectorAll('.sidebar-sub-item');
      subButtons.forEach(subBtn => {
        const subName = subBtn.textContent.trim();
        const isSubActive = productSearchSubcategory === subName || (subName === 'All Paint' && productSearchSubcategory === 'All');
        subBtn.classList.toggle('active', isSubActive);
      });
    }
  });
}

function renderSidebarCategories() {
  const container = document.getElementById('sidebarCategories');
  if (!container) return;

  // Preserve DOM nodes to allow smooth CSS accordion slide animations
  if (container.children.length > 0) return;

  const cats = SearchManager.getCategories();
  const isProductView = currentView === 'productSearchView';

  container.innerHTML = cats.map(c => {
    const isActive = isProductView && c === productSearchCategory;
    
    let subHtml = '';
    if (c === 'Paint') {
      const subcats = ['All Paint', 'Interior', 'Exterior', 'Primer'];
      const isExpanded = isProductView && productSearchCategory === 'Paint';
      
      const subItemsHtml = subcats.map(sc => {
        const isSubActive = productSearchSubcategory === sc || (sc === 'All Paint' && productSearchSubcategory === 'All');
        const scValue = sc === 'All Paint' ? 'All' : sc;
        return `<button class="sidebar-sub-item${isSubActive ? ' active' : ''}" onclick="event.stopPropagation(); window._setProductSubcategory('${scValue}')">${sc}</button>`;
      }).join('');
      
      subHtml = `
        <div class="sidebar-sub-wrapper${isExpanded ? ' expanded' : ''}">
          <div class="sidebar-sub-content">
            ${subItemsHtml}
          </div>
        </div>`;
    }

    return `
      <div class="sidebar-cat-group">
        <button class="sidebar-item${isActive ? ' active' : ''}" onclick="window._setProductCategory('${c}')" style="display:flex; align-items:center; width:100%;">
          <span>${c}</span>
          ${c === 'Paint' ? `<i class="ti ti-chevron-down cat-arrow${isActive ? ' open' : ''}" style="font-size:12px; margin-left:auto; transition: transform 0.2s"></i>` : ''}
        </button>
        ${subHtml}
      </div>`;
  }).join('');
}

window.showProductSearchAll = function () {
  showProductSearch({ category: 'All', subcategory: 'All', query: '' });
};


// ── BOOT ──────────────────────────────────────────────────

function initServices() {
  // Phase 1: ProductService auto-initializes from database.js
  // InventoryService and PurchaseService are dormant until activated
  console.log('[StorePilot] Phase 1 services initialized');

  // Phase 2: Try to connect Firestore
  if (typeof FirebaseConfig !== 'undefined') {
    const connected = FirebaseConfig.init();
    if (connected && typeof DBAdapter !== 'undefined') {
      DBAdapter.connectFirestore(FirebaseConfig.getDb());
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initServices();
  const saved = storage.loadAll();
  OrderManager.init(saved);
  if (typeof ProductStatsService !== 'undefined') ProductStatsService.init();

  // Async: try loading products from Firestore (UI already works from local cache)
  if (typeof ProductService !== 'undefined' && typeof DBAdapter !== 'undefined' && DBAdapter.isFirestoreAvailable()) {
    ProductService.loadProductsFromFirestore().then(ok => {
      if (ok) {
        console.log('[StorePilot] Products loaded from Firestore — UI refreshed');
        // Re-render current view to reflect Firestore data
        if (typeof renderProductSearchResults === 'function') renderProductSearchResults();
      }
    }).catch(() => {});
  }

  // Set default active order if none is selected
  if (!OrderManager.getCurrentOrder()) {
    const activeOrders = OrderManager.getAllOrders();
    if (activeOrders.length > 0) {
      OrderManager.setCurrentOrder(activeOrders[0].id);
    }
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const selectorModal = document.getElementById('orderSelectorModal');
      if (selectorModal && selectorModal.style.display !== 'none') {
        selectorModal.classList.remove('open');
        selectorModal.style.display = 'none';
      }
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

  // Initialize Workspace Resizing
  const workspaceEl = document.getElementById('orderWorkspace');
  const resizerEl = document.getElementById('workspaceResizer');
  if (workspaceEl && resizerEl) {
    const storedWidth = localStorage.getItem('storepilot_workspace_width');
    if (storedWidth) {
      document.documentElement.style.setProperty('--workspace-w', storedWidth + 'px');
    } else {
      document.documentElement.style.setProperty('--workspace-w', '260px');
    }

    resizerEl.addEventListener('mousedown', e => {
      e.preventDefault();
      e.stopPropagation();
      resizerEl.classList.add('resizing');
      document.body.style.cursor = 'ew-resize';
      workspaceEl.style.transition = 'none';

      function onMouseMove(moveEvent) {
        let newWidth = window.innerWidth - moveEvent.clientX;
        if (newWidth < 180) newWidth = 180;
        if (newWidth > window.innerWidth * 0.8) newWidth = window.innerWidth * 0.8;
        document.documentElement.style.setProperty('--workspace-w', newWidth + 'px');
        localStorage.setItem('storepilot_workspace_width', newWidth);
      }

      function onMouseUp() {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        resizerEl.classList.remove('resizing');
        document.body.style.cursor = '';
        workspaceEl.style.transition = '';
      }

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  }

  showProductSearch();
  initLocationToggle();
  console.log('[StorePilot] Phase 2.1 initialized. Active orders:', OrderManager.getAllOrders().length,
    'History:', OrderManager.getCompletedOrders().length,
    'Trash:', OrderManager.getTrashOrders().length);
});

// ── VIEW NAVIGATION WITH SCROLL MEMORY ────────────────────

function saveScroll() {
  scrollMemory[currentView] = window.scrollY;
}

function pushNavigationState() {
  const currentOrderId = OrderManager.getCurrentOrder()?.id;
  const currentState = {
    view: currentView,
    orderId: (currentView === 'orderDetailView' || currentView === 'searchView') ? currentOrderId : null,
    historyTab: currentView === 'historyView' ? historyActiveTab : null,
    productSearchCategory: productSearchCategory,
    productSearchSubcategory: productSearchSubcategory,
    productSearchQuery: productSearchQuery
  };
  
  if (navigationHistory.length > 0) {
    const top = navigationHistory[navigationHistory.length - 1];
    const isSame = top.view === currentState.view &&
                   top.orderId === currentState.orderId &&
                   top.historyTab === currentState.historyTab &&
                   top.productSearchCategory === currentState.productSearchCategory &&
                   top.productSearchSubcategory === currentState.productSearchSubcategory &&
                   top.productSearchQuery === currentState.productSearchQuery;
    if (isSame) return;
  }
  
  navigationHistory.push(currentState);
}

function updateBackButtonVisibility() {
  const hasHistory = navigationHistory.length > 0;
  document.querySelectorAll('.global-back-btn').forEach(btn => {
    btn.disabled = !hasHistory;
  });
}

function switchTo(viewName, params = {}, isBack = false) {
  saveScroll();

  if (!isBack) {
    pushNavigationState();
  }

  if (params.category !== undefined) {
    productSearchCategory = params.category;
    SearchManager.setCategory(productSearchCategory);
  }
  if (params.subcategory !== undefined) {
    productSearchSubcategory = params.subcategory;
  }
  if (params.query !== undefined) {
    productSearchQuery = params.query;
  }

  currentView = viewName;
  UIRenderer.showView(viewName);
  updateSidebarActiveState();
  updateWorkspaceLayout();
  window.scrollTo({ top: scrollMemory[viewName], behavior: 'instant' });
  updateBackButtonVisibility();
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

function showProductSearch(params = {}, isBack = false) {
  let actualParams = {};
  let actualIsBack = false;
  if (typeof params === 'boolean') {
    actualIsBack = params;
  } else {
    actualParams = params;
    actualIsBack = isBack;
  }

  switchTo('productSearchView', actualParams, actualIsBack);
  UIRenderer.hidePickingList();

  const input = document.getElementById('productSearchInput');
  if (input) {
    input.value = productSearchQuery;
    const newInput = input.cloneNode(true);
    input.parentNode.replaceChild(newInput, input);
    newInput.addEventListener('input', onProductSearchInput);
    newInput.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.target.value = ''; onProductSearchInput(); }
      if (e.key === 'Enter') { e.preventDefault(); onProductSearchInput(); e.target.blur(); }
    });
  }

  renderProductSearchResults();
  renderOrderWorkspace();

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
  const isSame = productSearchCategory === cat;
  const targetCat = isSame ? 'All' : cat;

  // Directly update classes in DOM to trigger smooth CSS animations
  const groups = document.querySelectorAll('.sidebar-cat-group');
  groups.forEach(group => {
    const btn = group.querySelector('.sidebar-item');
    const arrow = group.querySelector('.cat-arrow');
    const wrapper = group.querySelector('.sidebar-sub-wrapper');
    if (!btn) return;
    
    const span = btn.querySelector('span');
    const catName = span ? span.textContent.trim() : btn.textContent.trim();
    
    if (catName === cat) {
      if (isSame) {
        btn.classList.remove('active');
        if (arrow) arrow.classList.remove('open');
        if (wrapper) wrapper.classList.remove('expanded');
      } else {
        btn.classList.add('active');
        if (arrow) arrow.classList.add('open');
        if (wrapper) wrapper.classList.add('expanded');
      }
    } else {
      btn.classList.remove('active');
      if (arrow) arrow.classList.remove('open');
      if (wrapper) wrapper.classList.remove('expanded');
    }
  });

  requestAnimationFrame(() => {
    showProductSearch({ category: targetCat, subcategory: 'All' });
    if (window.innerWidth <= 768) closeSidebar();
  });
};

window._setProductSubcategory = function (subcat) {
  showProductSearch({ subcategory: subcat });
  if (window.innerWidth <= 768) closeSidebar();
};

window._toggleLocation = function (checked) {
  showLocation = checked;
  localStorage.setItem('showLocation', checked);
  
  const resultsEl = document.getElementById('productSearchResults');
  if (resultsEl) {
    resultsEl.classList.toggle('show-locations', checked);
  }
};

function initLocationToggle() {
  const cb = document.getElementById('locationToggle');
  if (cb) cb.checked = showLocation;
  
  const resultsEl = document.getElementById('productSearchResults');
  if (resultsEl) {
    resultsEl.classList.toggle('show-locations', showLocation);
  }
}

function renderProductSearchResults() {
  const resultsEl = document.getElementById('productSearchResults');
  if (!resultsEl) return;

  SearchManager.setCategory(productSearchCategory);
  let results = SearchManager.search(productSearchQuery, productSearchSubcategory);

  // If "All" is selected and no search query, sort by priority
  if (productSearchCategory === 'All' && !productSearchQuery.trim()) {
    results = sortProductsByPriority(results);
  }

  UIRenderer.renderSearchResults('productSearchResults', results, SearchManager.formatShort, 'window._selectProductForQuickView', showLocation);
}

// Sort products by priority: recently ordered first, then by category popularity
function sortProductsByPriority(products) {
  // Category priority for high-demand products (common hardware store categories)
  const categoryPriority = {
    'Hardware': 1, 'Paint': 2, 'Electrical': 3, 'Plumbing': 4,
    'Fasteners': 5, 'Tools': 6, 'Chemicals': 7, 'Accessories': 8, 'Materials': 9
  };

  return [...products].sort((a, b) => {
    const statsA = typeof ProductStatsService !== 'undefined' ? ProductStatsService.getRankScore(a.id) : { score: 0, count: 0 };
    const statsB = typeof ProductStatsService !== 'undefined' ? ProductStatsService.getRankScore(b.id) : { score: 0, count: 0 };

    // 1. Recently ordered first (decayed recency score)
    if (statsA.score !== statsB.score) return statsB.score - statsA.score;
    if (statsA.count !== statsB.count) return statsB.count - statsA.count;
    if (statsA.count > 0 && statsB.count === 0) return -1;
    if (statsA.count === 0 && statsB.count > 0) return 1;

    // 2. Fall back to category priority
    const priA = categoryPriority[a.cat] || 99;
    const priB = categoryPriority[b.cat] || 99;
    if (priA !== priB) return priA - priB;

    // 3. Finally sort by name (using natural sorting for sizes)
    return (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' });
  });
}

function selectProductForQuickView(productId) {
  selectedProduct = SearchManager.getProduct(productId);
  if (!selectedProduct) return;
  UIRenderer.openProductModal(selectedProduct, SearchManager.formatFull);
}

window._selectProductForQuickView = selectProductForQuickView;

window._resetOrderChosenForSession = function () {
  orderChosenForSession = false;
};

window._createOrderAndAdd = function () {
  const order = OrderManager.createOrder({ customerName: '', phone: '', notes: '' });
  storage.saveAll(OrderManager.toJSON());
  
  OrderManager.setCurrentOrder(order.id);
  window._closeOrderSelector();
  
  addProductToActiveOrder(order.id);
};

window._selectOrderAndAdd = function (orderId) {
  OrderManager.setCurrentOrder(orderId);
  window._closeOrderSelector();
  
  addProductToActiveOrder(orderId);
};

window._closeOrderSelector = function () {
  const selectorModal = document.getElementById('orderSelectorModal');
  if (selectorModal) {
    selectorModal.classList.remove('open');
    setTimeout(() => { selectorModal.style.display = 'none'; }, 200);
  }
};

function addProductToActiveOrder(orderId) {
  if (!selectedProduct) return;
  const qty = UIRenderer.getModalQty();
  const unitSelect = document.getElementById('mUnitSelect');
  const unitId = unitSelect ? unitSelect.value : 'piece';
  const gradeEl = document.getElementById('mGradeSelect');
  const grade = (selectedProduct.cat === 'Plumbing' && gradeEl) ? gradeEl.value : null;
  const variant = _getModalVariant();
  
  const result = OrderManager.addItem(orderId, selectedProduct, qty, unitId, grade, variant);
  storage.saveAll(OrderManager.toJSON());

  const order = OrderManager.getOrder(orderId);
  const name = order ? (order.customerName || 'Walk-in') : '';
  UIRenderer.showToast(`✓ Added to ${name}`, 'success');

  UIRenderer.closeModal();
  selectedProduct = null;
  
  itemsCollapsed = false;
  
  renderOrderSearchResults();
  renderOrderWorkspace();
}

function renderActiveOrdersInSelector() {
  const container = document.getElementById('activeOrdersListBox');
  if (!container) return;

  const orders = OrderManager.getAllOrders();
  if (orders.length === 0) {
    container.innerHTML = `<div style="text-align: center; color: var(--text-3); font-size: 13px; padding: 16px 0;">No active orders found</div>`;
    return;
  }

  container.innerHTML = orders.map(o => {
    const name = o.customerName || 'Walk-in';
    const itemsCount = o.items ? o.items.length : 0;
    const dateStr = new Date(o.createdAt).toLocaleDateString();
    return `
      <div class="order-selector-item" onclick="window._selectOrderAndAdd(${o.id})" style="padding: 10px; border-bottom: 1px solid var(--border); cursor: pointer; display: flex; justify-content: space-between; align-items: center; transition: background 0.1s;">
        <div>
          <div style="font-weight: 500; font-size: 13px; color: var(--text);">${name}</div>
          <div style="font-size: 11px; color: var(--text-3);">Ref: ${o.ref} · ${dateStr}</div>
        </div>
        <span style="font-size: 11px; background: var(--blue-lt); color: var(--blue); padding: 2px 6px; border-radius: 4px; font-weight: 500;">
          ${itemsCount} items
        </span>
      </div>
    `;
  }).join('');
  
  const styleId = 'orderSelectorItemStyles';
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style');
    style.id = styleId;
    style.innerHTML = `
      .order-selector-item:last-child { border-bottom: none !important; }
      .order-selector-item:hover { background: var(--border) !important; }
    `;
    document.head.appendChild(style);
  }
}

// ── ORDERS LIST VIEW ──────────────────────────────────────

function showOrdersList(isBack = false) {
  const input = document.getElementById('productSearchInput');
  if (input) {
    HomeState.searchText = input.value;
  }
  HomeState.activeCategory = productSearchCategory;
  HomeState.scrollY = window.scrollY;

  switchTo('ordersListView', {}, isBack);
  UIRenderer.hidePickingList();

  const orders = OrderManager.getAllOrders();
  UIRenderer.renderOrdersList(orders, OrderManager.getStatusConfig, expandedOrderId, SearchManager.formatShort);

  requestAnimationFrame(() => {
    window.scrollTo(0, OrdersState.scrollY);
  });
}

window._showOrdersList = showOrdersList;

function renderOrderWorkspace() {
  updateWorkspaceLayout();

  const panel = document.getElementById('orderWorkspace');
  if (!panel) return;

  const order = OrderManager.getCurrentOrder();

  // Populate Active Orders List (top navigation list)
  const activeOrdersListEl = document.getElementById('wsActiveOrdersList');
  if (activeOrdersListEl) {
    const orders = OrderManager.getAllOrders();
    if (orders.length === 0) {
      activeOrdersListEl.innerHTML = `
        <div style="text-align: center; color: var(--text-3); font-size: 11px; padding: 12px 0;">No active orders</div>
      `;
    } else {
      activeOrdersListEl.innerHTML = orders.map(o => {
        const isActive = order && order.id === o.id;
        const name = o.customerName || 'Walk-in';
        return `
          <button class="sidebar-item${isActive ? ' active' : ''}" onclick="event.stopPropagation(); window._wsSelectOrder(${o.id})" style="padding: 6px 10px; font-size: 12px; font-weight: 500; height: 32px; display: flex; justify-content: space-between; align-items: center; border: none; background: transparent; width: 100%; border-radius: var(--radius-sm); text-align: left; cursor: pointer;">
            <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 130px; display: flex; align-items: center; gap: 4px;">
              <i class="ti ti-file-invoice" aria-hidden="true" style="font-size: 14px; flex-shrink: 0;"></i>
              <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 90px;">${name}</span>
              <i class="ti ti-pencil" onclick="event.stopPropagation(); window._wsEditCustomerNamePrompt(${o.id})" style="font-size:11px; opacity:0.6; cursor:pointer;" title="Edit name"></i>
            </span>
            <span style="font-size: 10px; opacity: 0.8; font-family: var(--mono); flex-shrink: 0;">Ref: ${o.ref}</span>
          </button>
        `;
      }).join('');
    }
  }

  const itemsHeaderEl = document.getElementById('wsItemsHeader');
  const itemsListEl = document.getElementById('wsItemsList');
  const totalItemsEl = document.getElementById('wsTotalItems');
  const collapsedCountEl = document.getElementById('wsCollapsedCount');

  if (!order) {
    if (itemsHeaderEl) itemsHeaderEl.textContent = 'Order Items';
    if (itemsListEl) {
      itemsListEl.innerHTML = `
        <div style="text-align: center; color: var(--text-3); font-size: 12px; padding: 24px 8px; border: 1px dashed var(--border); border-radius: var(--radius-sm);">
          No active order selected. Click an order above or click New.
        </div>
      `;
    }
    if (totalItemsEl) totalItemsEl.textContent = '0';
    if (collapsedCountEl) collapsedCountEl.textContent = '0';
    return;
  }

  const name = order.customerName || 'Walk-in';
  const items = order.items || [];
  const totalCount = items.reduce((sum, item) => sum + item.qty, 0);

  if (itemsHeaderEl) {
    itemsHeaderEl.innerHTML = `
      <span>Order Items — ${name}</span>
      <i class="ti ti-pencil" onclick="window._wsEditCustomerNamePrompt(${order.id})" style="font-size:11px; margin-left:6px; cursor:pointer; opacity:0.6; display:inline-block; vertical-align:middle;" title="Edit customer name"></i>
    `;
  }
  if (totalItemsEl) totalItemsEl.textContent = totalCount;
  if (collapsedCountEl) collapsedCountEl.textContent = totalCount;

  if (itemsListEl) {
    if (items.length === 0) {
      itemsListEl.innerHTML = `
        <div style="text-align: center; color: var(--text-3); font-size: 12px; padding: 24px 8px; border: 1px dashed var(--border); border-radius: var(--radius-sm);">
          No items in this order yet.
        </div>
      `;
    } else {
      const isCompleted = order.status === 'completed';
      itemsListEl.innerHTML = items.map(item => {
        const unitPrice = parseFloat(item.unitPrice) || 0;
        const totalPrice = parseFloat(item.totalPrice) || 0;
        const sym = Schema.UNITS[item.unit]?.symbol || item.unit;

        const product = typeof ProductService !== 'undefined' ? ProductService.getProduct(item.productId) : null;
        const allowedUnits = product ? (product.allowedUnits || []) : [];
        const unitOpts = allowedUnits.map(u => {
          const uSym = Schema.UNITS[u.unitId]?.symbol || u.unitId;
          return `<option value="${u.unitId}" ${u.unitId === item.unit ? 'selected' : ''}>${uSym}</option>`;
        }).join('');

        const unitHtml = unitOpts && allowedUnits.length > 1 && !isCompleted
          ? `<select style="font-size:10px; padding:1px 2px; border:1px solid var(--border); border-radius:3px; background:var(--surface); color:var(--text); font-family:var(--sans); cursor:pointer; height:20px; outline:none;"
              data-variant="${btoa(JSON.stringify(item.variant || ''))}"
              onchange="window._wsChangeUnit(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', this.value, this.dataset.variant)" onclick="event.stopPropagation();">${unitOpts}</select>`
          : `<span class="unit-label" style="font-size: 11px; font-weight: 600; color: var(--text-3); text-transform: lowercase;">${sym}</span>`;

        const qtyHtml = !isCompleted
          ? `<input type="number" class="qty-value" value="${item.qty}" min="1" style="min-width:32px; width:auto; font-size: 11px; height:24px; text-align:center; padding:0 4px; border:1px solid var(--border-md); border-radius:3px; background:var(--surface); color:var(--text); font-family:var(--sans); outline:none; -moz-appearance:textfield;"
              onchange="window._wsQtyCommit(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', this.value)"
              onkeydown="if(event.key==='ArrowUp'){event.preventDefault();window._wsStepItemQty(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', 1);}
                else if(event.key==='ArrowDown'){event.preventDefault();window._wsStepItemQty(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', -1);}"
              onclick="event.stopPropagation();" />`
          : `<input type="number" class="qty-value" value="${item.qty}" min="1" readonly style="min-width:28px; width:auto; font-size: 11px; height: 24px; text-align:center; padding:0 2px; -moz-appearance:textfield;" />`;

        return `
          <div class="order-workspace-item-card" style="padding: 10px; border-bottom: 1px solid var(--border-light); display: flex; flex-direction: column; gap: 8px;">
            <div class="order-workspace-item-info" style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
              <div class="order-workspace-item-name" style="font-weight: 600; font-size: 13px; color: var(--text);">
                ${item.name}${item.grade ? ` <span style="font-weight: normal; color: var(--text-3); font-size: 11px;">(${item.grade})</span>` : ''}
                ${item.variantLabel ? `<div class="order-item-variant">${item.variantLabel}</div>` : ''}
                <div style="font-size: 10px; font-weight: normal; color: var(--text-3); margin-top: 2px;">
                  ₹${unitPrice.toFixed(2)}/${sym}
                </div>
              </div>
              ${!isCompleted ? `<button class="order-workspace-item-remove" onclick="event.stopPropagation(); window._wsRemoveItem(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}')" aria-label="Remove item" style="background: transparent; border: none; color: var(--text-3); cursor: pointer; padding: 4px; border-radius: 4px; transition: color 0.15s, background 0.15s;">
                <i class="ti ti-trash" aria-hidden="true" style="font-size: 14px;"></i>
              </button>` : ''}
            </div>
            
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
              <div style="display: flex; align-items: center; gap: 4px;">
                ${!isCompleted ? `<div class="qty-stepper sm">
                  <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._wsStepItemQty(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', -1)">-</button>
                  ${qtyHtml}
                  <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._wsStepItemQty(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', 1)">+</button>
                </div>` : qtyHtml}
                ${unitHtml}
              </div>
              
              <div style="display: flex; align-items: center; gap: 8px;">
                <div style="display: inline-flex; align-items: center; gap: 2px;">
                  <span style="font-size: 10px; color: var(--text-3);">Total: ₹</span>
                  ${!isCompleted
                    ? `<input type="number" step="0.01" min="0" value="${totalPrice.toFixed(2)}"
                        style="width: 60px; text-align: right; padding: 2px 4px; border-radius: 4px; border: 1px solid var(--border-md); background: var(--surface); color: var(--text); font-family: var(--mono); font-size: 11px; outline: none; height: 24px;"
                        onchange="window._onTotalPriceEdit(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', this.value)"
                        onclick="event.stopPropagation();" />`
                    : `<span style="font-family: var(--mono); font-size: 11px;">${totalPrice.toFixed(2)}</span>`}
                </div>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }
  }
}

window._toggleWorkspace = function () {
  const panel = document.getElementById('orderWorkspace');
  if (!panel) return;

  if (window.innerWidth <= 768) {
    panel.classList.toggle('expanded-mobile');
  } else {
    workspaceCollapsed = !workspaceCollapsed;
    localStorage.setItem('workspaceCollapsed', workspaceCollapsed);
    updateWorkspaceLayout();
  }
};

function updateWorkspaceLayout() {
  const ws = document.getElementById('orderWorkspace');
  const main = document.querySelector('.main-content');
  if (!ws || !main) return;

  const showWorkspace = currentView === 'productSearchView';

  if (showWorkspace) {
    ws.style.display = 'flex';
    
    // Toggle items collapsed state
    ws.classList.toggle('items-collapsed', itemsCollapsed);
    
    if (window.innerWidth > 768) {
      if (workspaceCollapsed) {
        ws.classList.add('collapsed');
        main.classList.remove('has-workspace');
        main.classList.add('has-workspace-collapsed');
      } else {
        ws.classList.remove('collapsed');
        main.classList.add('has-workspace');
        main.classList.remove('has-workspace-collapsed');
      }
      
      const icon = document.getElementById('wsCollapseIcon');
      if (icon) {
        icon.className = workspaceCollapsed ? 'ti ti-chevron-left' : 'ti ti-chevron-right';
      }
    } else {
      main.classList.remove('has-workspace', 'has-workspace-collapsed');
    }
  } else {
    ws.style.display = 'none';
    main.classList.remove('has-workspace', 'has-workspace-collapsed');
  }
}

window._wsSelectOrder = function (orderId) {
  const currentOrder = OrderManager.getCurrentOrder();
  if (currentOrder && currentOrder.id === orderId) {
    itemsCollapsed = !itemsCollapsed;
    
    const ws = document.getElementById('orderWorkspace');
    if (ws) {
      ws.classList.toggle('items-collapsed', itemsCollapsed);
    }
    
    // If collapsing, skip rendering updates to allow buttery-smooth animation
    if (itemsCollapsed) {
      return;
    }
  } else {
    OrderManager.setCurrentOrder(orderId);
    itemsCollapsed = false;
    
    const ws = document.getElementById('orderWorkspace');
    if (ws) {
      ws.classList.remove('items-collapsed');
    }
  }

  requestAnimationFrame(() => {
    renderOrderWorkspace();
    renderProductSearchResults();
  });
};

window._wsCreateNewOrder = function () {
  const order = OrderManager.createOrder({ customerName: '', phone: '', notes: '' });
  storage.saveAll(OrderManager.toJSON());
  OrderManager.setCurrentOrder(order.id);
  itemsCollapsed = false;
  
  UIRenderer.showToast(`Order ${order.ref} created`, 'success');
  renderOrderWorkspace();
  renderProductSearchResults();
};

window._wsRemoveItem = function (orderId, productId, unitId, grade) {
  removeItem(orderId, productId, unitId, grade);
  renderOrderWorkspace();
};

window._wsStepItemQty = function (orderId, productId, unitId, grade, delta) {
  stepItemQty(orderId, productId, unitId, grade, delta);
  renderOrderWorkspace();
};

window._onTotalPriceEdit = function (orderId, productId, unitId, grade, newTotalPrice) {
  const activeGrade = grade || null;
  const updated = OrderManager.updateItemTotalPrice(orderId, productId, unitId, activeGrade, newTotalPrice);
  if (updated) {
    storage.saveAll(OrderManager.toJSON());
    renderOrderSearchResults();
    renderOrderWorkspace();
    
    const order = OrderManager.getOrder(orderId);
    if (order && currentView === 'orderDetailView') {
      UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
    } else if (currentView === 'ordersListView') {
      showOrdersList();
    }
    refreshPickingListIfVisible();
  }
};

window._wsCheckout = function () {
  const order = OrderManager.getCurrentOrder();
  if (order) {
    window._generatePickingList(order.id);
  }
};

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

function openOrderDetail(orderId, isBack = false) {
  OrderManager.setCurrentOrder(orderId);
  const order = OrderManager.getOrder(orderId);
  if (!order) return;

  switchTo('orderDetailView', { orderId }, isBack);
  UIRenderer.hidePickingList();
  UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
  renderOrderWorkspace();
  updateBackButtonVisibility();
}

window._openOrder = openOrderDetail;

// ── BACK NAVIGATION ───────────────────────────────────────

function goBack() {
  if (navigationHistory.length > 0) {
    const prevState = navigationHistory.pop();
    
    if (prevState.productSearchCategory !== undefined) {
      productSearchCategory = prevState.productSearchCategory;
      SearchManager.setCategory(productSearchCategory);
    }
    if (prevState.productSearchSubcategory !== undefined) {
      productSearchSubcategory = prevState.productSearchSubcategory;
    }
    if (prevState.productSearchQuery !== undefined) {
      productSearchQuery = prevState.productSearchQuery;
    }

    if (prevState.view === 'productSearchView') {
      showProductSearch(true);
    } else if (prevState.view === 'ordersListView') {
      showOrdersList(true);
    } else if (prevState.view === 'orderDetailView') {
      openOrderDetail(prevState.orderId, true);
    } else if (prevState.view === 'searchView') {
      openSearch(prevState.orderId, true);
    } else if (prevState.view === 'historyView') {
      showHistoryView(prevState.historyTab || 'completed', true);
    } else if (prevState.view === 'inventoryView') {
      window._showInventoryView(true);
    } else {
      showProductSearch(true);
    }
  } else {
    productSearchCategory = 'All';
    productSearchSubcategory = 'All';
    productSearchQuery = '';
    SearchManager.setCategory('All');
    showProductSearch(true);
  }
}

window._goBack = goBack;

// ── HOME NAVIGATION ─────────────────────────────────────

function goHome() {
  navigationHistory = [];
  productSearchCategory = 'All';
  productSearchSubcategory = 'All';
  productSearchQuery = '';
  SearchManager.setCategory('All');
  showProductSearch(true);
}

// ── HISTORY VIEW ──────────────────────────────────────────

// 'completed' | 'trash' — persists while historyView is active
let historyActiveTab = 'completed';

function showHistoryView(tab, isBack = false) {
  historyActiveTab = tab || historyActiveTab || 'completed';
  switchTo('historyView', { tab }, isBack);
  UIRenderer.hidePickingList();
  renderHistoryView();
  updateBackButtonVisibility();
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

  // Use saveNow for completion (critical transition), debounced for others
  if (newStatus === 'completed') {
    storage.saveNow(OrderManager.toJSON());
  } else {
    storage.saveAll(OrderManager.toJSON());
  }

  if (currentView === 'ordersListView') {
    const orders = OrderManager.getAllOrders();
    UIRenderer.renderOrdersList(orders, OrderManager.getStatusConfig, expandedOrderId, SearchManager.formatShort);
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
  storage.saveNow(OrderManager.toJSON());
  UIRenderer.showToast('Order moved to trash');
  UIRenderer.hidePickingList();

  if (currentView === 'orderDetailView') {
    showOrdersList();
  } else if (currentView === 'ordersListView') {
    const orders = OrderManager.getAllOrders();
    UIRenderer.renderOrdersList(orders, OrderManager.getStatusConfig, expandedOrderId, SearchManager.formatShort);
  }
}

window._deleteOrder = deleteOrder;

window._toggleOrderExpand = function (orderId) {
  const cards = document.querySelectorAll('.order-card');
  
  cards.forEach(card => {
    const wrapper = card.querySelector('.order-card-details-wrapper');
    const clickAttr = card.getAttribute('onclick') || '';
    if (clickAttr.includes(orderId)) {
      if (expandedOrderId === orderId) {
        expandedOrderId = null;
        card.classList.remove('expanded');
        if (wrapper) wrapper.classList.remove('expanded');
      } else {
        expandedOrderId = orderId;
        card.classList.add('expanded');
        if (wrapper) wrapper.classList.add('expanded');
      }
    } else {
      card.classList.remove('expanded');
      if (wrapper) wrapper.classList.remove('expanded');
    }
  });
};

window._deleteOrderFromList = function (orderId) {
  if (confirm('Move this order to trash? (Auto-deleted after 3 days)')) {
    OrderManager.deleteOrder(orderId);
    storage.saveNow(OrderManager.toJSON());
    UIRenderer.showToast('Order moved to trash');

    const activeOrders = OrderManager.getAllOrders();
    const currentOrder = OrderManager.getCurrentOrder();
    if (!currentOrder && activeOrders.length > 0) {
      OrderManager.setCurrentOrder(activeOrders[0].id);
    } else if (activeOrders.length === 0) {
      OrderManager.setCurrentOrder(null);
    }

    if (expandedOrderId === orderId) {
      expandedOrderId = null;
    }

    renderOrderWorkspace();
    if (currentView === 'ordersListView') {
      showOrdersList();
    }
  }
};

// ── ADD PRODUCTS SEARCH (within an order) ─────────────────

function openSearch(orderId, isBack = false) {
  OrderManager.setCurrentOrder(orderId);
  const order = OrderManager.getOrder(orderId);
  if (!order) return;

  switchTo('searchView', { orderId }, isBack);
  orderSearchQuery = '';
  orderSearchCategory = 'All';

  UIRenderer.renderSearchView(order);
  renderOrderSearchCategories();
  updateBackButtonVisibility();

  const input = document.getElementById('searchInput');
  if (input) {
    input.value = '';
    input.addEventListener('input', onOrderSearchInput);
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.target.value = ''; onOrderSearchInput(); }
      if (e.key === 'Enter') { e.preventDefault(); onOrderSearchInput(); e.target.blur(); }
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
  const unitSelect = document.getElementById('mUnitSelect');
  const unitId = unitSelect ? unitSelect.value : 'piece';
  const gradeEl = document.getElementById('mGradeSelect');
  const grade = (selectedProduct.cat === 'Plumbing' && gradeEl) ? gradeEl.value : null;
  const variant = _getModalVariant();
  const order = OrderManager.getCurrentOrder();
  
  if (!order) {
    const selectorModal = document.getElementById('orderSelectorModal');
    if (selectorModal) {
      selectorModal.style.display = 'flex';
      setTimeout(() => selectorModal.classList.add('open'), 10);
      renderActiveOrdersInSelector();
    }
    return;
  }

  const result = OrderManager.addItem(order.id, selectedProduct, qty, unitId, grade, variant);
  storage.saveAll(OrderManager.toJSON());

  const name = order.customerName || 'Walk-in';
  UIRenderer.showToast(`✓ Added to ${name}`, 'success');

  UIRenderer.closeModal();
  selectedProduct = null;

  itemsCollapsed = false;

  renderOrderSearchResults();
  renderOrderWorkspace();
}

window.addToList = handleAddToOrder;

// ── ITEM MANAGEMENT ───────────────────────────────────────

function stepItemQty(orderId, productId, unitId, grade, delta) {
  const activeGrade = grade || null;
  const order = OrderManager.getOrder(orderId);
  const item = order?.items.find(i => i.productId === productId && i.unit === unitId && i.grade === activeGrade);
  if (!item) return;

  const p = ProductService.getProduct(productId);
  const uConf = p ? p.allowedUnits.find(u => u.unitId === unitId) : null;
  const stepVal = uConf ? (uConf.step || 1) : 1;
  const minQty = uConf ? (uConf.minQty || 1) : 1;

  const newQty = item.qty + (delta * stepVal);
  if (newQty < minQty) {
    removeItem(orderId, productId, unitId, activeGrade);
    return;
  }

  OrderManager.updateItemQty(orderId, productId, unitId, activeGrade, newQty);
  storage.saveAll(OrderManager.toJSON());

  renderOrderSearchResults();
  renderOrderWorkspace();

  if (currentView === 'orderDetailView') {
    UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
  } else if (currentView === 'ordersListView') {
    showOrdersList();
  }

  refreshPickingListIfVisible();
}

window._stepItemQty = stepItemQty;

function removeItem(orderId, productId, unitId, grade) {
  const activeGrade = grade || null;
  const order = OrderManager.getOrder(orderId);
  const item = order?.items.find(i => i.productId === productId && i.unit === unitId && i.grade === activeGrade);
  const name = item ? item.name : 'Item';

  OrderManager.removeItem(orderId, productId, unitId, activeGrade);
  storage.saveAll(OrderManager.toJSON());
  UIRenderer.showToast(`Removed: ${name}`);

  renderOrderSearchResults();
  renderOrderWorkspace();

  if (currentView === 'orderDetailView') {
    UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
  } else if (currentView === 'ordersListView') {
    showOrdersList();
  }

  refreshPickingListIfVisible();
}

window._removeItem = removeItem;

// ── UNIT CHANGE HANDLER ────────────────────────────────────

function changeItemUnit(orderId, productId, oldUnitId, grade, newUnitId, variant) {
  const activeGrade = grade || null;
  const activeVariant = variant || null;
  const result = OrderManager.changeItemUnit(orderId, productId, oldUnitId, activeGrade, newUnitId, activeVariant);
  if (!result || result.action === 'unchanged') return;

  storage.saveAll(OrderManager.toJSON());
  UIRenderer.showToast(`Unit changed to ${newUnitId}`);

  renderOrderSearchResults();
  renderOrderWorkspace();

  const order = OrderManager.getOrder(orderId);
  if (currentView === 'orderDetailView') {
    UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
  } else if (currentView === 'ordersListView') {
    showOrdersList();
  }
  refreshPickingListIfVisible();
}

window._listChangeUnit = function (orderId, productId, oldUnit, grade, newUnit, variantB64) {
  let variant = null;
  try { variant = variantB64 ? JSON.parse(atob(variantB64)) : null; } catch(e) {}
  changeItemUnit(orderId, productId, oldUnit, grade, newUnit, variant);
};

window._detailChangeUnit = function (orderId, productId, oldUnit, grade, newUnit, variantB64) {
  let variant = null;
  try { variant = variantB64 ? JSON.parse(atob(variantB64)) : null; } catch(e) {}
  changeItemUnit(orderId, productId, oldUnit, grade, newUnit, variant);
};

window._wsChangeUnit = function (orderId, productId, oldUnit, grade, newUnit, variantB64) {
  let variant = null;
  try { variant = variantB64 ? JSON.parse(atob(variantB64)) : null; } catch(e) {}
  changeItemUnit(orderId, productId, oldUnit, grade, newUnit, variant);
  renderOrderWorkspace();
};

// ── LIST VIEW HANDLERS ─────────────────────────────────────

window._listStepQty = function (orderId, productId, unitId, grade, delta) {
  stepItemQty(orderId, productId, unitId, grade, delta);
};

window._listRemoveItem = function (orderId, productId, unitId, grade) {
  removeItem(orderId, productId, unitId, grade);
};

// ── EDITABLE QTY COMMIT HANDLERS ───────────────────────────

window._detailQtyCommit = function (orderId, productId, unitId, grade, value) {
  const activeGrade = grade || null;
  const p = ProductService.getProduct(productId);
  const uConf = p ? p.allowedUnits.find(u => u.unitId === unitId) : null;
  const minQty = uConf ? (uConf.minQty || 1) : 1;

  const newQty = parseFloat(value) || minQty;
  if (newQty < minQty) {
    removeItem(orderId, productId, unitId, grade);
    return;
  }
  OrderManager.updateItemQty(orderId, productId, unitId, activeGrade, newQty);
  storage.saveAll(OrderManager.toJSON());

  renderOrderSearchResults();
  renderOrderWorkspace();

  const order = OrderManager.getOrder(orderId);
  if (currentView === 'orderDetailView') {
    UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
  } else if (currentView === 'ordersListView') {
    showOrdersList();
  }
  refreshPickingListIfVisible();
};

window._wsQtyCommit = function (orderId, productId, unitId, grade, value) {
  const activeGrade = grade || null;
  const newQty = parseInt(value) || 1;
  if (newQty < 1) {
    removeItem(orderId, productId, unitId, grade);
    renderOrderWorkspace();
    return;
  }
  OrderManager.updateItemQty(orderId, productId, unitId, activeGrade, newQty);
  storage.saveAll(OrderManager.toJSON());

  renderOrderSearchResults();
  renderOrderWorkspace();

  const order = OrderManager.getOrder(orderId);
  if (currentView === 'orderDetailView') {
    UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
  } else if (currentView === 'ordersListView') {
    showOrdersList();
  }
  refreshPickingListIfVisible();
};

// ── UNDO ──────────────────────────────────────────────────

window._undoOrder = function (orderId) {
  if (!OrderManager.canUndo(orderId)) return;
  OrderManager.undo(orderId);
  storage.saveAll(OrderManager.toJSON());

  renderOrderWorkspace();

  const order = OrderManager.getOrder(orderId);
  if (currentView === 'orderDetailView') {
    UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
  } else if (currentView === 'ordersListView') {
    showOrdersList();
  }
  refreshPickingListIfVisible();
};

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

  const rows = order.items.map((p, i) => {
    const unitPrice = parseFloat(p.unitPrice) || 0;
    const totalPrice = parseFloat(p.totalPrice) || 0;
    const sym = Schema.UNITS[p.unit]?.symbol || p.unit;
    const priceText = p.unit === 'piece' ? `₹${unitPrice.toFixed(2)}` : `₹${unitPrice.toFixed(2)}/${sym}`;
    return `
      <tr>
        <td style="text-align:center">${i + 1}</td>
        <td><strong>${p.name}${p.grade ? ` (${p.grade})` : ''}</strong></td>
        <td style="font-family:monospace; font-size:12px;">${SearchManager.formatShort(p) || '—'}</td>
        <td style="text-align:center; font-weight:600;">${p.qty} ${sym}</td>
        <td style="text-align:right;">${priceText}</td>
        <td style="text-align:right; font-weight:600;">₹${totalPrice.toFixed(2)}</td>
      </tr>`;
  }).join('');

  const grandTotal = order.items.reduce((sum, item) => sum + (item.totalPrice || 0), 0);
  const totalRow = `
    <tr style="background:#f8fafc; font-weight:bold;">
      <td colspan="5" style="text-align:right; border-top:2px solid #1c2b3a; padding: 10px; font-size:14px;">Total Amount:</td>
      <td style="text-align:right; border-top:2px solid #1c2b3a; padding: 10px; font-size:14px; font-family:monospace;">₹${grandTotal.toFixed(2)}</td>
    </tr>`;

  const phoneRow = order.phone ? `<div style="margin-top:4px;font-size:13px;color:#555">Phone: ${order.phone}</div>` : '';
  const notesRow = order.notes ? `<div style="margin-top:4px;font-size:13px;color:#555;font-style:italic">Notes: ${order.notes}</div>` : '';
  const displayName = order.customerName || 'Walk-in';

  const w = window.open('', '_blank');
  w.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Order ${order.ref} — ${displayName}</title>
  <style>
    ${PDF_TABLE_CSS}
    /* Override table headers */
    th { text-align: left; }
    th:nth-child(5), td:nth-child(5) { text-align: right; }
    th:nth-child(6), td:nth-child(6) { text-align: right; }
  </style>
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
        <th style="text-align:center">#</th>
        <th>Product Name</th>
        <th>Location</th>
        <th style="text-align:center">Req Qty</th>
        <th style="text-align:right">Rate</th>
        <th style="text-align:right">Total</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
      ${totalRow}
    </tbody>
  </table>
  <div class="footer">StorePilot — Hardware Store Operations</div>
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

  const rows = pl.items.map((p, i) => {
    const sym = Schema.UNITS[p.unit]?.symbol || p.unit;
    return `
      <tr>
        <td>${i + 1}</td>
        <td><strong>${p.name}${p.grade ? ` (${p.grade})` : ''}</strong></td>
        <td>${SearchManager.formatShort(p) || '—'}</td>
        <td>${p.qty} ${sym}</td>
      </tr>`;
  }).join('');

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
  <div class="footer">StorePilot — Hardware Store Operations</div>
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
  const el = document.getElementById('mQtyValue');
  if (!el) return;
  const current = parseFloat(el.value) || 0;
  const step = parseFloat(el.step) || 1;
  const min = parseFloat(el.min) || 1;
  
  const newVal = Math.max(min, current + (delta * step));
  el.value = newVal;
  
  if (window._onModalQtyChange) {
    window._onModalQtyChange();
  }
}

window._stepModalQty = stepModalQty;

window._onModalQtyChange = function () {
  if (!selectedProduct) return;
  const qtyEl = document.getElementById('mQtyValue');
  const unitSelect = document.getElementById('mUnitSelect');
  const unitPriceLine = document.getElementById('mUnitPriceLine');
  const totalPriceLine = document.getElementById('mTotalPriceLine');
  if (!qtyEl || !unitSelect) return;

  const qty = parseFloat(qtyEl.value) || 0;
  const unitId = unitSelect.value || 'piece';
  
  const calc = ProductService.calculateLineItem(selectedProduct.id, qty, unitId);
  if (calc) {
    if (unitPriceLine) unitPriceLine.textContent = calc.unitLabel + ' @ ₹' + calc.unitPrice.toFixed(2) + '/' + calc.unitLabel;
    if (totalPriceLine) totalPriceLine.textContent = '₹' + calc.totalPrice.toFixed(2);
  } else {
    if (unitPriceLine) unitPriceLine.textContent = '...';
    if (totalPriceLine) totalPriceLine.textContent = '...';
  }
};

window._onModalUnitChange = function () {
  if (!selectedProduct) return;
  const unitSelect = document.getElementById('mUnitSelect');
  const qtyEl = document.getElementById('mQtyValue');
  if (!unitSelect || !qtyEl) return;

  const unitId = unitSelect.value || 'piece';
  const units = selectedProduct.allowedUnits || [];
  const unitConf = units.find(u => u.unitId === unitId);
  if (unitConf) {
    qtyEl.min = unitConf.minQty || 1;
    qtyEl.step = unitConf.step || 1;
    const current = parseFloat(qtyEl.value) || 0;
    if (current < unitConf.minQty) {
      qtyEl.value = unitConf.minQty;
    } else {
      // Snap value to nearest step interval
      const step = unitConf.step || 1;
      const min = unitConf.minQty || 1;
      const steps = Math.round((current - min) / step);
      qtyEl.value = min + (steps * step);
    }
  }
  
  if (window._onModalQtyChange) {
    window._onModalQtyChange();
  }
};

// ── VARIANT DIMENSION HANDLERS ──────────────────────────────

function _getModalVariant() {
  if (!selectedProduct) return null;
  const dims = selectedProduct.variantDimensions || [];
  if (dims.length === 0) return null;

  const variant = {};
  let hasAny = false;
  dims.forEach(dim => {
    const sel = document.querySelector(`.variant-dim-select[data-dim-key="${dim.key}"]`);
    if (sel && sel.value) {
      variant[dim.key] = sel.value;
      hasAny = true;
    }
  });
  return hasAny ? variant : null;
}

window._onVariantDimChange = function (productId, dimKey, value) {
  if (!selectedProduct || String(selectedProduct.id) !== String(productId)) return;

  // Build current variant from all selects
  const variant = _getModalVariant();

  // Update the product's current variant
  ProductService.setProductVariant(productId, variant);

  // Update the variant label display
  const mVariant = document.getElementById('mVariant');
  if (mVariant) {
    const label = ProductService.getVariantLabel(variant);
    mVariant.textContent = label || '—';
  }

  // Recalculate pricing display
  if (window._onModalQtyChange) {
    window._onModalQtyChange();
  }
};

// ── EDITABLE QTY HANDLERS (order detail stepper) ──────────

// Called when Enter is pressed or Arrow keys change value in an item stepper input.
// The input's onkeydown already updated its value — we just need to persist it.
window._onQtyInputCommit = function (input) {
  const raw = parseInt(input.value, 10);
  const safe = isNaN(raw) || raw < 1 ? 1 : raw;
  input.value = safe;

  const stepper = input.closest('.qty-stepper');
  if (!stepper) return;
  const decBtn = stepper.querySelector('.qty-btn');
  if (!decBtn) return;

  const match = decBtn.getAttribute('onclick').match(/_stepItemQty\((\d+),\s*(\d+),\s*'([^']*)',\s*'([^']*)'/);
  if (!match) return;

  const orderId = parseInt(match[1], 10);
  const productId = parseInt(match[2], 10);
  const unitId = match[3];
  const grade = match[4] || null;

  OrderManager.updateItemQty(orderId, productId, unitId, grade, safe);
  storage.saveAll(OrderManager.toJSON());
  refreshPickingListIfVisible();
};

// Restore previous valid value if field is left empty or invalid.
window._onQtyInputBlur = function (input) {
  const raw = parseInt(input.value, 10);
  if (isNaN(raw) || raw < 1) {
    const stepper = input.closest('.qty-stepper');
    const decBtn = stepper ? stepper.querySelector('.qty-btn') : null;
    if (decBtn) {
      const match = decBtn.getAttribute('onclick').match(/_stepItemQty\((\d+),\s*(\d+),\s*'([^']*)',\s*'([^']*)'/);
      if (match) {
        const order = OrderManager.getOrder(parseInt(match[1], 10));
        const item = order?.items.find(i => i.productId === parseInt(match[2], 10) && i.unit === match[3] && i.grade === (match[4] || null));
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
    const v = parseFloat(el.value);
    const m = parseFloat(el.min) || 1;
    el.value = isNaN(v) || v < m ? m : v;
  }

  handleAddToOrder();
  _modalAddPending = false;

  // Return focus to the order search input (keyboard efficiency)
  setTimeout(() => {
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.focus();
  }, 50);
};

window._wsEditCustomerNamePrompt = function (orderId) {
  const order = OrderManager.getOrder(orderId);
  if (!order) return;
  const currentName = order.customerName || '';
  const newName = prompt('Enter Customer Name:', currentName);
  if (newName !== null) {
    order.customerName = newName.trim();
    storage.saveAll(OrderManager.toJSON());
    UIRenderer.showToast('Customer name updated', 'success');
    
    renderOrderSearchResults();
    renderOrderWorkspace();
    
    if (currentView === 'orderDetailView') {
      UIRenderer.renderOrderDetail(order, OrderManager.getStatusConfig, SearchManager.formatShort);
    } else if (currentView === 'ordersListView') {
      showOrdersList();
    }
    refreshPickingListIfVisible();
  }
};

window._showInventoryView = function (isBack = false) {
  switchTo('inventoryView', {}, isBack);
  UIRenderer.hidePickingList();
  renderInventoryTable();
};

function renderInventoryTable() {
  const tbody = document.getElementById('inventoryTableBody');
  if (!tbody) return;

  // Initialize filters once
  initPMDropdowns();

  // Get raw products
  const products = ProductService.getAllProducts() || [];

  // Compute Dashboard Metrics (KPIs)
  const totalProducts = products.length;
  const activeProducts = products.filter(p => p.isActive).length;
  const inactiveProducts = totalProducts - activeProducts;
  const lowStockProducts = products.filter(p => (p.currentStock || 0) <= (p.minStock || 5)).length;
  const outOfStockProducts = products.filter(p => (p.currentStock || 0) === 0).length;

  const inventoryValue = products.reduce((acc, p) => {
    const cost = parseFloat(p.purchasePrice) || 0;
    const stock = parseFloat(p.currentStock) || 0;
    return acc + (cost * stock);
  }, 0);

  const totalCategories = new Set(products.map(p => p._cat || p.categoryId).filter(Boolean)).size;
  const totalBrands = new Set(products.map(p => p.brand).filter(Boolean)).size;
  const totalLocations = new Set(products.map(p => p.rack).filter(Boolean)).size;

  // Update Stats UI
  document.getElementById('pmStatTotal').textContent = totalProducts;
  document.getElementById('pmStatStatus').innerHTML = `
    <span style="color:#10B981">${activeProducts} A</span> / 
    <span style="color:#6B7280">${inactiveProducts === 0 ? '-' : inactiveProducts} In</span>
  `;
  document.getElementById('pmStatLowStock').textContent = lowStockProducts;
  document.getElementById('pmStatOutOfStock').textContent = outOfStockProducts;
  document.getElementById('pmStatValue').textContent = `₹${inventoryValue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  document.getElementById('pmStatCategories').textContent = totalCategories;
  document.getElementById('pmStatBrands').textContent = totalBrands;
  document.getElementById('pmStatLocations').textContent = totalLocations;

  // Apply filters
  const searchInput = document.getElementById('pmSearchInput');
  const searchVal = searchInput ? searchInput.value.toLowerCase().trim() : '';

  const catFilter = document.getElementById('pmFilterCategory');
  const catVal = catFilter ? catFilter.value : '';

  const brandFilter = document.getElementById('pmFilterBrand');
  const brandVal = brandFilter ? brandFilter.value : '';

  const locFilter = document.getElementById('pmFilterLocation');
  const locVal = locFilter ? locFilter.value : '';

  const statusFilter = document.getElementById('pmFilterStatus');
  const statusVal = statusFilter ? statusFilter.value : '';

  let filtered = products.filter(p => {
    // Dashboard Quick Filters
    if (pmDashboardFilter === 'lowStock') {
      if ((p.currentStock || 0) > (p.minStock || 5)) return false;
    } else if (pmDashboardFilter === 'outOfStock') {
      if ((p.currentStock || 0) !== 0) return false;
    }

    // Search filter
    if (searchVal) {
      const isLowStockQuery = searchVal.includes('low') || searchVal.includes('below 10') || searchVal.includes('below10');
      const isOverflowQuery = searchVal.includes('overflow') || searchVal.includes('stocks 100') || searchVal.includes('overflowing');

      if (isLowStockQuery) {
        if ((p.currentStock || 0) > (p.minStock || 5)) return false;
      } else if (isOverflowQuery) {
        if ((p.currentStock || 0) < 100) return false;
      } else {
        const name = (p.name || '').toLowerCase();
        const brand = (p.brand || '').toLowerCase();
        const cat = (p._cat || '').toLowerCase();
        const sub = (p._subCat || '').toLowerCase();
        const id = String(p.id).toLowerCase();
        const locStr = p.rack ? `${p.rack}${p.row ? '-('+p.row+','+(p.col || '')+')' : ''}`.toLowerCase() : '';

        if (!name.includes(searchVal) && 
            !brand.includes(searchVal) && 
            !cat.includes(searchVal) && 
            !sub.includes(searchVal) && 
            !id.includes(searchVal) && 
            !locStr.includes(searchVal)) {
          return false;
        }
      }
    }

    // Category filter
    if (catVal && p.categoryId !== catVal && p._cat !== catVal) return false;

    // Brand filter
    if (brandVal && p.brandId !== brandVal && p.brand !== brandVal) return false;

    // Location filter
    if (locVal) {
      const pLocSlug = p.rack ? p.rack.toLowerCase() : '';
      if (pLocSlug !== locVal.toLowerCase()) return false;
    }

    // Status filter
    if (statusVal) {
      if (statusVal === 'active' && !p.isActive) return false;
      if (statusVal === 'inactive' && p.isActive) return false;
    }

    return true;
  });

  // Apply sorting
  const sortBy = document.getElementById('pmSortBy').value;
  const sortOrder = document.getElementById('pmSortOrder').value;

  filtered.sort((a, b) => {
    let av = a[sortBy];
    let bv = b[sortBy];

    if (sortBy === 'name') {
      av = (a.name || '').toLowerCase();
      bv = (b.name || '').toLowerCase();
    } else if (sortBy === 'updatedAt') {
      av = new Date(a.updatedAt || 0).getTime();
      bv = new Date(b.updatedAt || 0).getTime();
    } else {
      av = parseFloat(av) || 0;
      bv = parseFloat(bv) || 0;
    }

    if (av < bv) return sortOrder === 'desc' ? 1 : -1;
    if (av > bv) return sortOrder === 'desc' ? -1 : 1;
    return 0;
  });

  // Apply pagination
  const totalFiltered = filtered.length;
  const totalPages = Math.ceil(totalFiltered / pmPageSize) || 1;
  pmTotalPages = totalPages;

  if (pmCurrentPage > totalPages) {
    pmCurrentPage = totalPages;
  }

  const startIndex = (pmCurrentPage - 1) * pmPageSize;
  const endIndex = Math.min(startIndex + pmPageSize, totalFiltered);
  const paginated = filtered.slice(startIndex, endIndex);

  // Update pagination info
  document.getElementById('pmPaginationInfo').textContent = totalFiltered > 0
    ? `Showing ${startIndex + 1} to ${endIndex} of ${totalFiltered} product${totalFiltered > 1 ? 's' : ''}`
    : `Showing 0 to 0 of 0 products`;

  // Update filter info
  const filterInfoEl = document.getElementById('pmFilterInfo');
  if (filterInfoEl) {
    const activeFilters = [];
    if (pmDashboardFilter === 'lowStock') activeFilters.push('Low Stock');
    else if (pmDashboardFilter === 'outOfStock') activeFilters.push('Out of Stock');
    if (searchVal) activeFilters.push(`Search: "${searchInput.value.trim()}"`);
    if (catVal) activeFilters.push(`Category: ${catFilter.options[catFilter.selectedIndex].text}`);
    if (brandVal) activeFilters.push(`Brand: ${brandFilter.options[brandFilter.selectedIndex].text}`);
    if (locVal) activeFilters.push(`Location: ${locFilter.options[locFilter.selectedIndex].text}`);
    if (statusVal) activeFilters.push(`Status: ${statusFilter.options[statusFilter.selectedIndex].text}`);

    if (activeFilters.length > 0 && totalFiltered < totalProducts) {
      filterInfoEl.style.display = 'block';
      filterInfoEl.textContent = `Filtered from ${totalProducts} total products`;
      filterInfoEl.title = 'Active Filters: ' + activeFilters.join(', ');
    } else {
      filterInfoEl.style.display = 'none';
      filterInfoEl.textContent = '';
      filterInfoEl.title = '';
    }
  }

  const paginationControls = document.getElementById('pmPaginationControls');
  if (paginationControls) {
    paginationControls.style.display = totalPages > 1 ? 'flex' : 'none';
  }

  const pageSelect = document.getElementById('pmPageSelect');
  if (pageSelect) {
    let selectHtml = '';
    for (let i = 1; i <= totalPages; i++) {
      selectHtml += `<option value="${i}" ${i === pmCurrentPage ? 'selected' : ''}>${i}</option>`;
    }
    pageSelect.innerHTML = selectHtml;
  }

  const totalPagesLabel = document.getElementById('pmTotalPagesLabel');
  if (totalPagesLabel) {
    totalPagesLabel.textContent = totalPages;
  }

  document.getElementById('pmPrevPageBtn').disabled = pmCurrentPage === 1;
  document.getElementById('pmNextPageBtn').disabled = pmCurrentPage === totalPages;

  // Render rows
  if (paginated.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="15" style="text-align:center; padding:24px; color:var(--text-3);">
          No products found matching the filters.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = paginated.map(p => {
    const isChecked = pmSelectedProductIds.has(p.id) ? 'checked' : '';
    
    // Format last updated date
    let updatedStr = '-';
    if (p.updatedAt) {
      const d = new Date(p.updatedAt);
      updatedStr = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
    }

    const statusBadge = p.isActive
      ? `<span style="background:#def7ec; color:#03543f; padding:4px 8px; border-radius:12px; font-size:11px; font-weight:600; display:inline-block;">Active</span>`
      : `<span style="background:#f3f4f6; color:#374151; padding:4px 8px; border-radius:12px; font-size:11px; font-weight:600; display:inline-block;">Inactive</span>`;

    return `
      <tr style="border-bottom:1px solid var(--border-light); height:40px;">
        <td style="text-align:center; padding:8px;"><input type="checkbox" class="pm-row-checkbox" data-id="${p.id}" ${isChecked} onclick="window._pmToggleRowSelect('${p.id}', this.checked)" style="cursor:pointer;" /></td>
        <td style="padding:8px; font-weight:500; color:var(--text); font-size:13px;">${p.name || ''}</td>
        <td style="padding:8px; color:var(--text-2); font-size:13px;">${p.brand || 'Generic'}</td>
        <td style="padding:8px; color:var(--text-2); font-size:13px;">${p._cat || p.categoryId || 'Hardware'}</td>
        <td style="padding:8px; color:var(--text-3); font-size:13px;">${p._subCat || p.subCategory || '-'}</td>
        <td style="padding:8px; color:var(--text); font-size:13px; font-family:var(--mono);">${p.rack || '-'}</td>
        <td style="padding:8px; color:var(--text); font-size:13px; font-family:var(--mono); text-align:center;">${p.row !== null && p.row !== undefined ? p.row : '-'}</td>
        <td style="padding:8px; color:var(--text); font-size:13px; font-family:var(--mono);">${p.col || '-'}</td>
        <td style="padding:8px; font-family:var(--mono); font-size:13px; color:var(--text);">₹${(p.sellingPrice || 0).toFixed(2)}</td>
        <td style="padding:8px; font-family:var(--mono); font-size:13px; color:var(--text-3);">₹${(p.purchasePrice || 0).toFixed(2)}</td>
        <td style="padding:8px; font-family:var(--mono); font-size:13px; color:var(--text); font-weight:600;">${p.currentStock || 0}</td>
        <td style="padding:8px; font-family:var(--mono); font-size:13px; color:var(--text-3);">${p.minStock || 5}</td>
        <td style="padding:8px; text-align:center;">${statusBadge}</td>
        <td style="padding:8px; color:var(--text-3); font-size:11px;">${updatedStr}</td>
        <td style="padding:8px; text-align:center;">
          <div style="display:flex; gap:4px; justify-content:center;">
            <button class="btn-ghost" onclick="window._pmOpenEditModal('${p.id}', true)" style="padding:4px; border:none; height:24px; width:24px; cursor:pointer;" title="View details"><i class="ti ti-eye"></i></button>
            <button class="btn-ghost" onclick="window._pmOpenEditModal('${p.id}', false)" style="padding:4px; border:none; height:24px; width:24px; cursor:pointer;" title="Edit product"><i class="ti ti-edit"></i></button>
            <button class="btn-ghost" onclick="window._pmDuplicateProduct('${p.id}')" style="padding:4px; border:none; height:24px; width:24px; cursor:pointer;" title="Duplicate"><i class="ti ti-copy"></i></button>
            <button class="btn-ghost" onclick="window._pmToggleArchiveProduct('${p.id}')" style="padding:4px; border:none; height:24px; width:24px; cursor:pointer;" title="${p.isActive ? 'Archive' : 'Activate'}"><i class="ti ${p.isActive ? 'ti-archive' : 'ti-circle-check'}"></i></button>
            <button class="btn-ghost" onclick="window._pmDeleteProduct('${p.id}')" style="padding:4px; border:none; height:24px; width:24px; color:var(--red); cursor:pointer;" title="Delete"><i class="ti ti-trash"></i></button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  const tableEl = document.getElementById('inventoryTable');
  if (tableEl) {
    makeTableResizable(tableEl);
  }
}

window.makeTableResizable = function (table) {
  const cols = table.querySelectorAll('th');
  cols.forEach(col => {
    if (col.querySelector('.resizer')) return;

    const resizer = document.createElement('div');
    resizer.classList.add('resizer');
    resizer.style.width = '6px';
    resizer.style.height = '100%';
    resizer.style.position = 'absolute';
    resizer.style.right = '0';
    resizer.style.top = '0';
    resizer.style.cursor = 'col-resize';
    resizer.style.userSelect = 'none';
    resizer.style.zIndex = '1';
    
    col.style.position = 'relative';
    col.appendChild(resizer);

    let startX = 0;
    let startWidth = 0;

    function onMouseMove(e) {
      const width = startWidth + (e.clientX - startX);
      col.style.width = width + 'px';
      col.style.minWidth = width + 'px';
    }

    function onMouseUp() {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      resizer.classList.remove('resizing');
    }

    resizer.addEventListener('mousedown', e => {
      e.preventDefault();
      e.stopPropagation();
      startX = e.clientX;
      startWidth = col.offsetWidth;
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
      resizer.classList.add('resizing');
    });
  });
}

window._filterInventoryTable = function () {
  renderInventoryTable();
};

window._updateInvProduct = function (productId, field, value) {
  const p = ProductService.getProduct(productId);
  if (!p) return;

  if (field === 'sellingPrice' || field === 'purchasePrice' || field === 'currentStock') {
    p[field] = Number(value) || 0;
  } else if (field === 'cat') {
    p._cat = value;
    p.categoryId = value.toLowerCase().replace(/\s+/g, '-');
  } else if (field === 'subCategory') {
    p.subCategory = value;
    p.subcategory = value;
  } else {
    p[field] = value;
  }

  ProductService.saveProductsToDB();
  UIRenderer.showToast('Product updated successfully', 'success');
};

window._updateInvLocation = function (productId, value) {
  const p = ProductService.getProduct(productId);
  if (!p) return;
  
  const match = value.match(/^([a-zA-Z0-9]+)-\((\d+),([a-zA-Z0-9])\)$/);
  if (match) {
    p.rack = match[1].toUpperCase();
    p.row = parseInt(match[2], 10);
    p.col = match[3].toLowerCase();
  } else {
    p.rack = value.trim();
    p.row = null;
    p.col = null;
  }
  
  ProductService.saveProductsToDB();
  UIRenderer.showToast('Product location updated', 'success');
};

window._updateAllowedUnits = function (productId, value) {
  const p = ProductService.getProduct(productId);
  if (!p) return;
  
  const unitNames = value.split(',').map(u => u.trim().toLowerCase()).filter(Boolean);
  p.allowedUnits = unitNames.map(unitId => {
    let baseUnit = 'piece';
    let baseFactor = 1;
    let step = 1;
    let minQty = 1;
    let price = p.sellingPrice;
    
    if (unitId === 'gram') {
      baseUnit = 'gram';
      baseFactor = 1;
      step = 50;
      minQty = 50;
      price = p.sellingPrice / 50;
    } else if (unitId === 'kilogram') {
      baseUnit = 'gram';
      baseFactor = 1000;
      step = 1;
      minQty = 1;
      price = p.sellingPrice / 1000;
    } else if (unitId === 'meter') {
      baseUnit = 'meter';
      baseFactor = 1;
      step = 1;
      minQty = 1;
    } else if (unitId === 'foot') {
      baseUnit = 'meter';
      baseFactor = 0.3048;
      step = 1;
      minQty = 1;
      price = p.sellingPrice / 0.3048;
    }
    
    return {
      unitId,
      name: unitId.charAt(0).toUpperCase() + unitId.slice(1),
      baseUnit,
      baseFactor,
      step,
      minQty,
      price
    };
  });
  
  ProductService.saveProductsToDB();
  UIRenderer.showToast('Product units updated', 'success');
};

// ── PRODUCT MANAGEMENT DASHBOARD LOGIC ───────────────────
let pmCurrentPage = 1;
const pmPageSize = 25;
let pmSelectedProductIds = new Set();
let pmIsInitialized = false;
let pmDashboardFilter = null;
let pmTotalPages = 1;

function initPMDropdowns() {
  const catFilter = document.getElementById('pmFilterCategory');
  const brandFilter = document.getElementById('pmFilterBrand');
  const locFilter = document.getElementById('pmFilterLocation');

  if (catFilter) {
    const prevCat = catFilter.value;
    catFilter.innerHTML = '<option value="">All Categories</option>';
    const categories = ProductService.getCategories() || [];
    categories.forEach(c => {
      const option = document.createElement('option');
      option.value = c.id;
      option.textContent = c.name;
      catFilter.appendChild(option);
    });
    catFilter.value = prevCat;
  }

  if (brandFilter) {
    const prevBrand = brandFilter.value;
    brandFilter.innerHTML = '<option value="">All Brands</option>';
    const brands = ProductService.getBrands() || [];
    brands.forEach(b => {
      const option = document.createElement('option');
      option.value = b.id;
      option.textContent = b.name;
      brandFilter.appendChild(option);
    });
    brandFilter.value = prevBrand;
  }

  if (locFilter) {
    const prevLoc = locFilter.value;
    locFilter.innerHTML = '<option value="">All Locations</option>';
    const locations = ProductService.getAllLocations() || [];
    locations.forEach(l => {
      const option = document.createElement('option');
      option.value = l.id;
      option.textContent = `Rack ${l.rack}`;
      locFilter.appendChild(option);
    });
    locFilter.value = prevLoc;
  }
}

window._pmOpenAddModal = function() {
  document.getElementById('pmModalTitle').textContent = 'Add Product';
  document.getElementById('pmModalSub').textContent = 'Enter details for the new product';
  document.getElementById('pmProductForm').reset();
  document.getElementById('pmProductId').value = '';
  document.getElementById('pmFormValidationAlert').style.display = 'none';

  setProductFormDisabled(false);
  populateModalUnits();

  const pieceCheck = document.querySelector('input[name="pmFormAllowedUnits"][value="piece"]');
  if (pieceCheck) pieceCheck.checked = true;

  document.getElementById('pmProductModal').style.display = 'flex';
  document.getElementById('pmFormName').focus();
};

window._pmOpenEditModal = function(productId, isReadOnly = false) {
  const product = ProductService.getProduct(productId);
  if (!product) return;

  document.getElementById('pmModalTitle').textContent = isReadOnly ? 'View Product' : 'Edit Product';
  document.getElementById('pmModalSub').textContent = isReadOnly ? 'Detailed view of the product' : 'Modify product details';
  document.getElementById('pmFormValidationAlert').style.display = 'none';

  document.getElementById('pmProductId').value = product.id;
  document.getElementById('pmFormName').value = product.name || '';
  document.getElementById('pmFormBrand').value = product.brand || 'Generic';
  document.getElementById('pmFormCategory').value = product._cat || product.categoryId || '';
  document.getElementById('pmFormSubcategory').value = product._subCat || product.subCategory || product.subcategory || '';
  document.getElementById('pmFormDescription').value = product.description || '';
  
  document.getElementById('pmFormRack').value = product.rack || '';
  document.getElementById('pmFormRow').value = product.row !== null && product.row !== undefined ? product.row : '';
  document.getElementById('pmFormCol').value = product.col || '';

  document.getElementById('pmFormSellingPrice').value = product.sellingPrice || 0;
  document.getElementById('pmFormCostPrice').value = product.purchasePrice || 0;
  document.getElementById('pmFormGST').value = product.gst || 18;
  document.getElementById('pmFormStock').value = product.currentStock || 0;
  document.getElementById('pmFormMinStock').value = product.minStock || 5;

  document.getElementById('pmFormSupplier').value = product.supplier || '';
  document.getElementById('pmFormKeywords').value = (product.keywords || []).join(', ');
  document.getElementById('pmFormStatus').value = product.isActive ? 'active' : 'inactive';
  document.getElementById('pmFormVariantType').value = product.variantType || '';
  document.getElementById('pmFormNotes').value = product.notes || '';

  populateModalUnits(product.defaultSellingUnit, product.allowedUnits || []);
  setProductFormDisabled(isReadOnly);

  document.getElementById('pmProductModal').style.display = 'flex';
};

function setProductFormDisabled(disabled) {
  const formInputs = document.querySelectorAll('#pmProductForm input, #pmProductForm textarea, #pmProductForm select');
  formInputs.forEach(input => {
    if (input.id === 'pmProductId') return;
    input.disabled = disabled;
  });
  
  const saveBtn = document.querySelector('#pmProductForm button[type="submit"]');
  if (saveBtn) saveBtn.style.display = disabled ? 'none' : 'block';
}

function populateModalUnits(defaultUnit = 'piece', allowedUnits = []) {
  const defaultSelect = document.getElementById('pmFormDefaultUnit');
  const allowedContainer = document.getElementById('pmFormAllowedUnitsCheckboxes');
  if (!defaultSelect || !allowedContainer) return;

  defaultSelect.innerHTML = '';
  allowedContainer.innerHTML = '';

  const allowedSet = new Set(allowedUnits.map(u => u.unitId || u.unit));

  Object.values(Schema.UNITS).forEach(unit => {
    const option = document.createElement('option');
    option.value = unit.id;
    option.textContent = unit.label;
    if (unit.id === defaultUnit) option.selected = true;
    defaultSelect.appendChild(option);

    const wrapper = document.createElement('label');
    wrapper.style.cssText = 'display:inline-flex; align-items:center; gap:4px; font-size:12px; font-weight:500; color:var(--text); cursor:pointer;';
    
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'pmFormAllowedUnits';
    checkbox.value = unit.id;
    checkbox.style.cursor = 'pointer';
    
    if (unit.id === defaultUnit) {
      checkbox.checked = true;
    } else if (allowedSet.has(unit.id)) {
      checkbox.checked = true;
    }
    
    const labelText = document.createElement('span');
    labelText.textContent = unit.label;
    
    wrapper.appendChild(checkbox);
    wrapper.appendChild(labelText);
    allowedContainer.appendChild(wrapper);
  });
}

window._pmOnDefaultUnitChange = function(newDefaultVal) {
  const checkbox = document.querySelector(`input[name="pmFormAllowedUnits"][value="${newDefaultVal}"]`);
  if (checkbox) {
    checkbox.checked = true;
  }
};

window._pmCloseProductModal = function() {
  document.getElementById('pmProductModal').style.display = 'none';
};

window._pmSaveProduct = function(event) {
  event.preventDefault();

  const productId = document.getElementById('pmProductId').value;
  const name = document.getElementById('pmFormName').value.trim();
  const brand = document.getElementById('pmFormBrand').value.trim();
  const cat = document.getElementById('pmFormCategory').value.trim();
  const sub = document.getElementById('pmFormSubcategory').value.trim();
  const description = document.getElementById('pmFormDescription').value.trim();
  
  const rack = document.getElementById('pmFormRack').value.trim();
  const row = document.getElementById('pmFormRow').value.trim();
  const col = document.getElementById('pmFormCol').value.trim();

  const sellingPrice = parseFloat(document.getElementById('pmFormSellingPrice').value);
  const purchasePrice = parseFloat(document.getElementById('pmFormCostPrice').value);
  const gst = parseFloat(document.getElementById('pmFormGST').value) || 18;
  const currentStock = parseFloat(document.getElementById('pmFormStock').value);
  const minStock = parseFloat(document.getElementById('pmFormMinStock').value) || 5;

  const supplier = document.getElementById('pmFormSupplier').value.trim();
  const keywords = document.getElementById('pmFormKeywords').value.trim();
  const status = document.getElementById('pmFormStatus').value;
  const variantType = document.getElementById('pmFormVariantType').value.trim();
  const notes = document.getElementById('pmFormNotes').value.trim();

  const defaultSellingUnit = document.getElementById('pmFormDefaultUnit').value;
  const allowedUnitsCheckboxes = document.querySelectorAll('input[name="pmFormAllowedUnits"]:checked');
  const allowedUnits = Array.from(allowedUnitsCheckboxes).map(cb => cb.value);

  const alertDiv = document.getElementById('pmFormValidationAlert');
  alertDiv.style.display = 'none';

  if (!name) {
    alertDiv.textContent = 'Product Name is required';
    alertDiv.style.display = 'block';
    return;
  }
  if (!brand) {
    alertDiv.textContent = 'Brand is required';
    alertDiv.style.display = 'block';
    return;
  }
  if (!cat) {
    alertDiv.textContent = 'Category is required';
    alertDiv.style.display = 'block';
    return;
  }
  if (isNaN(sellingPrice) || sellingPrice < 0) {
    alertDiv.textContent = 'Selling price cannot be negative';
    alertDiv.style.display = 'block';
    return;
  }
  if (isNaN(purchasePrice) || purchasePrice < 0) {
    alertDiv.textContent = 'Cost price cannot be negative';
    alertDiv.style.display = 'block';
    return;
  }
  if (isNaN(currentStock) || currentStock < 0) {
    alertDiv.textContent = 'Current Stock cannot be negative';
    alertDiv.style.display = 'block';
    return;
  }
  if (gst < 0 || gst > 28) {
    alertDiv.textContent = 'GST must be between 0% and 28%';
    alertDiv.style.display = 'block';
    return;
  }
  if (row !== '' && (isNaN(parseInt(row, 10)) || parseInt(row, 10) < 1)) {
    alertDiv.textContent = 'Row must be a positive integer';
    alertDiv.style.display = 'block';
    return;
  }

  const allProds = ProductService.getAllProducts(true);
  const isDuplicate = allProds.some(p => {
    if (p.id === productId) return false;
    return p.name.toLowerCase() === name.toLowerCase() &&
           p.brand.toLowerCase() === brand.toLowerCase() &&
           p._cat.toLowerCase() === cat.toLowerCase();
  });
  if (isDuplicate) {
    alertDiv.textContent = 'A product with this Name, Brand, and Category already exists';
    alertDiv.style.display = 'block';
    return;
  }

  const payload = {
    name, brand, cat, sub, description, rack, row, col,
    sellingPrice, purchasePrice, gst, currentStock, minStock,
    supplier, keywords, status, variantType, notes,
    defaultSellingUnit, allowedUnits
  };

  if (productId) {
    ProductService.updateProduct(productId, payload);
    UIRenderer.showToast('Product updated successfully', 'success');
  } else {
    ProductService.createProduct(payload);
    UIRenderer.showToast('Product added successfully', 'success');
  }

  window._pmCloseProductModal();
  initPMDropdowns();
  renderInventoryTable();
};

window._pmDuplicateProduct = function(productId) {
  const product = ProductService.getProduct(productId);
  if (!product) return;

  const payload = {
    name: product.name + ' (Copy)',
    brand: product.brand || 'Generic',
    cat: product._cat || 'Hardware',
    sub: product._subCat || '',
    description: product.description || '',
    rack: product.rack || '',
    row: product.row !== null ? product.row : '',
    col: product.col || '',
    sellingPrice: product.sellingPrice || 0,
    purchasePrice: product.purchasePrice || 0,
    gst: product.gst || 18,
    currentStock: product.currentStock || 0,
    minStock: product.minStock || 5,
    supplier: product.supplier || '',
    keywords: (product.keywords || []).join(', '),
    status: product.isActive ? 'active' : 'inactive',
    variantType: product.variantType || '',
    notes: product.notes || '',
    defaultSellingUnit: product.defaultSellingUnit || 'piece',
    allowedUnits: (product.allowedUnits || []).map(u => u.unitId || u.unit)
  };

  ProductService.createProduct(payload);
  UIRenderer.showToast('Product duplicated successfully', 'success');
  initPMDropdowns();
  renderInventoryTable();
};

window._pmToggleArchiveProduct = function(productId) {
  const product = ProductService.getProduct(productId);
  if (!product) return;

  const newStatus = product.isActive ? 'inactive' : 'active';
  ProductService.updateProduct(productId, { status: newStatus });
  UIRenderer.showToast(newStatus === 'active' ? 'Product activated' : 'Product archived', 'success');
  renderInventoryTable();
};

window._pmDeleteProduct = function(productId) {
  if (!confirm('Are you sure you want to delete this product?')) return;
  
  ProductService.deleteProduct(productId);
  UIRenderer.showToast('Product deleted successfully', 'success');
  
  pmSelectedProductIds.delete(productId);
  updatePMBulkBar();
  
  initPMDropdowns();
  renderInventoryTable();
};

window._pmRefresh = function() {
  initPMDropdowns();
  renderInventoryTable();
  UIRenderer.showToast('Product list refreshed', 'success');
};

window._pmToggleSelectAll = function(isChecked) {
  const rowCheckboxes = document.querySelectorAll('input.pm-row-checkbox');
  rowCheckboxes.forEach(cb => {
    cb.checked = isChecked;
    const pId = cb.getAttribute('data-id');
    if (isChecked) {
      pmSelectedProductIds.add(pId);
    } else {
      pmSelectedProductIds.delete(pId);
    }
  });
  updatePMBulkBar();
};

window._pmToggleRowSelect = function(productId, isChecked) {
  if (isChecked) {
    pmSelectedProductIds.add(productId);
  } else {
    pmSelectedProductIds.delete(productId);
  }
  
  const allCheckbox = document.getElementById('pmSelectAllCheckbox');
  if (allCheckbox) {
    const totalOnPage = document.querySelectorAll('input.pm-row-checkbox').length;
    const selectedOnPage = document.querySelectorAll('input.pm-row-checkbox:checked').length;
    allCheckbox.checked = (totalOnPage > 0 && totalOnPage === selectedOnPage);
  }
  updatePMBulkBar();
};

window._pmClearSelection = function() {
  pmSelectedProductIds.clear();
  const allCheckbox = document.getElementById('pmSelectAllCheckbox');
  if (allCheckbox) allCheckbox.checked = false;
  
  const rowCheckboxes = document.querySelectorAll('input.pm-row-checkbox');
  rowCheckboxes.forEach(cb => cb.checked = false);
  
  const bulkSelect = document.getElementById('pmBulkActionSelect');
  if (bulkSelect) bulkSelect.value = '';

  updatePMBulkBar();
};

function updatePMBulkBar() {
  const bulkBar = document.getElementById('pmBulkActionsContainer');
  const countLabel = document.getElementById('pmBulkSelectedCount');
  if (!bulkBar || !countLabel) return;

  const count = pmSelectedProductIds.size;
  if (count > 0) {
    countLabel.textContent = `${count} product${count > 1 ? 's' : ''} selected`;
    bulkBar.style.display = 'flex';
  } else {
    bulkBar.style.display = 'none';
  }
}

window._pmExecuteBulkAction = function(action) {
  if (!action) return;
  const count = pmSelectedProductIds.size;
  if (count === 0) return;

  const selectedIds = Array.from(pmSelectedProductIds);

  if (action === 'archive') {
    if (!confirm(`Are you sure you want to archive ${count} products?`)) {
      document.getElementById('pmBulkActionSelect').value = '';
      return;
    }
    selectedIds.forEach(id => {
      ProductService.updateProduct(id, { status: 'inactive' });
    });
    UIRenderer.showToast(`Archived ${count} products`, 'success');
  } else if (action === 'activate') {
    selectedIds.forEach(id => {
      ProductService.updateProduct(id, { status: 'active' });
    });
    UIRenderer.showToast(`Activated ${count} products`, 'success');
  } else if (action === 'delete') {
    if (!confirm(`Are you sure you want to delete ${count} products?`)) {
      document.getElementById('pmBulkActionSelect').value = '';
      return;
    }
    selectedIds.forEach(id => {
      ProductService.deleteProduct(id);
    });
    UIRenderer.showToast(`Deleted ${count} products`, 'success');
  } else if (action === 'updateCategory') {
    const val = prompt('Enter new Category name:');
    if (!val) {
      document.getElementById('pmBulkActionSelect').value = '';
      return;
    }
    selectedIds.forEach(id => {
      ProductService.updateProduct(id, { cat: val });
    });
    UIRenderer.showToast(`Updated category for ${count} products`, 'success');
  } else if (action === 'updateBrand') {
    const val = prompt('Enter new Brand name:');
    if (!val) {
      document.getElementById('pmBulkActionSelect').value = '';
      return;
    }
    selectedIds.forEach(id => {
      ProductService.updateProduct(id, { brand: val });
    });
    UIRenderer.showToast(`Updated brand for ${count} products`, 'success');
  } else if (action === 'updateLocation') {
    const val = prompt('Enter new Location (Format: Rack-Row-Col, e.g. B-2-a):');
    if (!val) {
      document.getElementById('pmBulkActionSelect').value = '';
      return;
    }
    const parts = val.split('-');
    const rack = parts[0] || '';
    const row = parts[1] || '';
    const col = parts[2] || '';
    selectedIds.forEach(id => {
      ProductService.updateProduct(id, { rack, row, col });
    });
    UIRenderer.showToast(`Updated location for ${count} products`, 'success');
  }

  window._pmClearSelection();
  initPMDropdowns();
  renderInventoryTable();
};

window._pmApplyFilters = function() {
  pmCurrentPage = 1;
  renderInventoryTable();
};

window._pmPrevPage = function() {
  if (pmCurrentPage > 1) {
    pmCurrentPage--;
    renderInventoryTable();
  }
};

window._pmNextPage = function() {
  if (pmCurrentPage < pmTotalPages) {
    pmCurrentPage++;
    renderInventoryTable();
  }
};

// Compatibility wrappers for any legacy calls
window._addNewInventoryProduct = function () {
  window._pmOpenAddModal();
};

window._deleteInventoryProduct = function (productId) {
  window._pmDeleteProduct(productId);
};

window._filterInventoryTable = function() {
  window._pmApplyFilters();
};

window._pmToggleDashboardFilter = function(filterType) {
  const cardLow = document.getElementById('pmCardLowStock');
  const cardOut = document.getElementById('pmCardOutOfStock');

  if (pmDashboardFilter === filterType) {
    pmDashboardFilter = null;
    if (cardLow) { cardLow.style.borderColor = ''; cardLow.style.backgroundColor = ''; cardLow.style.boxShadow = ''; }
    if (cardOut) { cardOut.style.borderColor = ''; cardOut.style.backgroundColor = ''; cardOut.style.boxShadow = ''; }
  } else {
    pmDashboardFilter = filterType;
    if (cardLow) {
      if (filterType === 'lowStock') {
        cardLow.style.borderColor = '#D97706';
        cardLow.style.backgroundColor = '#fffbeb';
        cardLow.style.boxShadow = '0 0 0 1px #D97706';
      } else {
        cardLow.style.borderColor = '';
        cardLow.style.backgroundColor = '';
        cardLow.style.boxShadow = '';
      }
    }
    if (cardOut) {
      if (filterType === 'outOfStock') {
        cardOut.style.borderColor = '#DC2626';
        cardOut.style.backgroundColor = '#fef2f2';
        cardOut.style.boxShadow = '0 0 0 1px #DC2626';
      } else {
        cardOut.style.borderColor = '';
        cardOut.style.backgroundColor = '';
        cardOut.style.boxShadow = '';
      }
    }
  }

  pmCurrentPage = 1;
  renderInventoryTable();
};

window._pmJumpToPage = function(pageNum) {
  pmCurrentPage = parseInt(pageNum) || 1;
  renderInventoryTable();
};

