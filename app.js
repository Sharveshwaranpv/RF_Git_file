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
let pmFormDirty = false; // Tracks if the product form has unsaved changes
let orderChosenForSession = false; // Tracks if order was selected/created during active product modal session
let workspaceCollapsed = localStorage.getItem('workspaceCollapsed') === 'true'; // Collapse/expand state of the Order Workspace sidebar
let itemsCollapsed = false; // Accordion state for active order items list
let expandedOrderId = null; // ID of the inline expanded order card in the Customer Orders list
let showLocation = localStorage.getItem('showLocation') === 'true'; // Toggle for showing rack location in product list

window._animateOpenModal = function(modalEl) {
  if (!modalEl) return;
  modalEl.style.display = 'flex';
  modalEl.classList.remove('closing');
  // force reflow
  modalEl.offsetHeight;
  modalEl.classList.add('open');
};

window._animateCloseModal = function(modalEl) {
  if (!modalEl) return;
  modalEl.classList.remove('open');
  modalEl.classList.add('closing');
  
  const onTransitionEnd = function() {
    if (modalEl.classList.contains('closing')) {
      modalEl.style.display = 'none';
      modalEl.classList.remove('closing');
    }
    modalEl.removeEventListener('transitionend', onTransitionEnd);
  };
  modalEl.addEventListener('transitionend', onTransitionEnd);
  
  // Fallback timeout in case transitionend is skipped
  setTimeout(() => {
    if (modalEl.classList.contains('closing')) {
      modalEl.style.display = 'none';
      modalEl.classList.remove('closing');
    }
  }, 180);
};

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
    navInventory.classList.toggle('active', currentView === 'inventoryView' || currentView === 'productDetailsView');
  }
  const navImportCenter = document.getElementById('sidebarImportCenter');
  if (navImportCenter) {
    navImportCenter.classList.toggle('active', currentView === 'importCenterView');
  }
  const navHistory = document.getElementById('sidebarNavHistory');
  if (navHistory) {
    navHistory.classList.toggle('active', currentView === 'historyView');
  }
  const navPurchases = document.getElementById('sidebarPurchases');
  if (navPurchases) {
    navPurchases.classList.toggle('active', currentView === 'purchasesDashboardView' || currentView === 'purchaseOrderDetailsView');
  }
  const navSuppliers = document.getElementById('sidebarSuppliers');
  if (navSuppliers) {
    navSuppliers.classList.toggle('active', currentView === 'supplierDashboardView');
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

  // Phase 3: Initialize LogManager (connects to DBAdapter, runs daily cleanup)
  if (typeof LogManager !== 'undefined') {
    LogManager.init();
  }

  // Register LogManager with AuditService
  if (typeof AuditService !== 'undefined' && typeof LogManager !== 'undefined' && AuditService.setLogManager) {
    AuditService.setLogManager(LogManager);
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
        if (window._animateCloseModal) {
          window._animateCloseModal(selectorModal);
        } else {
          selectorModal.classList.remove('open');
          selectorModal.style.display = 'none';
        }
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

  // ── AUTH INITIALIZATION ──────────────────────────────────
  if (typeof AuthService !== 'undefined') {
    AuthService.init();
    AuthService.onAuthStateChanged(_onAuthStateChanged);

    // Show/hide demo section on login screen
    var demoSection = document.getElementById('authDemoSection');
    if (demoSection) {
      demoSection.style.display = AuthService.isDemoModeEnabled() ? '' : 'none';
    }
  }

  console.log('[StorePilot] Phase 2.1 initialized. Active orders:', OrderManager.getAllOrders().length,
    'History:', OrderManager.getCompletedOrders().length,
    'Trash:', OrderManager.getTrashOrders().length);

  // Setup dirty checks on Product Form
  const pmForm = document.getElementById('pmProductForm');
  if (pmForm) {
    pmForm.addEventListener('input', () => {
      const nameInput = document.getElementById('pmFormName');
      if (nameInput && !nameInput.disabled) {
        pmFormDirty = true;
      }
    });
  }
});

// ── GLOBAL DIRTY STATE REGISTRY ───────────────────────────
window._isPageDirty = function() {
  const pmModal = document.getElementById('pmProductModal');
  const isPmModalOpen = pmModal && (pmModal.style.display === 'flex' || pmModal.classList.contains('open'));
  if (isPmModalOpen && pmFormDirty) {
    return true;
  }
  return false;
};

window._resetPageDirty = function() {
  pmFormDirty = false;
};

// ── AUTH STATE MANAGEMENT ─────────────────────────────────

function _onAuthStateChanged(user) {
  const loginScreen = document.getElementById('authLoginScreen');
  const mainContent = document.querySelector('.main-content');
  const sidebar = document.querySelector('.sidebar');
  const demoBanner = document.getElementById('demoModeBanner');

  if (user) {
    // Authenticated — hide login, show app
    if (loginScreen) loginScreen.style.display = 'none';
    if (mainContent) mainContent.style.display = '';
    if (sidebar) sidebar.style.display = '';

    // Hide admin-only sidebar items for staff
    const isAdmin = typeof AuthService !== 'undefined' && AuthService.isAdmin();
    const catManageBtn = document.getElementById('sidebarManageCategories');
    if (catManageBtn) catManageBtn.style.display = isAdmin ? '' : 'none';

    // Show user info in sidebar
    const userInfo = document.getElementById('authUserInfo');
    if (userInfo) {
      userInfo.textContent = user.email + ' (' + user.role + ')';
      userInfo.style.display = 'block';
    }

    // Show demo mode banner if user has demo role
    const isDemo = typeof AuthService !== 'undefined' && AuthService.isDemo();
    if (demoBanner) {
      demoBanner.style.display = isDemo ? '' : 'none';
    }
    if (mainContent) {
      mainContent.style.paddingTop = isDemo ? '36px' : '';
    }
  } else {
    // Not authenticated — show login, hide app
    if (loginScreen) loginScreen.style.display = 'flex';
    if (mainContent) mainContent.style.display = 'none';
    if (sidebar) sidebar.style.display = 'none';
    if (demoBanner) demoBanner.style.display = 'none';
    if (mainContent) mainContent.style.paddingTop = '';
    // Close workspace if open
    const ws = document.getElementById('orderWorkspace');
    if (ws) ws.style.display = 'none';
  }
}

window._authLogin = function () {
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  const errorEl = document.getElementById('authError');
  const btn = document.getElementById('authLoginBtn');

  if (!email || !password) return;

  if (errorEl) errorEl.style.display = 'none';
  if (btn) { btn.disabled = true; btn.textContent = 'Signing in...'; }

  AuthService.login(email, password)
    .catch(function (e) {
      if (errorEl) {
        errorEl.textContent = e.message || 'Login failed. Please check your credentials.';
        errorEl.style.display = 'block';
      }
    })
    .finally(function () {
      if (btn) { btn.disabled = false; btn.textContent = 'Sign In'; }
    });
};

window._authDemoLogin = function () {
  const errorEl = document.getElementById('authError');
  const demoBtn = document.getElementById('authDemoBtn');
  const loginBtn = document.getElementById('authLoginBtn');

  if (errorEl) errorEl.style.display = 'none';
  if (demoBtn) { demoBtn.disabled = true; demoBtn.textContent = 'Signing in...'; }
  if (loginBtn) loginBtn.disabled = true;

  AuthService.loginAsDemo()
    .catch(function (e) {
      if (errorEl) {
        errorEl.textContent = e.message || 'Demo login failed. Please try again.';
        errorEl.style.display = 'block';
      }
    })
    .finally(function () {
      if (demoBtn) { demoBtn.disabled = false; demoBtn.textContent = 'Continue as Demo'; }
      if (loginBtn) loginBtn.disabled = false;
    });
};

window._closeDemoBanner = function () {
  const banner = document.getElementById('demoModeBanner');
  const mainContent = document.querySelector('.main-content');
  if (!banner) return;

  banner.style.opacity = '0';
  banner.style.transform = 'translateY(-100%)';
  setTimeout(function () {
    banner.style.display = 'none';
    banner.style.opacity = '';
    banner.style.transform = '';
    if (mainContent) mainContent.style.paddingTop = '';
  }, 260);
};

window._authLogout = function () {
  AuthService.logout().catch(function () {});
};

// ── VIEW NAVIGATION WITH SCROLL MEMORY ────────────────────

function saveScroll() {
  scrollMemory[currentView] = window.scrollY;
}

const NavigationManager = {
  backStack: [],
  forwardStack: [],
  maxSize: 30,

  getCurrentState: function() {
    const currentOrderId = OrderManager.getCurrentOrder()?.id;
    const state = {};
    if (currentView === 'productSearchView') {
      state.category = productSearchCategory;
      state.subcategory = productSearchSubcategory;
      state.query = productSearchQuery;
    } else if (currentView === 'orderDetailView' || currentView === 'searchView') {
      state.orderId = currentOrderId;
    } else if (currentView === 'historyView') {
      state.tab = historyActiveTab;
    }
    return {
      view: currentView,
      state: state
    };
  },

  pushCurrentState: function() {
    const state = this.getCurrentState();
    
    // Duplicate prevention: do not push consecutive duplicate views
    if (this.backStack.length > 0) {
      const top = this.backStack[this.backStack.length - 1];
      if (top.view === state.view && JSON.stringify(top.state) === JSON.stringify(state.state)) {
        return;
      }
    }
    
    this.backStack.push(state);
    if (this.backStack.length > this.maxSize) {
      this.backStack.shift();
    }
    this.forwardStack = [];
    this.updateButtons();
  },

  confirmNavigation: function(onConfirm) {
    const modal = document.getElementById('unsavedChangesModal');
    if (!modal) {
      onConfirm();
      return;
    }
    
    if (window._animateOpenModal) {
      window._animateOpenModal(modal);
    } else {
      modal.style.display = 'flex';
    }
    
    const stayBtn = document.getElementById('unsavedChangesStayBtn');
    const leaveBtn = document.getElementById('unsavedChangesLeaveBtn');
    
    stayBtn.onclick = function() {
      if (window._animateCloseModal) {
        window._animateCloseModal(modal);
      } else {
        modal.style.display = 'none';
      }
    };
    
    leaveBtn.onclick = function() {
      if (window._animateCloseModal) {
        window._animateCloseModal(modal);
      } else {
        modal.style.display = 'none';
      }
      if (window._resetPageDirty) {
        window._resetPageDirty();
      }
      const pmModal = document.getElementById('pmProductModal');
      if (pmModal) {
        if (window._animateCloseModal) {
          window._animateCloseModal(pmModal);
        } else {
          pmModal.style.display = 'none';
          pmModal.classList.remove('open');
        }
      }
      onConfirm();
    };
  },

  goBack: function() {
    if (this.backStack.length === 0) return;
    
    if (window._isPageDirty && window._isPageDirty()) {
      const self = this;
      this.confirmNavigation(function() {
        self.goBack();
      });
      return;
    }
    
    const currentState = this.getCurrentState();
    this.forwardStack.push(currentState);
    if (this.forwardStack.length > this.maxSize) {
      this.forwardStack.shift();
    }

    const prevState = this.backStack.pop();
    this.restoreState(prevState);
  },

  goForward: function() {
    if (this.forwardStack.length === 0) return;

    if (window._isPageDirty && window._isPageDirty()) {
      const self = this;
      this.confirmNavigation(function() {
        self.goForward();
      });
      return;
    }

    const currentState = this.getCurrentState();
    this.backStack.push(currentState);
    if (this.backStack.length > this.maxSize) {
      this.backStack.shift();
    }

    const nextState = this.forwardStack.pop();
    this.restoreState(nextState);
  },

  restoreState: function(navState) {
    const viewName = navState.view;
    const params = navState.state;

    if (viewName === 'productSearchView') {
      if (params.query !== undefined) {
        productSearchQuery = params.query;
      }
      showProductSearch({
        category: params.category || 'All',
        subcategory: params.subcategory || 'All'
      }, true);
    } else if (viewName === 'ordersListView') {
      showOrdersList(true);
    } else if (viewName === 'orderDetailView') {
      openOrderDetail(params.orderId, true);
    } else if (viewName === 'searchView') {
      openSearch(params.orderId, true);
    } else if (viewName === 'historyView') {
      showHistoryView(params.tab || 'completed', true);
    } else if (viewName === 'inventoryView') {
      window._showInventoryView(true);
    } else if (viewName === 'importCenterView') {
      window._showImportCenter(true);
    } else {
      showProductSearch(true);
    }
  },

  updateButtons: function() {
    const navBar = document.getElementById('globalActionBar');
    if (!navBar) return;

    const backBtn = navBar.querySelector('.global-back-btn');
    const frontBtn = navBar.querySelector('.global-front-btn');
    
    if (backBtn) {
      backBtn.disabled = (this.backStack.length === 0);
    }
    if (frontBtn) {
      frontBtn.disabled = (this.forwardStack.length === 0);
    }
  },

  updateBreadcrumbs: function() {
    const crumbs = ['Home'];
    
    if (currentView === 'productSearchView') {
      if (productSearchCategory && productSearchCategory !== 'All') {
        crumbs.push(productSearchCategory);
        if (productSearchSubcategory && productSearchSubcategory !== 'All') {
          crumbs.push(productSearchSubcategory);
        }
      }
    } else if (currentView === 'inventoryView') {
      crumbs.push('Inventory');
      const catFilter = document.getElementById('pmFilterCategory');
      if (catFilter && catFilter.value) {
        const selectedOption = catFilter.options[catFilter.selectedIndex];
        if (selectedOption && selectedOption.value) {
          crumbs.push(selectedOption.textContent);
        }
      }
    } else if (currentView === 'ordersListView') {
      crumbs.push('Orders');
    } else if (currentView === 'orderDetailView') {
      crumbs.push('Orders');
      const order = OrderManager.getOrder(currentOrderId);
      if (order) {
        const displayName = order.customerName || 'Walk-in';
        crumbs.push(`${displayName} #${order.ref || order.id}`);
      } else {
        crumbs.push('Order Details');
      }
    } else if (currentView === 'searchView') {
      crumbs.push('Orders');
      const order = OrderManager.getOrder(currentOrderId);
      if (order) {
        const displayName = order.customerName || 'Walk-in';
        crumbs.push(`${displayName} #${order.ref || order.id}`);
      } else {
        crumbs.push('Order');
      }
      crumbs.push('Add Products');
    } else if (currentView === 'historyView') {
      crumbs.push('History');
      crumbs.push(historyActiveTab === 'trash' ? 'Trash' : 'Completed');
    } else if (currentView === 'importCenterView') {
      crumbs.push('Import Center');
      var productImportEl = document.getElementById('productImportView');
      if (productImportEl && productImportEl.style.display !== 'none') {
        crumbs.push('Product Import');
      }
    }

    const container = document.getElementById('globalBreadcrumbs');
    if (container) {
      container.innerHTML = crumbs.map((crumb, idx) => {
        const isLast = idx === crumbs.length - 1;
        return `<span class="breadcrumb-item${isLast ? ' active' : ''}">${crumb}</span>`;
      }).join('<span class="breadcrumb-separator">&gt;</span>');
    }
  }
};

