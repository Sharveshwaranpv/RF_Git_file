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
  productSearchCategory = 'All';
  productSearchSubcategory = 'All';
  productSearchQuery = '';
  showProductSearch();
};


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

  showProductSearch();
  initLocationToggle();
  console.log('[RackFinder] Phase 2.1 initialized. Active orders:', OrderManager.getAllOrders().length,
    'History:', OrderManager.getCompletedOrders().length,
    'Trash:', OrderManager.getTrashOrders().length);
});

// ── VIEW NAVIGATION WITH SCROLL MEMORY ────────────────────

function saveScroll() {
  scrollMemory[currentView] = window.scrollY;
}

function switchTo(viewName, params = {}, isBack = false) {
  saveScroll();

  if (!isBack) {
    const currentOrderId = OrderManager.getCurrentOrder()?.id;
    const currentState = {
      view: currentView,
      orderId: (currentView === 'orderDetailView' || currentView === 'searchView') ? currentOrderId : null,
      historyTab: currentView === 'historyView' ? historyActiveTab : null
    };

    const targetOrderId = params.orderId || null;
    const targetTab = params.tab || null;

    const isDifferentView = currentView !== viewName;
    const isDifferentOrder = (viewName === 'orderDetailView' || viewName === 'searchView') && (currentState.orderId !== targetOrderId);
    const isDifferentTab = (viewName === 'historyView') && (currentState.historyTab !== targetTab);

    if (isDifferentView || isDifferentOrder || isDifferentTab) {
      navigationHistory.push(currentState);
    }
  }

  currentView = viewName;
  UIRenderer.showView(viewName);
  updateSidebarActiveState();
  updateWorkspaceLayout();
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

function showProductSearch(isBack = false) {
  switchTo('productSearchView', {}, isBack);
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
  if (isSame) {
    productSearchCategory = 'All';
  } else {
    productSearchCategory = cat;
  }
  productSearchSubcategory = 'All'; // Reset subcategory when category changes
  SearchManager.setCategory(productSearchCategory);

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
    showProductSearch();
    if (window.innerWidth <= 768) closeSidebar();
  });
};

window._setProductSubcategory = function (subcat) {
  productSearchSubcategory = subcat;
  showProductSearch();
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
  
  const result = OrderManager.addItem(orderId, selectedProduct, qty, unitId, grade);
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
            <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 140px; display: flex; align-items: center;">
              <i class="ti ti-file-invoice" aria-hidden="true" style="font-size: 14px; margin-right: 6px; flex-shrink: 0;"></i>${name}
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

  if (itemsHeaderEl) itemsHeaderEl.textContent = `Order Items — ${name}`;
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
      itemsListEl.innerHTML = items.map(item => {
        const unitPrice = parseFloat(item.unitPrice) || 0;
        const totalPrice = parseFloat(item.totalPrice) || 0;
        const sym = Schema.UNITS[item.unit]?.symbol || item.unit;
        return `
          <div class="order-workspace-item-card" style="padding: 10px; border-bottom: 1px solid var(--border-light); display: flex; flex-direction: column; gap: 8px;">
            <div class="order-workspace-item-info" style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
              <div class="order-workspace-item-name" style="font-weight: 600; font-size: 13px; color: var(--text);">
                ${item.name}${item.grade ? ` <span style="font-weight: normal; color: var(--text-3); font-size: 11px;">(${item.grade})</span>` : ''}
                <div style="font-size: 10px; font-weight: normal; color: var(--text-3); margin-top: 2px;">
                  ₹${unitPrice.toFixed(2)}/${sym}
                </div>
              </div>
              <button class="order-workspace-item-remove" onclick="event.stopPropagation(); window._wsRemoveItem(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}')" aria-label="Remove item" style="background: transparent; border: none; color: var(--text-3); cursor: pointer; padding: 4px; border-radius: 4px; transition: color 0.15s, background 0.15s;">
                <i class="ti ti-trash" aria-hidden="true" style="font-size: 14px;"></i>
              </button>
            </div>
            
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
              <div style="display: flex; align-items: center; gap: 4px;">
                <div class="qty-stepper sm">
                  <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._wsStepItemQty(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', -1)">-</button>
                  <input type="number" class="qty-value" value="${item.qty}" min="1" readonly style="width: 28px; font-size: 11px; height: 24px;" />
                  <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._wsStepItemQty(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', 1)">+</button>
                </div>
                <span class="unit-label" style="font-size: 11px; font-weight: 600; color: var(--text-3); text-transform: lowercase;">${sym}</span>
              </div>
              
              <div style="display: flex; align-items: center; gap: 8px;">
                <div style="display: inline-flex; align-items: center; gap: 2px;">
                  <span style="font-size: 10px; color: var(--text-3);">Total: ₹</span>
                  <input type="number" step="0.01" min="0" value="${totalPrice.toFixed(2)}"
                    style="width: 60px; text-align: right; padding: 2px 4px; border-radius: 4px; border: 1px solid var(--border-md); background: var(--surface); color: var(--text); font-family: var(--mono); font-size: 11px; outline: none; height: 24px;"
                    onchange="window._onTotalPriceEdit(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', this.value)"
                    onclick="event.stopPropagation();" />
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
}

window._openOrder = openOrderDetail;

// ── BACK NAVIGATION ───────────────────────────────────────

function goBack() {
  if (navigationHistory.length > 0) {
    const prevState = navigationHistory.pop();
    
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
    } else {
      showProductSearch(true);
    }
  } else {
    showProductSearch();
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

function showHistoryView(tab, isBack = false) {
  historyActiveTab = tab || historyActiveTab || 'completed';
  switchTo('historyView', { tab }, isBack);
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
  storage.saveAll(OrderManager.toJSON());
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
    storage.saveAll(OrderManager.toJSON());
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

  const result = OrderManager.addItem(order.id, selectedProduct, qty, unitId, grade);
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
  const priceDisplay = document.getElementById('mPriceDisplay');
  if (!qtyEl || !unitSelect || !priceDisplay) return;

  const qty = parseFloat(qtyEl.value) || 0;
  const unitId = unitSelect.value || 'piece';
  
  const calc = ProductService.calculateLineItem(selectedProduct.id, qty, unitId);
  if (calc) {
    priceDisplay.textContent = calc.displayText;
  } else {
    priceDisplay.textContent = '...';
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