function updateBackButtonVisibility() {
  NavigationManager.updateButtons();
}

function switchTo(viewName, params = {}, isBack = false) {
  if (window._isPageDirty && window._isPageDirty()) {
    NavigationManager.confirmNavigation(function() {
      switchTo(viewName, params, isBack);
    });
    return;
  }

  saveScroll();

  if (!isBack) {
    NavigationManager.pushCurrentState();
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
  NavigationManager.updateButtons();
  NavigationManager.updateBreadcrumbs();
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
    if (window._animateCloseModal) {
      window._animateCloseModal(selectorModal);
    } else {
      selectorModal.classList.remove('open');
      setTimeout(() => { selectorModal.style.display = 'none'; }, 200);
    }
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

// ── BACK & FORWARD NAVIGATION ─────────────────────────────

function goBack() {
  NavigationManager.goBack();
}

function goForward() {
  NavigationManager.goForward();
}

window._goBack = goBack;
window._goForward = goForward;

// ── HOME NAVIGATION ─────────────────────────────────────

function goHome() {
  NavigationManager.backStack = [];
  NavigationManager.forwardStack = [];
  NavigationManager.updateButtons();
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
      if (window._animateOpenModal) {
        window._animateOpenModal(selectorModal);
      } else {
        selectorModal.style.display = 'flex';
        selectorModal.classList.add('open');
      }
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

  document.querySelectorAll('.sidebar-item').forEach(function(el) { el.classList.remove('active'); });
  var btn = document.getElementById('sidebarInventory');
  if (btn) btn.classList.add('active');
};

window._showProductDetails = function (productId) {
  const p = ProductService.getProduct(productId);
  if (!p) {
    UIRenderer.showToast('Product not found.', 'error');
    return;
  }

  switchTo('productDetailsView', {});
  UIRenderer.hidePickingList();

  // Basic Information
  document.getElementById('detailsProductName').textContent = p.name || 'Product Details';
  document.getElementById('detailsProductBrandSub').textContent = p.brand || 'Generic';
  document.getElementById('lblDetailsName').textContent = p.name || '—';
  document.getElementById('lblDetailsSku').textContent = p.barcode || '—';
  document.getElementById('lblDetailsCategory').textContent = p._cat || p.categoryId || '—';
  document.getElementById('lblDetailsBrand').textContent = p.brand || '—';
  document.getElementById('lblDetailsUnit').textContent = p.unit || 'Piece';

  const statusInfo = getProductStatusInfo(p);
  const statusEl = document.getElementById('lblDetailsStatus');
  if (statusEl) {
    statusEl.textContent = statusInfo.label;
    statusEl.style.color = statusInfo.color;
    statusEl.style.background = statusInfo.bg;
  }

  // Location
  document.getElementById('lblDetailsRack').textContent = p.rack || '—';
  document.getElementById('lblDetailsRow').textContent = (p.row !== null && p.row !== undefined) ? p.row : '—';
  document.getElementById('lblDetailsCol').textContent = p.col || '—';

  // Inventory
  const currentStock = p.currentStock || 0;
  const reservedStock = 0; // Placeholder
  const availableStock = currentStock - reservedStock;

  document.getElementById('lblDetailsCurrentStock').textContent = currentStock;
  document.getElementById('lblDetailsMinStock').textContent = p.minStock || 5;
  document.getElementById('lblDetailsReservedStock').textContent = `${reservedStock} (placeholder)`;
  document.getElementById('lblDetailsAvailableStock').textContent = availableStock;

  let inventoryUpdatedStr = '—';
  if (p.updatedAt) {
    const d = new Date(p.updatedAt);
    inventoryUpdatedStr = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  }
  document.getElementById('lblDetailsInventoryLastUpdated').textContent = inventoryUpdatedStr;

  // Pricing
  document.getElementById('lblDetailsSellingPrice').textContent = '₹' + (p.sellingPrice || 0).toFixed(2);
  document.getElementById('lblDetailsCostPrice').textContent = p.purchasePrice !== null ? '₹' + Number(p.purchasePrice).toFixed(2) : '—';

  // Import Information
  let createdStr = '—';
  if (p.createdAt) {
    const d = new Date(p.createdAt);
    createdStr = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  }
  document.getElementById('lblDetailsCreatedDate').textContent = createdStr;
  document.getElementById('lblDetailsLastUpdated').textContent = inventoryUpdatedStr;
  document.getElementById('lblDetailsImportBatch').textContent = p.importBatchId || '—';

  // Render Inventory Timeline
  renderProductTimeline(productId);

  // Highlight inventory sidebar
  document.querySelectorAll('.sidebar-item').forEach(function(el) { el.classList.remove('active'); });
  var btn = document.getElementById('sidebarInventory');
  if (btn) btn.classList.add('active');
};

function getProductInventoryTimeline(productId) {
  const p = ProductService.getProduct(productId);
  if (!p) return [];

  const events = [];

  // 1. Check for Import History / Creation
  let initialQty = p.currentStock || 0;
  let initialDate = p.createdAt ? new Date(p.createdAt) : new Date();
  let importRef = p.importBatchId || 'Initial Setup';
  let performer = 'System';
  let isImport = !!p.importBatchId;

  if (p.importBatchId && typeof ImportHistoryService !== 'undefined') {
    const history = ImportHistoryService.getHistoryByBatch(p.importBatchId);
    if (history && history.length > 0) {
      initialDate = new Date(history[0].importedAt || initialDate);
      performer = history[0].completedBy || 'System';
    }
  }

  // Add the initial creation/import event
  events.push({
    date: initialDate,
    type: isImport ? 'Import' : 'Manual Adjustment',
    qtyChange: initialQty,
    reference: importRef,
    performedBy: performer
  });

  // 2. Fetch completed sales/orders containing this product
  if (typeof OrderManager !== 'undefined') {
    const allCompleted = OrderManager.getCompletedOrders() || [];
    allCompleted.forEach(order => {
      if (order.items) {
        order.items.forEach(item => {
          if (item.productId === productId) {
            events.push({
              date: new Date(order.updatedAt || order.createdAt || order.completedAt || Date.now()),
              type: 'Sale',
              qtyChange: -Math.abs(item.qty || 0),
              reference: order.ref || order.id || 'SALE',
              performedBy: order.pickerName || order.createdBy || 'System'
            });
          }
        });
      }
    });
  }

  // 3. Fetch inventory batches (Purchase receipts / Additional imports)
  if (typeof InventoryBatchService !== 'undefined') {
    const batches = InventoryBatchService.getBatchesByProduct(productId) || [];
    batches.forEach(batch => {
      // Avoid duplicating the initial import if it matches the import batch ID
      if (p.importBatchId && batch.batchNumber === p.importBatchId) {
        return;
      }
      
      const isImportBatch = batch.batchNumber && (batch.batchNumber.startsWith('IMPORT') || batch.batchNumber.startsWith('imp_'));
      events.push({
        date: new Date(batch.receivedDate || batch.createdAt || Date.now()),
        type: isImportBatch ? 'Import' : 'Purchase',
        qtyChange: Math.abs(batch.quantity || 0),
        reference: batch.batchNumber || batch.id || 'BATCH',
        performedBy: 'System'
      });
    });
  }

  // 4. Fetch Audit Logs for stock movements, manual adjustments, transfers, returns, corrections
  if (typeof AuditService !== 'undefined') {
    const logs = AuditService.getLogsForEntity('inventory', productId) || [];
    logs.forEach(log => {
      if (log.action === Schema.AUDIT_ACTIONS.STOCK_MOVEMENT) {
        const mType = log.metadata ? log.metadata.movementType : '';
        let evType = 'Manual Adjustment';
        if (mType === 'transfer') evType = 'Transfer';
        else if (mType === 'return') evType = 'Return';
        else if (mType === 'correction') evType = 'Stock Correction';
        else if (mType === 'purchase') evType = 'Purchase';
        else if (mType === 'sale') evType = 'Sale';
        
        let change = 0;
        if (log.after && log.before) {
          change = (log.after.currentStock || 0) - (log.before.currentStock || 0);
        }
        
        // Skip zero change movements if any
        if (change === 0) return;

        events.push({
          date: new Date(log.createdAt || Date.now()),
          type: evType,
          qtyChange: change,
          reference: log.metadata.reference || log.id || 'ADJUST',
          performedBy: log.userId || 'System'
        });
      }
    });
  }

  // Sort events chronologically (oldest first) to compute running stock
  events.sort((a, b) => a.date - b.date);

  let runningStock = 0;
  events.forEach(ev => {
    runningStock += ev.qtyChange;
    ev.resultingStock = runningStock;
  });

  // Sort events reverse-chronologically (newest first) for UI
  events.sort((a, b) => b.date - a.date);

  return events;
}

function renderProductTimeline(productId) {
  const emptyStateEl = document.getElementById('detailsTimelineEmptyState');
  const tableContainerEl = document.getElementById('detailsTimelineTableContainer');
  const tbodyEl = document.getElementById('detailsTimelineBody');
  if (!emptyStateEl || !tableContainerEl || !tbodyEl) return;

  const timeline = getProductInventoryTimeline(productId) || [];

  if (timeline.length === 0) {
    emptyStateEl.style.display = 'block';
    tableContainerEl.style.display = 'none';
    return;
  }

  emptyStateEl.style.display = 'none';
  tableContainerEl.style.display = 'block';

  tbodyEl.innerHTML = timeline.map(ev => {
    let dateStr = '—';
    if (ev.date) {
      const d = new Date(ev.date);
      dateStr = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
    }

    let qtyStr = ev.qtyChange;
    let qtyColor = 'var(--text)';
    if (ev.qtyChange > 0) {
      qtyStr = '+' + ev.qtyChange;
      qtyColor = '#10B981';
    } else if (ev.qtyChange < 0) {
      qtyColor = '#EF4444';
    }

    // Badge styling for event type
    let badgeColor = '#3b82f6';
    let badgeBg = '#eff6ff';
    if (ev.type === 'Import') { badgeColor = '#6366f1'; badgeBg = '#e0e7ff'; }
    else if (ev.type === 'Purchase') { badgeColor = '#10b981'; badgeBg = '#ecfdf5'; }
    else if (ev.type === 'Sale') { badgeColor = '#ef4444'; badgeBg = '#fef2f2'; }
    else if (ev.type === 'Manual Adjustment' || ev.type === 'Stock Correction') { badgeColor = '#f59e0b'; badgeBg = '#fffbeb'; }
    else if (ev.type === 'Transfer') { badgeColor = '#8b5cf6'; badgeBg = '#f5f3ff'; }
    else if (ev.type === 'Return') { badgeColor = '#ec4899'; badgeBg = '#fdf2f8'; }

    return `
      <tr style="border-bottom:1px solid var(--border-light); height:40px;">
        <td style="padding:10px 16px; color:var(--text-2); white-space:nowrap;">${dateStr}</td>
        <td style="padding:10px 16px;">
          <span style="display:inline-block; padding:2px 8px; border-radius:4px; font-size:11px; font-weight:600; color:${badgeColor}; background:${badgeBg}; text-transform:uppercase;">
            ${ev.type}
          </span>
        </td>
        <td style="padding:10px 16px; text-align:right; font-family:var(--mono); font-weight:600; color:${qtyColor};">${qtyStr}</td>
        <td style="padding:10px 16px; text-align:right; font-family:var(--mono); color:var(--text-2);">Current Stock: ${ev.resultingStock}</td>
        <td style="padding:10px 16px; color:var(--text-3); font-family:var(--mono); font-size:12px;">${ev.reference || '—'}</td>
        <td style="padding:10px 16px; color:var(--text-3); font-size:12px;">${ev.performedBy || 'System'}</td>
      </tr>
    `;
  }).join('');
}

window._showPurchasesDashboard = function (isBack = false) {
  switchTo('purchasesDashboardView', {}, isBack);
  UIRenderer.hidePickingList();

  document.querySelectorAll('.sidebar-item').forEach(function(el) { el.classList.remove('active'); });
  var btn = document.getElementById('sidebarPurchases');
  if (btn) btn.classList.add('active');

  initMockPurchasesIfEmpty();
  renderPurchasesDashboard();
};

window._handleNewPurchaseOrder = function () {
  UIRenderer.showToast('New Purchase Order creation will be available in the next release.', 'info');
};

window._setPurchasesFilter = function (filterMode) {
  purchasesFilter = filterMode;
  
  const tabIds = {
    'all': 'tabPurchAll',
    'draft': 'tabPurchDraft',
    'ordered': 'tabPurchOrdered',
    'partially_received': 'tabPurchPartially',
    'received': 'tabPurchReceived',
    'cancelled': 'tabPurchCancelled'
  };

  Object.keys(tabIds).forEach(mode => {
    const btn = document.getElementById(tabIds[mode]);
    if (btn) {
      if (mode === filterMode) {
        btn.classList.add('active');
        btn.style.background = 'var(--surface-alt, #f1f5f9)';
        btn.style.color = 'var(--blue)';
        btn.style.borderBottom = '2px solid var(--blue)';
      } else {
        btn.classList.remove('active');
        btn.style.background = 'transparent';
        btn.style.color = 'var(--text-3)';
        btn.style.borderBottom = 'none';
      }
    }
  });

  renderPurchasesDashboard();
};

function initMockPurchasesIfEmpty() {
  if (typeof PurchaseService === 'undefined') return;
  const existing = PurchaseService.getAll();
  if (existing && existing.length > 0) return;

  const mocks = [
    {
      purchaseNumber: 'PO-2026-0001',
      supplierId: 'Supplier Alpha',
      status: 'received',
      purchaseDate: new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString(),
      expectedDeliveryDate: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(),
      grandTotal: 12500,
      notes: '120 items',
      createdBy: 'System'
    },
    {
      purchaseNumber: 'PO-2026-0002',
      supplierId: 'Industrial Supply Co.',
      status: 'approved',
      purchaseDate: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
      expectedDeliveryDate: new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString(),
      grandTotal: 28380,
      notes: '158 items',
      createdBy: 'System'
    },
    {
      purchaseNumber: 'PO-2026-0003',
      supplierId: 'Apex Tools',
      status: 'partially_received',
      purchaseDate: new Date(Date.now() - 1 * 24 * 3600 * 1000).toISOString(),
      expectedDeliveryDate: new Date(Date.now() + 4 * 24 * 3600 * 1000).toISOString(),
      grandTotal: 8900,
      notes: '30 items',
      createdBy: 'System'
    },
    {
      purchaseNumber: 'PO-2026-0004',
      supplierId: 'Supplier Alpha',
      status: 'draft',
      purchaseDate: new Date().toISOString(),
      expectedDeliveryDate: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
      grandTotal: 4200,
      notes: '30 items',
      createdBy: 'System'
    }
  ];

  mocks.forEach(m => {
    PurchaseService.createPurchase(m);
  });

  // Seed purchase items
  if (typeof DBAdapter !== 'undefined') {
    const existingItems = DBAdapter.query('purchase_items', {});
    if (!existingItems || existingItems.length === 0) {
      const purchaseItems = [
        { id: 'pi_1', purchaseId: 'PO-2026-0001', productId: 'prod_1', orderedQuantity: 20, unit: 'Box', unitCost: 450, lineTotal: 9000 },
        { id: 'pi_2', purchaseId: 'PO-2026-0001', productId: 'prod_5', orderedQuantity: 100, unit: 'Piece', unitCost: 35, lineTotal: 3500 },
        { id: 'pi_3', purchaseId: 'PO-2026-0002', productId: 'prod_20', orderedQuantity: 100, unit: 'Can', unitCost: 220, lineTotal: 22000 },
        { id: 'pi_4', purchaseId: 'PO-2026-0002', productId: 'prod_31', orderedQuantity: 58, unit: 'Can', unitCost: 110, lineTotal: 6380 },
        { id: 'pi_5', purchaseId: 'PO-2026-0003', productId: 'prod_1', orderedQuantity: 10, unit: 'Box', unitCost: 450, lineTotal: 4500 },
        { id: 'pi_6', purchaseId: 'PO-2026-0003', productId: 'prod_20', orderedQuantity: 20, unit: 'Can', unitCost: 220, lineTotal: 4400 },
        { id: 'pi_7', purchaseId: 'PO-2026-0004', productId: 'prod_31', orderedQuantity: 20, unit: 'Can', unitCost: 110, lineTotal: 2200 },
        { id: 'pi_8', purchaseId: 'PO-2026-0004', productId: 'prod_20', orderedQuantity: 10, unit: 'Can', unitCost: 200, lineTotal: 2000 }
      ];
      purchaseItems.forEach(item => {
        DBAdapter.write('purchase_items', item.id, item);
      });
    }
  }
}

function renderPurchasesDashboard() {
  if (typeof PurchaseService === 'undefined') return;

  const purchases = PurchaseService.getAll() || [];

  // Compute stats
  const total = purchases.length;
  const draft = purchases.filter(p => p.status === 'draft').length;
  const ordered = purchases.filter(p => p.status === 'ordered' || p.status === 'pending' || p.status === 'approved').length;
  const partially = purchases.filter(p => p.status === 'partially_received').length;
  const fully = purchases.filter(p => p.status === 'received').length;
  const cancelled = purchases.filter(p => p.status === 'cancelled').length;

  const elTotal = document.getElementById('purchStatTotal');
  if (elTotal) elTotal.textContent = total;

  const elDraft = document.getElementById('purchStatDraft');
  if (elDraft) elDraft.textContent = draft;

  const elOrdered = document.getElementById('purchStatOrdered');
  if (elOrdered) elOrdered.textContent = ordered;

  const elPartially = document.getElementById('purchStatPartially');
  if (elPartially) elPartially.textContent = partially;

  const elFully = document.getElementById('purchStatFully');
  if (elFully) elFully.textContent = fully;

  const elCancelled = document.getElementById('purchStatCancelled');
  if (elCancelled) elCancelled.textContent = cancelled;

  // Filter list
  let filtered = purchases;
  if (purchasesFilter !== 'all') {
    if (purchasesFilter === 'ordered') {
      filtered = purchases.filter(p => p.status === 'ordered' || p.status === 'pending' || p.status === 'approved');
    } else {
      filtered = purchases.filter(p => p.status === purchasesFilter);
    }
  }

  const emptyState = document.getElementById('purchDashboardEmptyState');
  const tableContainer = document.getElementById('purchDashboardTableContainer');
  const tbody = document.getElementById('purchasesTableBody');

  if (!emptyState || !tableContainer || !tbody) return;

  if (filtered.length === 0) {
    emptyState.style.display = 'block';
    tableContainer.style.display = 'none';
    return;
  }

  emptyState.style.display = 'none';
  tableContainer.style.display = 'block';

  tbody.innerHTML = filtered.map(p => {
    let orderDateStr = '—';
    if (p.purchaseDate) {
      const d = new Date(p.purchaseDate);
      orderDateStr = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    let deliveryDateStr = '—';
    if (p.expectedDeliveryDate) {
      const d = new Date(p.expectedDeliveryDate);
      deliveryDateStr = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    let itemsCount = 1;
    if (p.notes && p.notes.includes('items')) {
      const match = p.notes.match(/^(\d+)\s+items/);
      if (match) itemsCount = parseInt(match[1], 10);
    }

    let statusLabel = p.status;
    let statusColor = '#3b82f6';
    let statusBg = '#eff6ff';
    if (p.status === 'draft') {
      statusLabel = 'Draft';
      statusColor = '#6b7280';
      statusBg = '#f3f4f6';
    } else if (p.status === 'ordered' || p.status === 'pending' || p.status === 'approved') {
      statusLabel = 'Ordered';
      statusColor = '#3b82f6';
      statusBg = '#eff6ff';
    } else if (p.status === 'partially_received') {
      statusLabel = 'Partially Received';
      statusColor = '#f59e0b';
      statusBg = '#fffbeb';
    } else if (p.status === 'received') {
      statusLabel = 'Received';
      statusColor = '#10b981';
      statusBg = '#ecfdf5';
    } else if (p.status === 'cancelled') {
      statusLabel = 'Cancelled';
      statusColor = '#ef4444';
      statusBg = '#fef2f2';
    }

    return `
      <tr onclick="window._showPurchaseOrderDetails('${p.id}')" style="border-bottom:1px solid var(--border-light); height:48px; cursor:pointer;">
        <td style="padding:12px 14px; font-weight:600; color:var(--text); font-family:var(--mono);">${p.purchaseNumber || p.id}</td>
        <td style="padding:12px 14px; color:var(--text); font-weight:500;">${p.supplierId || '—'}</td>
        <td style="padding:12px 14px; color:var(--text-2); font-size:13px;">${orderDateStr}</td>
        <td style="padding:12px 14px; color:var(--text-2); font-size:13px;">${deliveryDateStr}</td>
        <td style="padding:12px 14px; color:var(--text-3); font-size:13px;">${itemsCount} items</td>
        <td style="padding:12px 14px;">
          <span style="display:inline-block; padding:4px 8px; border-radius:4px; font-size:11px; font-weight:600; color:${statusColor}; background:${statusBg}; text-transform:uppercase;">
            ${statusLabel}
          </span>
        </td>
        <td style="padding:12px 14px; font-family:var(--mono); font-size:13px; color:var(--text); font-weight:600;">₹${(p.grandTotal || 0).toFixed(2)}</td>
      </tr>
    `;
  }).join('');
}

window._showPurchaseOrderDetails = function (purchaseId) {
  if (typeof PurchaseService === 'undefined') return;

  const p = PurchaseService.getPurchase(purchaseId);
  if (!p) {
    UIRenderer.showToast('Purchase Order not found.', 'error');
    return;
  }

  switchTo('purchaseOrderDetailsView', {});
  UIRenderer.hidePickingList();

  // Highlight sidebar Purchases item
  document.querySelectorAll('.sidebar-item').forEach(function(el) { el.classList.remove('active'); });
  var btn = document.getElementById('sidebarPurchases');
  if (btn) btn.classList.add('active');

  // Populate Purchase Info
  document.getElementById('lblPurchDetailsTitle').textContent = `Purchase Order Details: ${p.purchaseNumber || p.id}`;
  document.getElementById('lblPurchDetailsSupplierSub').textContent = p.supplierId || 'Generic Supplier';
  
  document.getElementById('lblPurchDetailsNo').textContent = p.purchaseNumber || p.id;
  document.getElementById('lblPurchDetailsSupplier').textContent = p.supplierId || '—';

  let orderDateStr = '—';
  if (p.purchaseDate) {
    const d = new Date(p.purchaseDate);
    orderDateStr = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  }
  document.getElementById('lblPurchDetailsOrderDate').textContent = orderDateStr;

  let deliveryDateStr = '—';
  if (p.expectedDeliveryDate) {
    const d = new Date(p.expectedDeliveryDate);
    deliveryDateStr = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  }
  document.getElementById('lblPurchDetailsExpectedDelivery').textContent = deliveryDateStr;

  // Status badge
  let statusLabel = p.status;
  let statusColor = '#3b82f6';
  let statusBg = '#eff6ff';
  if (p.status === 'draft') {
    statusLabel = 'Draft';
    statusColor = '#6b7280';
    statusBg = '#f3f4f6';
  } else if (p.status === 'ordered' || p.status === 'pending' || p.status === 'approved') {
    statusLabel = 'Ordered';
    statusColor = '#3b82f6';
    statusBg = '#eff6ff';
  } else if (p.status === 'partially_received') {
    statusLabel = 'Partially Received';
    statusColor = '#f59e0b';
    statusBg = '#fffbeb';
  } else if (p.status === 'received') {
    statusLabel = 'Received';
    statusColor = '#10b981';
    statusBg = '#ecfdf5';
  } else if (p.status === 'cancelled') {
    statusLabel = 'Cancelled';
    statusColor = '#ef4444';
    statusBg = '#fef2f2';
  }

  const statusEl = document.getElementById('lblPurchDetailsStatus');
  if (statusEl) {
    statusEl.textContent = statusLabel;
    statusEl.style.color = statusColor;
    statusEl.style.background = statusBg;
  }

  // Populate Notes
  document.getElementById('lblPurchDetailsNotes').textContent = (p.notes && p.notes.trim()) ? p.notes : 'No notes available.';

  // Populate Items Table & Summary Calculations
  // Query purchase items from DBAdapter
  const items = DBAdapter.query('purchase_items', {
    where: [['purchaseId', '==', p.purchaseNumber || p.id]]
  }) || [];

  let totalItemsCount = 0;
  let computedSubtotal = 0;

  const tbody = document.getElementById('lblPurchDetailsItemsBody');
  if (tbody) {
    if (items.length === 0) {
      // If no items are stored, we fallback to parse notes or generate a fallback item
      let fallbackName = 'Generic Restock Item';
      let fallbackQty = 1;
      if (p.notes && p.notes.includes('items')) {
        const match = p.notes.match(/^(\d+)\s+items/);
        if (match) fallbackQty = parseInt(match[1], 10);
      }
      
      tbody.innerHTML = `
        <tr style="border-bottom:1px solid var(--border-light); height:40px;">
          <td style="padding:10px 16px; color:var(--text); font-weight:500;">${fallbackName}</td>
          <td style="padding:10px 16px; text-align:right; font-family:var(--mono);">${fallbackQty}</td>
          <td style="padding:10px 16px; color:var(--text-3);">Piece</td>
          <td style="padding:10px 16px; text-align:right; font-family:var(--mono);">₹${(p.grandTotal / fallbackQty || 0).toFixed(2)}</td>
          <td style="padding:10px 16px; text-align:right; font-family:var(--mono); font-weight:600;">₹${(p.grandTotal || 0).toFixed(2)}</td>
        </tr>
      `;
      totalItemsCount = fallbackQty;
      computedSubtotal = p.grandTotal || 0;
    } else {
      tbody.innerHTML = items.map(item => {
        // Find product name if cached
        let prodName = item.productId;
        let prodUnit = item.unit || 'Piece';
        if (typeof ProductService !== 'undefined') {
          const cachedProd = ProductService.getProduct(item.productId);
          if (cachedProd) {
            prodName = cachedProd.name || item.productId;
            prodUnit = cachedProd.unit || item.unit || 'Piece';
          }
        }

        const qty = item.orderedQuantity || 0;
        const cost = item.unitCost || 0;
        const total = item.lineTotal || (qty * cost);

        totalItemsCount += qty;
        computedSubtotal += total;

        return `
          <tr style="border-bottom:1px solid var(--border-light); height:40px;">
            <td style="padding:10px 16px; color:var(--text); font-weight:500;">
              <div>${prodName}</div>
              <div style="font-size:11px; color:var(--text-3); font-family:var(--mono);">${item.productId}</div>
            </td>
            <td style="padding:10px 16px; text-align:right; font-family:var(--mono);">${qty}</td>
            <td style="padding:10px 16px; color:var(--text-3);">${prodUnit}</td>
            <td style="padding:10px 16px; text-align:right; font-family:var(--mono);">₹${cost.toFixed(2)}</td>
            <td style="padding:10px 16px; text-align:right; font-family:var(--mono); font-weight:600;">₹${total.toFixed(2)}</td>
          </tr>
        `;
      }).join('');
    }
  }

  // Populate Summary fields
  document.getElementById('lblPurchDetailsTotalItems').textContent = totalItemsCount;
  document.getElementById('lblPurchDetailsSubtotal').textContent = '₹' + computedSubtotal.toFixed(2);
  
  // Tax representation (use PO tax data if available, otherwise show '—')
  if (p.taxAmount !== undefined && p.taxAmount !== null && p.taxAmount > 0) {
    document.getElementById('lblPurchDetailsTax').textContent = '₹' + p.taxAmount.toFixed(2);
  } else {
    document.getElementById('lblPurchDetailsTax').textContent = '—';
  }

  // Grand Total (from purchase order or computed subtotal)
  const grandTotalVal = p.grandTotal || computedSubtotal;
  document.getElementById('lblPurchDetailsGrandTotal').textContent = '₹' + grandTotalVal.toFixed(2);

  // Toggle Receive Goods button visibility
  const btnRec = document.getElementById('btnReceiveGoods');
  if (btnRec) {
    if (p.status === 'ordered' || p.status === 'pending' || p.status === 'approved' || p.status === 'partially_received') {
      btnRec.style.display = 'inline-block';
    } else {
      btnRec.style.display = 'none';
    }
  }
};

window._openReceiveGoodsModal = function () {
  const viewNoEl = document.getElementById('lblPurchDetailsNo');
  if (!viewNoEl) return;
  const purchaseId = viewNoEl.textContent;
  
  if (typeof PurchaseService === 'undefined') return;
  const p = PurchaseService.getPurchase(purchaseId);
  if (!p) return;

  document.getElementById('receivePurchaseId').value = purchaseId;
  document.getElementById('receiveModalTitle').textContent = `Receive Goods: ${p.purchaseNumber || p.id}`;

  const items = DBAdapter.query('purchase_items', {
    where: [['purchaseId', '==', purchaseId]]
  }) || [];

  const tbody = document.getElementById('receiveModalItemsBody');
  if (!tbody) return;

  if (items.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" style="padding:16px; text-align:center; color:var(--text-3);">No items found to receive.</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = items.map((item, idx) => {
    let prodName = item.productId;
    let prodUnit = item.unit || 'Piece';
    if (typeof ProductService !== 'undefined') {
      const cachedProd = ProductService.getProduct(item.productId);
      if (cachedProd) {
        prodName = cachedProd.name || item.productId;
        prodUnit = cachedProd.unit || item.unit || 'Piece';
      }
    }

    const ordered = item.orderedQuantity || 0;
    const previouslyReceived = item.receivedQuantity || 0;
    const remaining = Math.max(0, ordered - previouslyReceived);

    return `
      <tr style="border-bottom:1px solid var(--border-light); height:48px;" data-item-id="${item.id}" data-product-id="${item.productId}">
        <td style="padding:10px 16px; color:var(--text); font-weight:500;">
          <div>${prodName}</div>
          <div style="font-size:11px; color:var(--text-3); font-family:var(--mono);">${item.productId}</div>
        </td>
        <td style="padding:10px 16px; text-align:right; font-family:var(--mono);">${ordered}</td>
        <td style="padding:10px 16px; text-align:right; font-family:var(--mono); color:var(--text-2);">${previouslyReceived}</td>
        <td style="padding:10px 16px; text-align:right;">
          <input type="number" class="receive-now-input" min="0" max="${remaining}" value="${remaining}" 
                 style="width:80px; height:28px; text-align:right; border:1px solid var(--border-md); border-radius:4px; padding:0 6px;" 
                 oninput="window._validateReceiveNow(this, ${remaining})" />
        </td>
        <td style="padding:10px 16px; text-align:right; font-family:var(--mono); font-weight:600; color:var(--text-2);">${remaining}</td>
      </tr>
    `;
  }).join('');

  document.getElementById('purchReceiveGoodsModal').style.display = 'flex';
};

window._closeReceiveGoodsModal = function () {
  const modal = document.getElementById('purchReceiveGoodsModal');
  if (modal) modal.style.display = 'none';
};

window._validateReceiveNow = function (inputEl, maxVal) {
  let val = parseInt(inputEl.value, 10);
  if (isNaN(val) || val < 0) {
    inputEl.value = 0;
  } else if (val > maxVal) {
    inputEl.value = maxVal;
  }
};

window._confirmReceiveGoods = function () {
  const purchaseId = document.getElementById('receivePurchaseId').value;
  if (typeof PurchaseService === 'undefined') return;

  const p = PurchaseService.getPurchase(purchaseId);
  if (!p) return;

  const items = DBAdapter.query('purchase_items', {
    where: [['purchaseId', '==', purchaseId]]
  }) || [];

  const tbody = document.getElementById('receiveModalItemsBody');
  if (!tbody) return;

  const rows = tbody.querySelectorAll('tr[data-item-id]');
  const updates = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const itemId = row.getAttribute('data-item-id');
    const productId = row.getAttribute('data-product-id');
    const inputEl = row.querySelector('.receive-now-input');
    const qtyToReceive = parseInt(inputEl.value, 10) || 0;

    const item = items.find(it => it.id === itemId);
    if (!item) continue;

    const ordered = item.orderedQuantity || 0;
    const previouslyReceived = item.receivedQuantity || 0;
    const remaining = Math.max(0, ordered - previouslyReceived);

    if (qtyToReceive < 0 || qtyToReceive > remaining) {
      UIRenderer.showToast(`Invalid quantity to receive for item ${productId}.`, 'error');
      return;
    }

    if (qtyToReceive > 0) {
      updates.push({
        item: item,
        qtyToReceive: qtyToReceive,
        productId: productId
      });
    }
  }

  if (updates.length === 0) {
    UIRenderer.showToast('Please specify a positive quantity to receive for at least one item.', 'warning');
    return;
  }

  // 1. Process received quantities and update inventories/batches/audits
  updates.forEach(up => {
    const item = up.item;
    const qtyToReceive = up.qtyToReceive;
    const productId = up.productId;

    // A. Update Purchase Item quantities
    item.receivedQuantity = (item.receivedQuantity || 0) + qtyToReceive;
    item.remainingQuantity = Math.max(0, (item.orderedQuantity || 0) - item.receivedQuantity);
    DBAdapter.write('purchase_items', item.id, item);

    // B. Ensure inventory exists
    let oldStock = 0;
    if (typeof InventoryService !== 'undefined') {
      const inv = InventoryService.getInventory(productId);
      if (inv) {
        oldStock = inv.currentStock || 0;
      } else {
        InventoryService.createInventory({
          productId: productId,
          currentStock: 0,
          availableStock: 0,
          minimumStock: 5
        });
      }
    }

    // C. Update Inventory quantities (using InventoryAdjustmentService if available, otherwise fallback)
    if (typeof InventoryAdjustmentService !== 'undefined') {
      InventoryAdjustmentService.increaseStock(productId, qtyToReceive);
    } else if (typeof InventoryService !== 'undefined') {
      const inv = InventoryService.getInventory(productId);
      if (inv) {
        const newStock = oldStock + qtyToReceive;
        InventoryService.updateInventory(productId, {
          currentStock: newStock,
          availableStock: (inv.availableStock || 0) + qtyToReceive
        });
      }
    }

    const updatedInv = typeof InventoryService !== 'undefined' ? InventoryService.getInventory(productId) : null;
    const newStock = updatedInv ? (updatedInv.currentStock || 0) : (oldStock + qtyToReceive);

    // D. Create Inventory Batch
    if (typeof InventoryBatchService !== 'undefined') {
      const batchNo = p.purchaseNumber || p.id;
      const inv = typeof InventoryService !== 'undefined' ? InventoryService.getInventory(productId) : null;
      InventoryBatchService.createBatch({
        productId: productId,
        inventoryId: inv ? inv.id : ('inv_' + productId),
        batchNumber: batchNo,
        quantity: qtyToReceive,
        unitCost: item.unitCost || 0,
        receivedDate: new Date().toISOString(),
        notes: `Received from ${p.supplierId || 'Supplier'} via PO ${batchNo}`
      });
    }

    // E. Audit Stock Movement Log
    if (typeof AuditService !== 'undefined') {
      AuditService.logStockMovement(
        productId,
        'purchase',
        oldStock,
        newStock,
        {
          reference: p.purchaseNumber || p.id,
          qtyReceived: qtyToReceive,
          performedBy: 'System'
        }
      );
    }
  });

  // 2. Compute and Update Purchase Order status
  const allItems = DBAdapter.query('purchase_items', {
    where: [['purchaseId', '==', purchaseId]]
  }) || [];

  let allFullyReceived = true;
  let anyReceived = false;

  allItems.forEach(item => {
    const rec = item.receivedQuantity || 0;
    const ord = item.orderedQuantity || 0;
    if (rec < ord) {
      allFullyReceived = false;
    }
    if (rec > 0) {
      anyReceived = true;
    }
  });

  let newStatus = p.status;
  if (allFullyReceived) {
    newStatus = 'received';
  } else if (anyReceived) {
    newStatus = 'partially_received';
  }

  const oldStatus = p.status;
  if (newStatus !== oldStatus) {
    if (typeof PurchaseStatusService !== 'undefined') {
      try {
        PurchaseStatusService.updateStatus(p.id, newStatus);
      } catch (e) {
        PurchaseService.updatePurchase(p.id, { status: newStatus });
      }
    } else {
      PurchaseService.updatePurchase(p.id, { status: newStatus });
    }

    // Audit Purchase Order Status Transition Log
    if (typeof AuditService !== 'undefined') {
      AuditService.logPurchase(p.id, {
        before: { status: oldStatus },
        after: { status: newStatus },
        metadata: {
          purchaseNumber: p.purchaseNumber || p.id,
          action: 'status_transition'
        }
      });
    }
  }

  // Close Modal and notify
  window._closeReceiveGoodsModal();
  UIRenderer.showToast('Goods receipt confirmed and inventory updated successfully.', 'success');

  // Refresh Details View
  window._showPurchaseOrderDetails(purchaseId);
};

window._showSupplierDashboard = function (isBack = false) {
  switchTo('supplierDashboardView', {}, isBack);
  UIRenderer.hidePickingList();

  document.querySelectorAll('.sidebar-item').forEach(function(el) { el.classList.remove('active'); });
  var btn = document.getElementById('sidebarSuppliers');
  if (btn) btn.classList.add('active');

  initMockSuppliersIfEmpty();
  renderSupplierDashboard();
};

window._handleNewSupplier = function () {
  UIRenderer.showToast('New Supplier creation will be available in the next release.', 'info');
};

window._setSuppliersFilter = function (filterMode) {
  suppliersFilter = filterMode;

  const tabIds = {
    'all': 'tabSupAll',
    'active': 'tabSupActive',
    'inactive': 'tabSupInactive',
    'preferred': 'tabSupPreferred'
  };

  Object.keys(tabIds).forEach(mode => {
    const btn = document.getElementById(tabIds[mode]);
    if (btn) {
      if (mode === filterMode) {
        btn.classList.add('active');
        btn.style.background = 'var(--surface-alt, #f1f5f9)';
        btn.style.color = 'var(--blue)';
        btn.style.borderBottom = '2px solid var(--blue)';
      } else {
        btn.classList.remove('active');
        btn.style.background = 'transparent';
        btn.style.color = 'var(--text-3)';
        btn.style.borderBottom = 'none';
      }
    }
  });

  renderSupplierDashboard();
};

function initMockSuppliersIfEmpty() {
  if (typeof SupplierService === 'undefined') return;
  const existing = SupplierService.getAll();
  if (existing && existing.length > 0) return;

  const mocks = [
    {
      id: 'sup_apex',
      name: 'Apex Industrial Sales',
      contactPerson: 'Amit Sharma',
      phone: '+91 98765 43210',
      email: 'sales@apexindustrial.in',
      address: { city: 'Mumbai' },
      isActive: true,
      isPreferred: true,
      createdAt: new Date(Date.now() - 15 * 24 * 3600 * 1000).toISOString()
    },
    {
      id: 'sup_sudarshan',
      name: 'Sudarshan Fasteners',
      contactPerson: 'Sanjay Patel',
      phone: '+91 99887 76655',
      email: 'info@sudarshanfast.com',
      address: { city: 'Ahmedabad' },
      isActive: true,
      isPreferred: false,
      createdAt: new Date(Date.now() - 12 * 24 * 3600 * 1000).toISOString()
    },
    {
      id: 'sup_mahalaxmi',
      name: 'Mahalaxmi Metals & Tools',
      contactPerson: 'Ramesh Gupta',
      phone: '+91 94433 22110',
      email: 'orders@mahalaxmimetals.com',
      address: { city: 'Chennai' },
      isActive: true,
      isPreferred: false,
      createdAt: new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString()
    },
    {
      id: 'sup_kalyani',
      name: 'Kalyani Paints & Chemicals',
      contactPerson: 'Vikram Sen',
      phone: '+91 91234 56789',
      email: 'contact@kalyanipaints.co.in',
      address: { city: 'Kolkata' },
      isActive: true,
      isPreferred: true,
      createdAt: new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString()
    },
    {
      id: 'sup_vardhman',
      name: 'Vardhman Paints Depot',
      contactPerson: 'Nitin Shah',
      phone: '+91 90102 03040',
      email: 'vardhmanpaint@gmail.com',
      address: { city: 'Pune' },
      isActive: true,
      isPreferred: false,
      createdAt: new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString()
    },
    {
      id: 'sup_asianpaints',
      name: 'Asian Paints Regional Hub',
      contactPerson: 'Operations Head',
      phone: '+91 22 2847 2890',
      email: 'distrib@asianpaints.com',
      address: { city: 'Mumbai' },
      isActive: true,
      isPreferred: true,
      createdAt: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString()
    },
    {
      id: 'sup_indicus',
      name: 'Indicus Primer Corp',
      contactPerson: 'Rajesh Iyer',
      phone: '+91 88776 65544',
      email: 'support@indicusprimer.com',
      address: { city: 'Bengaluru' },
      isActive: true,
      isPreferred: false,
      createdAt: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString()
    },
    {
      id: 'sup_ratham',
      name: 'Ratham Chemical Works',
      contactPerson: 'K. Ratham',
      phone: '+91 44 2490 1234',
      email: 'rathamchem@yahoo.com',
      address: { city: 'Chennai' },
      isActive: false,
      isPreferred: false,
      createdAt: new Date(Date.now() - 1 * 24 * 3600 * 1000).toISOString()
    }
  ];

  mocks.forEach(s => {
    SupplierService.createSupplier(s);
  });
}

function renderSupplierDashboard() {
  if (typeof SupplierService === 'undefined') return;

  const suppliers = SupplierService.getAll() || [];

  const total = suppliers.length;
  const active = suppliers.filter(s => s.isActive).length;
  const inactive = suppliers.filter(s => !s.isActive).length;
  const preferred = suppliers.filter(s => s.isPreferred).length;

  const outstandingSuppliers = new Set();
  if (typeof PurchaseService !== 'undefined') {
    const purchases = PurchaseService.getAll() || [];
    purchases.forEach(p => {
      if (p.status === 'ordered' || p.status === 'pending' || p.status === 'approved' || p.status === 'partially_received') {
        if (p.supplierId) outstandingSuppliers.add(p.supplierId);
      }
    });
  }
  const outstanding = suppliers.filter(s => outstandingSuppliers.has(s.id) || outstandingSuppliers.has(s.name)).length;

  const thirtyDaysAgo = Date.now() - 30 * 24 * 3600 * 1000;
  const recent = suppliers.filter(s => {
    const date = new Date(s.createdAt);
    return date.getTime() > thirtyDaysAgo;
  }).length;

  const elTotal = document.getElementById('supStatTotal');
  if (elTotal) elTotal.textContent = total;

  const elActive = document.getElementById('supStatActive');
  if (elActive) elActive.textContent = active;

  const elInactive = document.getElementById('supStatInactive');
  if (elInactive) elInactive.textContent = inactive;

  const elPreferred = document.getElementById('supStatPreferred');
  if (elPreferred) elPreferred.textContent = preferred;

  const elOutstanding = document.getElementById('supStatOutstanding');
  if (elOutstanding) elOutstanding.textContent = outstanding;

  const elRecent = document.getElementById('supStatRecent');
  if (elRecent) elRecent.textContent = recent;

  let filtered = suppliers;
  if (suppliersFilter === 'active') {
    filtered = suppliers.filter(s => s.isActive);
  } else if (suppliersFilter === 'inactive') {
    filtered = suppliers.filter(s => !s.isActive);
  } else if (suppliersFilter === 'preferred') {
    filtered = suppliers.filter(s => s.isPreferred);
  }

  const emptyState = document.getElementById('supDashboardEmptyState');
  const tableContainer = document.getElementById('supDashboardTableContainer');
  const tbody = document.getElementById('suppliersTableBody');

  if (!emptyState || !tableContainer || !tbody) return;

  if (filtered.length === 0) {
    emptyState.style.display = 'block';
    tableContainer.style.display = 'none';
    return;
  }

  emptyState.style.display = 'none';
  tableContainer.style.display = 'block';

  tbody.innerHTML = filtered.map(s => {
    let lastPurchaseStr = '—';
    if (typeof PurchaseService !== 'undefined') {
      const pList = PurchaseService.getAll() || [];
      const supPurchases = pList.filter(p => p.supplierId === s.id || p.supplierId === s.name);
      if (supPurchases.length > 0) {
        supPurchases.sort((a, b) => new Date(b.purchaseDate).getTime() - new Date(a.purchaseDate).getTime());
        const latest = supPurchases[0];
        const d = new Date(latest.purchaseDate);
        lastPurchaseStr = `${latest.purchaseNumber || latest.id} (${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })})`;
      }
    }

    const statusLabel = s.isActive ? 'Active' : 'Inactive';
    const statusColor = s.isActive ? '#10b981' : '#6b7280';
    const statusBg = s.isActive ? '#ecfdf5' : '#f3f4f6';

    const preferredBadge = s.isPreferred ? `
      <span style="margin-left: 6px; display:inline-block; padding:2px 6px; border-radius:4px; font-size:10px; font-weight:600; color:#f59e0b; background:#fffbeb; border: 1px solid #fde8c3; text-transform:uppercase;">
        Pref
      </span>
    ` : '';

    return `
      <tr style="border-bottom:1px solid var(--border-light); height:48px;">
        <td style="padding:12px 14px; font-weight:600; color:var(--text);">
          <div style="display:flex; align-items:center;">
            ${s.name}
            ${preferredBadge}
          </div>
          <div style="font-size:11px; color:var(--text-3); font-family:var(--mono); margin-top:2px;">${s.id}</div>
        </td>
        <td style="padding:12px 14px; color:var(--text); font-weight:500;">${s.contactPerson || '—'}</td>
        <td style="padding:12px 14px; color:var(--text-2); font-size:13px; font-family:var(--mono);">${s.phone || '—'}</td>
        <td style="padding:12px 14px; color:var(--text-2); font-size:13px;">${s.email || '—'}</td>
        <td style="padding:12px 14px; color:var(--text-2); font-size:13px;">${(s.address && s.address.city) ? s.address.city : '—'}</td>
        <td style="padding:12px 14px;">
          <span style="display:inline-block; padding:4px 8px; border-radius:4px; font-size:11px; font-weight:600; color:${statusColor}; background:${statusBg}; text-transform:uppercase;">
            ${statusLabel}
          </span>
        </td>
        <td style="padding:12px 14px; font-size:13px; color:var(--text-2); font-weight:500;">${lastPurchaseStr}</td>
      </tr>
    `;
  }).join('');
}

// ── IMPORT CENTER ────────────────────────────────────────

window._showImportCenter = function (isBack = false) {
  switchTo('importCenterView', {}, isBack);
  UIRenderer.hidePickingList();

  // Reset to main view
  var main = document.getElementById('importCenterMain');
  var productView = document.getElementById('productImportView');
  if (main) main.style.display = '';
  if (productView) productView.style.display = 'none';

  document.querySelectorAll('.sidebar-item').forEach(function(el) { el.classList.remove('active'); });
  var btn = document.getElementById('sidebarImportCenter');
  if (btn) btn.classList.add('active');
};

window._openProductImport = function () {
  var main = document.getElementById('importCenterMain');
  var productView = document.getElementById('productImportView');
  if (main) main.style.display = 'none';
  if (productView) productView.style.display = '';

  // Show correct state based on whether a file is already loaded
  var zone = document.getElementById('importUploadZone');
  var info = document.getElementById('importFileInfo');
  if (importedFile) {
    if (zone) zone.style.display = 'none';
    if (info) info.style.display = '';
  } else {
    if (zone) zone.style.display = '';
    if (info) info.style.display = 'none';
  }
};

window._backToImportCenter = function () {
  var main = document.getElementById('importCenterMain');
  var productView = document.getElementById('productImportView');
  if (main) main.style.display = '';
  if (productView) productView.style.display = 'none';
};

// ── PRODUCT IMPORT — FILE UPLOAD ────────────────────────

var importedFile = null;    // { name, type, size, time, sheetNames, workbook }
var importedWorkbooks = {}; // cache: fileName -> workbook

window._handleFileSelect = function (e) {
  var file = e.target.files && e.target.files[0];
  if (file) processImportFile(file);
};

window._replaceImportFile = function () {
  importedFile = null;
  importedWorkbooks = {};
  selectedImportSheet = null;
  detectedHeaders = [];
  autoHeaderMatches = [];
  var info = document.getElementById('importFileInfo');
  var zone = document.getElementById('importUploadZone');
  var input = document.getElementById('importFileInput');
  var sheetSec = document.getElementById('importSheetSelectSection');
  var mappingSec = document.getElementById('importMappingSection');
  var continueBtn = document.getElementById('importContinueBtn');
  
  if (info) info.style.display = 'none';
  if (zone) zone.style.display = '';
  if (input) input.value = '';
  if (sheetSec) sheetSec.style.display = 'none';
  if (mappingSec) mappingSec.style.display = 'none';
  if (continueBtn) continueBtn.disabled = true;
};

function processImportFile(file) {
  // Validate file type
  var ext = file.name.split('.').pop().toLowerCase();
  if (ext !== 'xlsx' && ext !== 'csv') {
    UIRenderer.showToast('Unsupported file type. Please use .xlsx or .csv files.', 'error');
    return;
  }

  // Validate file is not empty
  if (file.size === 0) {
    UIRenderer.showToast('File is empty. Please select a valid file.', 'error');
    return;
  }

  var isExcel = ext === 'xlsx';
  var reader = new FileReader();

  reader.onload = function (e) {
    try {
      var data = new Uint8Array(e.target.result);
      var workbook = XLSX.read(data, { type: 'array', sheetStubs: true });

      var sheetNames = isExcel ? (workbook.SheetNames || []) : ['CSV File'];
      if (sheetNames.length === 0) {
        UIRenderer.showToast('Workbook contains no worksheets.', 'error');
        return;
      }

      importedFile = {
        name: file.name,
        type: isExcel ? 'Excel (.xlsx)' : 'CSV (.csv)',
        size: file.size,
        time: new Date(),
        sheetNames: sheetNames,
        workbook: workbook
      };

      displayImportFileInfo(importedFile);
      UIRenderer.showToast('File loaded successfully', 'success');
    } catch (err) {
      console.error('File read error:', err);
      UIRenderer.showToast('Failed to read file. It may be corrupted.', 'error');
    }
  };

  reader.onerror = function () {
    UIRenderer.showToast('Failed to read file.', 'error');
  };

  reader.readAsArrayBuffer(file);
}

function displayImportFileInfo(info) {
  var zone = document.getElementById('importUploadZone');
  var container = document.getElementById('importFileInfo');
  if (!container) return;

  // Hide upload zone, show info card
  if (zone) zone.style.display = 'none';
  container.style.display = '';

  // File icon color
  var iconEl = document.getElementById('importFileIcon');
  if (iconEl) {
    var isExcel = info.type.indexOf('Excel') !== -1;
    iconEl.style.background = isExcel ? '#f0fdf4' : '#eff6ff';
    iconEl.querySelector('i').style.color = isExcel ? '#16a34a' : '#2563eb';
  }

  // File name and meta
  var nameEl = document.getElementById('importFileName');
  if (nameEl) nameEl.textContent = info.name;

  var metaEl = document.getElementById('importFileMeta');
  if (metaEl) metaEl.textContent = info.type + ' \u00B7 ' + formatFileSize(info.size);

  // Detail grid
  var dName = document.getElementById('importDetailName');
  if (dName) dName.textContent = info.name;

  var dType = document.getElementById('importDetailType');
  if (dType) dType.textContent = info.type;

  var dSize = document.getElementById('importDetailSize');
  if (dSize) dSize.textContent = formatFileSize(info.size);

  var dTime = document.getElementById('importDetailTime');
  if (dTime) dTime.textContent = info.time.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });

  var dSheets = document.getElementById('importDetailSheets');
  if (dSheets) {
    if (info.type.indexOf('Excel') !== -1) {
      dSheets.textContent = info.sheetNames.length + ' worksheet' + (info.sheetNames.length !== 1 ? 's' : '') + ': ' + info.sheetNames.join(', ');
    } else {
      dSheets.textContent = 'CSV File';
    }
  }

  // Show success message
  var successMsg = document.getElementById('importSuccessMsg');
  if (successMsg) successMsg.style.display = '';

  // Render sheet selector
  var isCSV = info.type.indexOf('CSV') !== -1;
  renderSheetSelector(isCSV, info.sheetNames);
}

var selectedImportSheet = null;
var detectedHeaders = [];

function renderSheetSelector(isCSV, sheetNames) {
  var section = document.getElementById('importSheetSelectSection');
  var listContainer = document.getElementById('importSheetList');
  var continueBtn = document.getElementById('importContinueBtn');
  
  if (!section || !listContainer || !continueBtn) return;
  
  listContainer.innerHTML = '';
  
  if (isCSV) {
    section.style.display = 'block';
    listContainer.innerHTML = `
      <div class="sheet-item selected" style="cursor: default;">
        <i class="ti ti-file" style="color: var(--blue); font-size: 16px;"></i>
        <span style="font-weight: 500;">CSV File</span>
      </div>
    `;
    selectedImportSheet = 'CSV File';
    if (importedFile) importedFile.selectedSheet = 'CSV File';
    continueBtn.disabled = false;
  } else {
    section.style.display = 'block';
    if (!sheetNames || sheetNames.length === 0) {
      listContainer.innerHTML = `
        <div style="font-size: 12px; color: var(--danger); padding: 8px;">
          Error: Workbook contains no worksheets.
        </div>
      `;
      selectedImportSheet = null;
      if (importedFile) importedFile.selectedSheet = null;
      continueBtn.disabled = true;
      return;
    }
    
    // Auto-select the first worksheet
    selectedImportSheet = sheetNames[0];
    if (importedFile) importedFile.selectedSheet = sheetNames[0];
    continueBtn.disabled = false;
    
    sheetNames.forEach(function(name, index) {
      var item = document.createElement('div');
      item.className = 'sheet-item' + (index === 0 ? ' selected' : '');
      item.onclick = function() {
        window._selectWorksheet(name);
      };
      
      var isSelected = index === 0;
      var iconClass = isSelected ? 'ti-circle-check-filled' : 'ti-circle';
      var iconColor = isSelected ? 'var(--blue)' : 'var(--text-3)';
      
      item.innerHTML = `
        <i class="ti ${iconClass}" style="color: ${iconColor}; font-size: 16px;"></i>
        <span>${name}</span>
      `;
      listContainer.appendChild(item);
    });
  }
  
  // Detect headers for the default worksheet
  runHeaderDetection();
}

window._selectWorksheet = function(sheetName) {
  selectedImportSheet = sheetName;
  if (importedFile) importedFile.selectedSheet = sheetName;
  var items = document.querySelectorAll('#importSheetList .sheet-item');
  items.forEach(function(item) {
    var span = item.querySelector('span');
    var icon = item.querySelector('i');
    if (span && span.textContent === sheetName) {
      item.classList.add('selected');
      if (icon) {
        icon.className = 'ti ti-circle-check-filled';
        icon.style.color = 'var(--blue)';
      }
    } else {
      item.classList.remove('selected');
      if (icon) {
        icon.className = 'ti ti-circle';
        icon.style.color = 'var(--text-3)';
      }
    }
  });
  
  var continueBtn = document.getElementById('importContinueBtn');
  if (continueBtn) continueBtn.disabled = false;
  
  // Detect headers for newly selected worksheet
  runHeaderDetection();
};

function runHeaderDetection() {
  var mappingSec = document.getElementById('importMappingSection');
  var tableBody = document.getElementById('importMappingTableBody');
  var continueBtn = document.getElementById('importContinueBtn');
  
  if (!mappingSec || !tableBody) return;
  
  tableBody.innerHTML = '';
  detectedHeaders = [];
  autoHeaderMatches = [];
  
  if (!importedFile || !importedFile.workbook) {
    mappingSec.style.display = 'none';
    return;
  }
  
  var sheetName = selectedImportSheet;
  var actualSheetName = (sheetName === 'CSV File') ? importedFile.workbook.SheetNames[0] : sheetName;
  var worksheet = importedFile.workbook.Sheets[actualSheetName];
  
  if (!worksheet) {
    mappingSec.style.display = 'block';
    tableBody.innerHTML = `
      <tr>
        <td colspan="3" style="padding:16px; text-align:center; color:var(--danger); font-weight:500;">
          <i class="ti ti-alert-triangle" style="margin-right:6px;"></i> Worksheet could not be read.
        </td>
      </tr>
    `;
    if (continueBtn) continueBtn.disabled = true;
    return;
  }
  
  // Detect header row index
  var headerRowIndex = ImportHeaderService.detectHeaderRow(worksheet);
  if (headerRowIndex < 0) {
    mappingSec.style.display = 'block';
    tableBody.innerHTML = `
      <tr>
        <td colspan="3" style="padding:16px; text-align:center; color:var(--danger); font-weight:500;">
          <i class="ti ti-alert-triangle" style="margin-right:6px;"></i> No headers found. The worksheet is empty or contains blank rows.
        </td>
      </tr>
    `;
    if (continueBtn) continueBtn.disabled = true;
    return;
  }
  
  // Extract headers
  detectedHeaders = ImportHeaderService.extractHeaders(worksheet, headerRowIndex);
  
  if (detectedHeaders.length === 0) {
    mappingSec.style.display = 'block';
    tableBody.innerHTML = `
      <tr>
        <td colspan="3" style="padding:16px; text-align:center; color:var(--danger); font-weight:500;">
          <i class="ti ti-alert-triangle" style="margin-right:6px;"></i> No headers extracted from the selected worksheet.
        </td>
      </tr>
    `;
    if (continueBtn) continueBtn.disabled = true;
    return;
  }
  
  // Populate mapping table
  mappingSec.style.display = 'block';
  
  detectedHeaders.forEach(h => {
    // Run match logic
    var matchResult = ImportMatchingService.matchHeader(h.rawName);
    
    autoHeaderMatches.push({
      header: h,
      matchedField: matchResult.matchedField,
      confidence: matchResult.confidence,
      fieldKey: matchResult.fieldKey
    });
    
    // Choose confidence color style
    var confColor = '#dc2626'; // Red for 0%
    if (matchResult.confidence === 100) {
      confColor = '#16a34a'; // Green
    } else if (matchResult.confidence > 0) {
      confColor = '#ca8a04'; // Yellow
    }
    
    var row = document.createElement('tr');
    row.style.borderBottom = '1px solid var(--border-light)';
    
    var headerLabel = h.rawName;
    if (h.isDuplicate) {
      headerLabel += ' <span style="font-size:10px; color:#dc2626; font-weight:normal;">(Duplicate)</span>';
    }
    
    var isMatched = matchResult.matchedField !== 'Not Matched';
    var matchedFieldHtml = isMatched 
      ? `<span style="font-weight: 600; color: var(--text);">${matchResult.matchedField}</span>`
      : `<span style="font-style: italic; color: var(--text-3);">Not Matched</span>`;
      
    row.innerHTML = `
      <td style="padding:10px 14px; color:var(--text-2); font-weight:500;">${headerLabel}</td>
      <td style="padding:10px 14px;">${matchedFieldHtml}</td>
      <td style="padding:10px 14px; text-align:right; font-weight:600; color:${confColor};">${matchResult.confidence}%</td>
    `;
    tableBody.appendChild(row);
  });
  
  if (continueBtn) continueBtn.disabled = false;
}

var autoHeaderMatches = [];

window._onImportContinue = async function() {
  if (!importedFile || !importedFile.workbook) {
    UIRenderer.showToast('No workbook loaded.', 'error');
    return;
  }

  var sheetName = selectedImportSheet;
  var actualSheetName = (sheetName === 'CSV File') ? importedFile.workbook.SheetNames[0] : sheetName;
  var worksheet = importedFile.workbook.Sheets[actualSheetName];

  if (!worksheet) {
    UIRenderer.showToast('Worksheet could not be read.', 'error');
    return;
  }

  // Delegate the entire Import Center UI workflow to the ImportCenterController
  var result = await ImportCenterController.startImport({
    worksheet: worksheet,
    sheetName: sheetName,
    fileName: importedFile.name
  });

  if (!result) {
    // Cancelled import
    UIRenderer.showToast('Import cancelled.', 'info');
    return;
  }

  if (!result.success) {
    var errorMsg = (result.errors && result.errors.length > 0) ? result.errors[0].message : 'Import failed.';
    UIRenderer.showToast(errorMsg, 'error');
    return;
  }

  // Success message
  var totalImported = result.importedProducts + result.incompleteProducts;
  if (result.reviewRequired) {
    var dupRows = (result.duplicateResult ? result.duplicateResult.totalDuplicateRows : 0);
    var conflicts = (result.conflictResult ? result.conflictResult.conflicts.length : 0);
    var typos = (result.similarityResult ? result.similarityResult.groups.length : 0);
    var totalReview = dupRows + conflicts + typos;
    UIRenderer.showToast(`Import completed with review items. ${totalImported} products imported, ${totalReview} items sent to Review Queue.`, 'warning');
  } else {
    UIRenderer.showToast(`Import completed successfully. ${totalImported} products imported.`, 'success');
  }

  // Refresh Inventory using the existing application architecture
  if (typeof window._showInventoryView === 'function') {
    window._showInventoryView();
  } else {
    renderInventoryTable();
  }
};





function formatFileSize(bytes) {
  if (bytes === 0) return '0 B';
  var units = ['B', 'KB', 'MB', 'GB'];
  var i = Math.floor(Math.log(bytes) / Math.log(1024));
  return (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0) + ' ' + units[i];
}

// ── DRAG & DROP SETUP ──────────────────────────────────

function setupImportDragDrop() {
  var zone = document.getElementById('importUploadZone');
  if (!zone) return;

  zone.addEventListener('dragover', function (e) {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.add('drag-active');
  });

  zone.addEventListener('dragleave', function (e) {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.remove('drag-active');
  });

  zone.addEventListener('drop', function (e) {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.remove('drag-active');
    var file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) processImportFile(file);
  });
}

// Initialize drag & drop when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', setupImportDragDrop);
} else {
  setupImportDragDrop();
}

function getProductStatusInfo(p) {
  if (!p.isActive) {
    return { label: 'Inactive', color: '#6b7280', bg: '#f3f4f6' };
  }
  const stock = p.currentStock || 0;
  const minStock = p.minStock || 5;
  if (stock === 0) {
    return { label: 'Out of Stock', color: '#ef4444', bg: '#fef2f2' };
  }
  if (stock <= minStock) {
    return { label: 'Low Stock', color: '#f59e0b', bg: '#fffbeb' };
  }
  return { label: 'In Stock', color: '#10b981', bg: '#ecfdf5' };
}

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
  const lowStockProducts = products.filter(p => p.isActive && (p.currentStock || 0) <= (p.minStock || 5)).length;
  const outOfStockProducts = products.filter(p => p.isActive && (p.currentStock || 0) === 0).length;

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  const recentlyUpdated = products.filter(p => p.updatedAt && new Date(p.updatedAt) >= sevenDaysAgo).length;

  // Update Stats UI
  const elTotal = document.getElementById('pmStatTotal');
  if (elTotal) elTotal.textContent = totalProducts;

  const elActive = document.getElementById('pmStatActive');
  if (elActive) elActive.textContent = activeProducts;

  const elInactive = document.getElementById('pmStatInactive');
  if (elInactive) elInactive.textContent = inactiveProducts;

  const elLowStock = document.getElementById('pmStatLowStock');
  if (elLowStock) elLowStock.textContent = lowStockProducts;

  const elOutOfStock = document.getElementById('pmStatOutOfStock');
  if (elOutOfStock) elOutOfStock.textContent = outOfStockProducts;

  const elRecentlyUpdated = document.getElementById('pmStatRecentlyUpdated');
  if (elRecentlyUpdated) elRecentlyUpdated.textContent = recentlyUpdated;

  // Apply filters
  const searchInput = document.getElementById('pmSearchInput');
  const searchVal = searchInput ? searchInput.value.toLowerCase().trim() : '';

  const catFilter = document.getElementById('pmFilterCategory');
  const catVal = catFilter ? catFilter.value : '';

  const locFilter = document.getElementById('pmFilterLocation');
  const locVal = locFilter ? locFilter.value : '';

  const statusFilter = document.getElementById('pmFilterStatus');
  const statusVal = statusFilter ? statusFilter.value : '';

  let filtered = products.filter(p => {
    // Dashboard Quick Filters
    if (pmDashboardFilter === 'active') {
      if (!p.isActive) return false;
    } else if (pmDashboardFilter === 'inactive') {
      if (p.isActive) return false;
    } else if (pmDashboardFilter === 'lowStock') {
      if (!p.isActive || (p.currentStock || 0) > (p.minStock || 5)) return false;
    } else if (pmDashboardFilter === 'outOfStock') {
      if (!p.isActive || (p.currentStock || 0) !== 0) return false;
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
        <td colspan="7" style="text-align:center; padding:24px; color:var(--text-3);">
          No products found matching the filters.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = paginated.map(p => {
    // Format last updated date
    let updatedStr = '-';
    if (p.updatedAt) {
      const d = new Date(p.updatedAt);
      updatedStr = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
    }

    const statusInfo = getProductStatusInfo(p);
    const categoryStr = p._cat || p.categoryId || '—';

    return `
      <tr onclick="window._showProductDetails('${p.id}')" style="border-bottom:1px solid var(--border-light); height:48px; cursor:pointer;">
        <td style="padding:12px 14px; font-weight:600; color:var(--text);">
          <div style="font-weight:600; color:var(--text);">${p.name || ''}</div>
          <div style="font-size:11px; color:var(--text-3); font-weight:normal;">${p.brand || 'Generic'}</div>
        </td>
        <td style="padding:12px 14px; color:var(--text-2); font-size:13px;">${categoryStr}</td>
        <td style="padding:12px 14px; font-family:var(--mono); font-size:13px; color:var(--text); font-weight:600;">${p.currentStock || 0}</td>
        <td style="padding:12px 14px; color:var(--text-3); font-size:12px;">${p.unit || 'Piece'}</td>
        <td style="padding:12px 14px; font-family:var(--mono); font-size:13px; color:var(--text-3);">${p.minStock || 5}</td>
        <td style="padding:12px 14px;">
          <span style="display:inline-block; padding:4px 8px; border-radius:4px; font-size:11px; font-weight:600; color:${statusInfo.color}; background:${statusInfo.bg}; text-transform:uppercase;">
            ${statusInfo.label}
          </span>
        </td>
        <td style="padding:12px 14px; color:var(--text-3); font-size:11px;">${updatedStr}</td>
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

  NavigationManager.updateBreadcrumbs();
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
let purchasesFilter = 'all';
let suppliersFilter = 'all';
let pmTotalPages = 1;

function initPMDropdowns() {
  const catFilter = document.getElementById('pmFilterCategory');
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

  var errEl = document.getElementById('pmPricingError');
  if (errEl) errEl.style.display = 'none';
  var saveBtn = document.getElementById('pmSaveProductBtn');
  if (saveBtn) saveBtn.disabled = false;

  const pmModal = document.getElementById('pmProductModal');
  if (window._animateOpenModal) {
    window._animateOpenModal(pmModal);
  } else {
    pmModal.style.display = 'flex';
    pmModal.classList.add('open');
  }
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

  const pmModal = document.getElementById('pmProductModal');
  if (window._animateOpenModal) {
    window._animateOpenModal(pmModal);
  } else {
    pmModal.style.display = 'flex';
    pmModal.classList.add('open');
  }
  if (!isReadOnly) window._pmValidatePricing();
};

function setProductFormDisabled(disabled) {
  const formInputs = document.querySelectorAll('#pmProductForm input, #pmProductForm textarea, #pmProductForm select');
  formInputs.forEach(input => {
    if (input.id === 'pmProductId') return;
    input.disabled = disabled;
  });
  
  const saveBtn = document.getElementById('pmSaveProductBtn');
  if (saveBtn) {
    saveBtn.style.display = disabled ? 'none' : 'block';
    saveBtn.disabled = false;
  }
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
    wrapper.style.cssText = 'display:inline-flex; align-items:center; gap:6px; font-size:12px; font-weight:500; color:var(--text); cursor:pointer; padding:4px 0;';
    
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
  var modal = document.getElementById('pmProductModal');
  if (window._animateCloseModal) {
    window._animateCloseModal(modal);
  } else {
    modal.classList.remove('open');
    modal.style.display = 'none';
  }
  pmFormDirty = false;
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
    alertDiv.textContent = 'Purchase price cannot be negative';
    alertDiv.style.display = 'block';
    return;
  }
  if (!isNaN(sellingPrice) && !isNaN(purchasePrice) && sellingPrice < purchasePrice) {
    alertDiv.textContent = 'Selling Price must be greater than or equal to the Purchase Price';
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
    const row = cb.closest('tr');
    if (row) row.style.background = isChecked ? 'var(--selected-row, #f0f7ff)' : '';
  });
  const allCheckbox = document.getElementById('pmSelectAllCheckbox');
  if (allCheckbox) allCheckbox.indeterminate = false;
  updatePMBulkBar();
};

window._pmToggleRowSelect = function(productId, isChecked) {
  if (isChecked) {
    pmSelectedProductIds.add(productId);
  } else {
    pmSelectedProductIds.delete(productId);
  }

  const row = event && event.target ? event.target.closest('tr') : null;
  if (row) row.style.background = isChecked ? 'var(--selected-row, #f0f7ff)' : '';

  const allCheckbox = document.getElementById('pmSelectAllCheckbox');
  if (allCheckbox) {
    const totalOnPage = document.querySelectorAll('input.pm-row-checkbox').length;
    const selectedOnPage = document.querySelectorAll('input.pm-row-checkbox:checked').length;
    allCheckbox.checked = (totalOnPage > 0 && totalOnPage === selectedOnPage);
    allCheckbox.indeterminate = (selectedOnPage > 0 && selectedOnPage < totalOnPage);
  }
  updatePMBulkBar();
};

window._pmClearSelection = function() {
  pmSelectedProductIds.clear();
  const allCheckbox = document.getElementById('pmSelectAllCheckbox');
  if (allCheckbox) {
    allCheckbox.checked = false;
    allCheckbox.indeterminate = false;
  }

  const rowCheckboxes = document.querySelectorAll('input.pm-row-checkbox');
  rowCheckboxes.forEach(cb => {
    cb.checked = false;
    const row = cb.closest('tr');
    if (row) row.style.background = '';
  });

  updatePMBulkBar();
};

function updatePMBulkBar() {
  const bulkBar = document.getElementById('pmBulkActionsContainer');
  const countLabel = document.getElementById('pmBulkSelectedCount');
  if (!bulkBar || !countLabel) return;

  const count = pmSelectedProductIds.size;
  if (count > 0) {
    countLabel.textContent = `${count} Product${count !== 1 ? 's' : ''} Selected`;
    bulkBar.style.display = 'flex';
  } else {
    bulkBar.style.display = 'none';
  }
}

window._pmBulkArchive = function() {
  const count = pmSelectedProductIds.size;
  if (count === 0) return;
  if (!confirm(`Archive ${count} selected product${count !== 1 ? 's' : ''}?`)) return;

  const selectedIds = Array.from(pmSelectedProductIds);
  selectedIds.forEach(id => ProductService.updateProduct(id, { status: 'inactive' }));
  UIRenderer.showToast(`Archived ${count} product${count !== 1 ? 's' : ''}`, 'success');
  window._pmClearSelection();
  initPMDropdowns();
  renderInventoryTable();
};

window._pmBulkDelete = function() {
  const count = pmSelectedProductIds.size;
  if (count === 0) return;
  if (!confirm(`Move ${count} selected product${count !== 1 ? 's' : ''} to History & Trash?`)) return;

  const selectedIds = Array.from(pmSelectedProductIds);
  selectedIds.forEach(id => ProductService.deleteProduct(id));
  UIRenderer.showToast(`Deleted ${count} product${count !== 1 ? 's' : ''}`, 'success');
  window._pmClearSelection();
  initPMDropdowns();
  renderInventoryTable();
};

window._pmApplyFilters = function() {
  pmCurrentPage = 1;
  renderInventoryTable();
};

window._pmValidatePricing = function() {
  var purchaseEl = document.getElementById('pmFormCostPrice');
  var sellingEl = document.getElementById('pmFormSellingPrice');
  var errorEl = document.getElementById('pmPricingError');
  var saveBtn = document.getElementById('pmSaveProductBtn');
  if (!purchaseEl || !sellingEl || !errorEl) return;

  var purchase = parseFloat(purchaseEl.value) || 0;
  var selling = parseFloat(sellingEl.value) || 0;
  var invalid = selling < purchase;

  errorEl.style.display = invalid ? 'block' : 'none';
  sellingEl.style.borderColor = invalid ? '#DC2626' : '';
  sellingEl.style.boxShadow = invalid ? '0 0 0 1px #DC2626' : '';

  if (saveBtn) saveBtn.disabled = invalid;
};

var _pmActivePopover = null;
var _pmPopoverItems = [];

window._pmTogglePopover = function(type) {
  var popover = document.getElementById('pmDashboardPopover');
  if (!popover) return;

  if (_pmActivePopover === type) {
    popover.style.display = 'none';
    _pmActivePopover = null;
    return;
  }

  var products = ProductService.getAllProducts() || [];
  var cardId = 'pmCardCategories';
  var card = document.getElementById(cardId);
  if (!card) return;

  var counts = {};
  products.forEach(function(p) {
    var key = p._cat || p.categoryId || 'Uncategorized';
    counts[key] = (counts[key] || 0) + 1;
  });

  _pmPopoverItems = Object.keys(counts).sort(function(a, b) { return counts[b] - counts[a]; });

  var filterId = 'pmFilterCategory';
  var currentVal = (document.getElementById(filterId) || {}).value || '';

  var html = _pmPopoverItems.map(function(name, i) {
    var isActive = name === currentVal;
    return '<div data-pm-idx="' + i + '" ' +
      'style="padding:6px 12px; font-size:12px; cursor:pointer; display:flex; justify-content:space-between; align-items:center;' +
      (isActive ? 'background:var(--blue-lt); color:var(--blue); font-weight:600;' : 'color:var(--text);') +
      '" onmouseover="this.style.background=\'var(--bg-2)\'" onmouseout="this.style.background=\'' + (isActive ? 'var(--blue-lt)' : '') + '\'">' +
      '<span>' + name.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') + '</span>' +
      '<span style="color:var(--text-3); font-size:11px;">' + counts[name] + '</span>' +
    '</div>';
  }).join('');

  popover.innerHTML = html;
  popover.style.display = 'block';

  var rect = card.getBoundingClientRect();
  var container = card.closest('#inventoryView') || document.body;
  var cRect = container.getBoundingClientRect();
  popover.style.left = (rect.left - cRect.left) + 'px';
  popover.style.top = (rect.bottom - cRect.top + 4) + 'px';

  _pmActivePopover = type;
};

window._pmSelectPopoverItem = function(type, idx) {
  var name = _pmPopoverItems[parseInt(idx)];
  if (name === undefined) return;
  var filterId = 'pmFilterCategory';
  var sel = document.getElementById(filterId);
  if (sel) {
    sel.value = sel.value === name ? '' : name;
    window._pmApplyFilters();
  }
  var popover = document.getElementById('pmDashboardPopover');
  if (popover) popover.style.display = 'none';
  _pmActivePopover = null;
  _pmPopoverItems = [];
};

document.addEventListener('click', function(e) {
  var pmItem = e.target.closest ? e.target.closest('[data-pm-idx]') : null;
  if (pmItem) {
    var idx = pmItem.getAttribute('data-pm-idx');
    var type = _pmActivePopover;
    if (type && idx !== null) window._pmSelectPopoverItem(type, idx);
    return;
  }
  if (_pmActivePopover) {
    var popover = document.getElementById('pmDashboardPopover');
    var cardCat = document.getElementById('pmCardCategories');
    if (popover && !popover.contains(e.target) &&
        cardCat && !cardCat.contains(e.target)) {
      popover.style.display = 'none';
      _pmActivePopover = null;
    }
  }
});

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

window._pmSetDashboardFilter = function(filterMode) {
  pmDashboardFilter = filterMode;

  const tabs = ['all', 'active', 'inactive', 'lowStock', 'outOfStock'];
  tabs.forEach(t => {
    const el = document.getElementById('tabFilter' + t.charAt(0).toUpperCase() + t.slice(1));
    if (el) {
      if (t === filterMode) {
        el.classList.add('active');
        el.style.color = 'var(--blue)';
        el.style.background = 'var(--surface-alt, #f1f5f9)';
        el.style.borderBottom = '2px solid var(--blue)';
      } else {
        el.classList.remove('active');
        el.style.color = 'var(--text-3)';
        el.style.background = 'transparent';
        el.style.borderBottom = 'none';
      }
    }
  });

  pmCurrentPage = 1;
  renderInventoryTable();
};

window._pmToggleDashboardFilter = function(filterType) {
  if (pmDashboardFilter === filterType) {
    window._pmSetDashboardFilter('all');
  } else {
    window._pmSetDashboardFilter(filterType);
  }
};

window._pmJumpToPage = function(pageNum) {
  pmCurrentPage = parseInt(pageNum) || 1;
  renderInventoryTable();
};

// ═══════════════════════════════════════════════════════════
//  CATEGORY MANAGEMENT UI
// ═══════════════════════════════════════════════════════════

window._openCategoryManager = function() {
  if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
    UIRenderer.showToast('Unauthorized', 'error');
    return;
  }
  var modal = document.getElementById('categoryManagerModal');
  if (modal) {
    if (window._animateOpenModal) {
      window._animateOpenModal(modal);
    } else {
      modal.style.display = 'flex';
    }
    _renderCategoryList();
  }
};

window._closeCategoryManager = function() {
  var modal = document.getElementById('categoryManagerModal');
  if (modal) {
    if (window._animateCloseModal) {
      window._animateCloseModal(modal);
    } else {
      modal.style.display = 'none';
    }
  }
};

function _renderCategoryList() {
  var container = document.getElementById('catList');
  if (!container || typeof CategoryService === 'undefined') return;

  var categories = CategoryService.getAllCategories(true);
  var html = '';
  categories.forEach(function(cat) {
    var statusClass = cat.isDeleted ? 'color:var(--text-3); text-decoration:line-through;' :
                      !cat.isActive ? 'color:var(--warning);' : '';
    var statusBadge = cat.isDeleted ? '<span style="font-size:10px;color:var(--text-3);">Deleted</span>' :
                      !cat.isActive ? '<span style="font-size:10px;color:var(--warning);">Inactive</span>' : '';

    html += '<div style="display:flex; align-items:center; gap:8px; padding:8px 10px; border:1px solid var(--border); border-radius:var(--radius-sm); background:var(--surface);">';
    html += '  <div style="flex:1; min-width:0;">';
    html += '    <div style="font-size:13px; font-weight:500; color:var(--text); ' + statusClass + '">' + _escHtml(cat.name) + '</div>';
    html += '    <div style="font-size:11px; color:var(--text-3);">' + (cat.description || cat.id) + '</div>';
    html += '    ' + statusBadge;
    html += '  </div>';
    html += '  <div style="display:flex; gap:4px; flex-shrink:0;">';

    if (!cat.isDeleted) {
      html += '    <button class="btn-icon" title="Edit" onclick="window._catEdit(\'' + cat.id + '\')"><i class="ti ti-pencil" aria-hidden="true"></i></button>';
      html += '    <button class="btn-icon" title="' + (cat.isActive ? 'Deactivate' : 'Activate') + '" onclick="window._catToggleActive(\'' + cat.id + '\')"><i class="ti ti-' + (cat.isActive ? 'ban' : 'check') + '" aria-hidden="true"></i></button>';
      html += '    <button class="btn-icon" title="Delete" style="color:var(--danger)" onclick="window._catDelete(\'' + cat.id + '\')"><i class="ti ti-trash" aria-hidden="true"></i></button>';
    } else {
      html += '    <button class="btn-icon" title="Restore" style="color:var(--success)" onclick="window._catRestore(\'' + cat.id + '\')"><i class="ti ti-restore" aria-hidden="true"></i></button>';
    }

    html += '  </div>';
    html += '</div>';
  });

  if (categories.length === 0) {
    html = '<div style="text-align:center; padding:20px; color:var(--text-3); font-size:13px;">No categories found</div>';
  }

  container.innerHTML = html;
}

window._catAdd = function() {
  var input = document.getElementById('catAddName');
  var name = (input ? input.value : '').trim();
  if (!name) {
    UIRenderer.showToast('Category name is required', 'error');
    return;
  }

  var result = CategoryService.createCategory({ name: name });
  if (result) {
    if (input) input.value = '';
    UIRenderer.showToast('Category "' + name + '" created', 'success');
    _renderCategoryList();
    if (typeof renderSidebarCategories === 'function') renderSidebarCategories();
  } else {
    UIRenderer.showToast('Failed to create category (may already exist)', 'error');
  }
};

window._catEdit = function(categoryId) {
  var cat = CategoryService.getCategory(categoryId);
  if (!cat) return;

  var newName = prompt('Category Name:', cat.name);
  if (newName === null || !newName.trim()) return;

  var newDesc = prompt('Description:', cat.description || '');
  if (newDesc === null) newDesc = cat.description || '';

  var result = CategoryService.updateCategory(categoryId, {
    name: newName.trim(),
    description: newDesc.trim()
  });

  if (result) {
    UIRenderer.showToast('Category updated', 'success');
    _renderCategoryList();
    if (typeof renderSidebarCategories === 'function') renderSidebarCategories();
  } else {
    UIRenderer.showToast('Failed to update category', 'error');
  }
};

window._catToggleActive = function(categoryId) {
  var cat = CategoryService.getCategory(categoryId);
  if (!cat) return;

  if (cat.isActive) {
    CategoryService.deactivateCategory(categoryId);
    UIRenderer.showToast('Category deactivated', 'success');
  } else {
    CategoryService.activateCategory(categoryId);
    UIRenderer.showToast('Category activated', 'success');
  }
  _renderCategoryList();
};

window._catDelete = function(categoryId) {
  if (!confirm('Delete this category? Products using it will keep working.')) return;

  var result = CategoryService.deleteCategory(categoryId);
  if (result) {
    UIRenderer.showToast('Category deleted', 'success');
    _renderCategoryList();
    if (typeof renderSidebarCategories === 'function') renderSidebarCategories();
  } else {
    UIRenderer.showToast('Failed to delete category', 'error');
  }
};

window._catRestore = function(categoryId) {
  var result = CategoryService.restoreCategory(categoryId);
  if (result) {
    UIRenderer.showToast('Category restored', 'success');
    _renderCategoryList();
    if (typeof renderSidebarCategories === 'function') renderSidebarCategories();
  } else {
    UIRenderer.showToast('Failed to restore category', 'error');
  }
};

function _escHtml(str) {
  var div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ── COMMAND PALETTE REGISTRY & CONTROLLER ────────────────
const CommandRegistry = {
  commands: [
    { id: 'open_inventory', name: 'Open Inventory', category: 'Navigation', action: () => window._showInventoryView() },
    { id: 'open_import_center', name: 'Open Import Center', category: 'Navigation', action: () => window._showImportCenter() },
    { id: 'open_orders', name: 'Open Orders', category: 'Navigation', action: () => window._showOrdersList() },
    { id: 'open_history', name: 'Open History', category: 'Navigation', action: () => window._showHistoryView('completed') },
    { id: 'open_purchases', name: 'Open Purchases', category: 'Navigation', action: () => window._showPurchasesDashboard() },
    { id: 'open_suppliers', name: 'Open Suppliers', category: 'Navigation', action: () => window._showSupplierDashboard() },
    { id: 'open_customers', name: 'Open Customers', category: 'Navigation', action: () => {
      UIRenderer.showToast('Customers module coming soon', 'info');
    }},
    { id: 'open_reports', name: 'Open Reports', category: 'Navigation', action: () => {
      UIRenderer.showToast('Reports module coming soon', 'info');
    }},
    { id: 'open_settings', name: 'Open Settings', category: 'Navigation', action: () => {
      UIRenderer.showToast('Settings module coming soon', 'info');
    }},
    { id: 'new_product', name: 'New Product', category: 'Actions', action: () => window._pmOpenAddModal() },
    { id: 'new_order', name: 'New Order', category: 'Actions', action: () => window.openNewOrder() }
  ],
  
  getAll: function() {
    return this.commands;
  },
  
  register: function(cmd) {
    this.commands.push(cmd);
  }
};

window.openNewOrder = openNewOrder; // Expose globally for action call compatibility

window._commandPaletteSelectedIndex = 0;

function highlightCommandPaletteItem() {
  const items = document.querySelectorAll('.command-palette-item');
  items.forEach((item, idx) => {
    if (idx === window._commandPaletteSelectedIndex) {
      item.classList.add('selected');
      item.style.background = 'var(--blue-light, #eff6ff)';
      item.style.color = 'var(--blue, #2563eb)';
      item.scrollIntoView({ block: 'nearest' });
    } else {
      item.classList.remove('selected');
      item.style.background = '';
      item.style.color = 'var(--text)';
    }
  });
}

function renderCommandPalette(filterText = '') {
  const container = document.getElementById('commandPaletteList');
  if (!container) return;
  
  const query = filterText.toLowerCase().trim();
  const allCommands = CommandRegistry.getAll();
  
  let filtered = allCommands.filter(c => c.name.toLowerCase().includes(query));
  
  // Future ready dynamic search integration
  if (query.length > 0) {
    filtered.push({
      id: 'search_products_dyn',
      name: `Search products for "${filterText}"`,
      category: 'Search',
      action: () => {
        productSearchQuery = filterText;
        showProductSearch({ query: filterText });
      }
    });
    filtered.push({
      id: 'ask_ai_dyn',
      name: `Ask AI: "${filterText}"`,
      category: 'AI Assistant',
      action: () => {
        UIRenderer.showToast(`AI query "${filterText}" submitted`, 'info');
      }
    });
  }
  
  if (filtered.length === 0) {
    container.innerHTML = `<div style="padding:12px; text-align:center; color:var(--text-3); font-size:12px;">No commands found</div>`;
    return;
  }
  
  const grouped = {};
  filtered.forEach(c => {
    if (!grouped[c.category]) grouped[c.category] = [];
    grouped[c.category].push(c);
  });
  
  let html = '';
  let itemIndex = 0;
  
  for (const cat in grouped) {
    html += `<div style="padding:6px 12px 2px; font-size:10px; font-weight:600; text-transform:uppercase; color:var(--text-3); letter-spacing:0.05em;">${cat}</div>`;
    grouped[cat].forEach(c => {
      html += `
        <div class="command-palette-item" data-id="${c.id}" data-index="${itemIndex}" style="padding:10px 12px; font-size:13px; font-weight:500; color:var(--text); cursor:pointer; display:flex; align-items:center; justify-content:space-between; border-radius:6px; margin:2px 4px;" onclick="window._executeCommand('${c.id}', '${encodeURIComponent(filterText)}')">
          <span>${c.name}</span>
          <span style="font-size:10px; color:var(--text-3); background:var(--bg); padding:2px 6px; border-radius:4px; border:1px solid var(--border-light); text-transform:uppercase;">${cat}</span>
        </div>`;
      itemIndex++;
    });
  }
  
  container.innerHTML = html;
  window._commandPaletteSelectedIndex = 0;
  highlightCommandPaletteItem();
}

window._executeCommand = function(cmdId, filterTextRaw) {
  const filterText = decodeURIComponent(filterTextRaw);
  window._closeCommandPalette();
  
  if (cmdId === 'search_products_dyn') {
    productSearchQuery = filterText;
    showProductSearch({ query: filterText });
    return;
  }
  if (cmdId === 'ask_ai_dyn') {
    UIRenderer.showToast(`AI query "${filterText}" submitted`, 'info');
    return;
  }
  
  const cmd = CommandRegistry.getAll().find(c => c.id === cmdId);
  if (cmd && cmd.action) {
    cmd.action();
  }
};

window._openCommandPalette = function() {
  const modal = document.getElementById('commandPaletteModal');
  if (!modal) return;
  
  if (window._animateOpenModal) {
    window._animateOpenModal(modal);
  } else {
    modal.style.display = 'flex';
  }
  const input = document.getElementById('commandPaletteSearch');
  if (input) {
    input.value = '';
    input.focus();
  }
  renderCommandPalette('');
};

window._closeCommandPalette = function() {
  const modal = document.getElementById('commandPaletteModal');
  if (modal) {
    if (window._animateCloseModal) {
      window._animateCloseModal(modal);
    } else {
      modal.style.display = 'none';
    }
  }
};

// Global key down shortcut listeners
window.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    window._openCommandPalette();
  }
  if (e.key === 'Escape') {
    const modal = document.getElementById('commandPaletteModal');
    if (modal && modal.style.display === 'flex') {
      window._closeCommandPalette();
    }
  }
});

// Setup search input listeners once loaded
document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('commandPaletteSearch');
  if (searchInput) {
    searchInput.addEventListener('input', e => {
      renderCommandPalette(e.target.value);
    });
    
    searchInput.addEventListener('keydown', e => {
      const items = document.querySelectorAll('.command-palette-item');
      if (items.length === 0) return;
      
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        window._commandPaletteSelectedIndex = (window._commandPaletteSelectedIndex + 1) % items.length;
        highlightCommandPaletteItem();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        window._commandPaletteSelectedIndex = (window._commandPaletteSelectedIndex - 1 + items.length) % items.length;
        highlightCommandPaletteItem();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const selectedItem = items[window._commandPaletteSelectedIndex];
        if (selectedItem) {
          selectedItem.click();
        }
      }
    });
  }
});

