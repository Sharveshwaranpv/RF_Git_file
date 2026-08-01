// ============================================================
//  UIRENDERER.JS  —  DOM Rendering & UI Components (Phase 2.0)
//  Added: History views, Trash views, Reference Number display,
//         Date filters, Search in history, Sort controls
// ============================================================

const UIRenderer = (function () {
  let currentActiveViewId = null;

  // ── BACK BUTTON HELPER ────────────────────────────────────

  function renderBackButton() {
    return '';
  }

  // ── GLOBAL ACTION BAR ────────────────────────────────────

  function setActionBar(leftHtml, middleHtml) {
    var leftEl = document.getElementById('globalActionLeft');
    if (leftEl) leftEl.innerHTML = leftHtml || '';
    var middleEl = document.getElementById('globalActionMiddle');
    if (middleEl) middleEl.innerHTML = middleHtml || '';
  }

  // ── TOAST ─────────────────────────────────────────────────

  function showToast(msg, type = 'default') {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'toast show ' + type;
    clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  // ── VIEW SWITCHING ────────────────────────────────────────

  // Maps each view to which nav button (if any) should be highlighted.
  // trashView is not a standalone view anymore — it's inside historyView.
  const NAV_ACTIVE_MAP = {
    productSearchView: null,
    ordersListView:    'navOrders',
    orderDetailView:   'navOrders',
    searchView:        'navOrders',
    historyView:       'navHistory',
    importCenterView:  'navImportCenter',
    productDetailsView: 'sidebarInventory',
    purchasesDashboardView: 'sidebarPurchases',
    purchaseOrderDetailsView: 'sidebarPurchases',
    supplierDetailsView: 'sidebarPurchases',
    goodsReceiptDetailsView: 'sidebarPurchases',
  };

  function showView(viewName) {
    const views = ['productSearchView', 'ordersListView', 'orderDetailView', 'searchView', 'historyView', 'inventoryView', 'importCenterView', 'productDetailsView', 'purchasesDashboardView', 'purchaseOrderDetailsView', 'supplierDetailsView', 'goodsReceiptDetailsView'];
    
    const prevViewId = currentActiveViewId;
    currentActiveViewId = viewName;
    
    // Clear any animation classes and check visibility
    views.forEach(v => {
      const el = document.getElementById(v);
      if (el) {
        el.classList.remove('fade-out', 'fade-in');
        if (el._outCleanup) {
          el._outCleanup();
          el._outCleanup = null;
        }
        if (el._inCleanup) {
          el._inCleanup();
          el._inCleanup = null;
        }
        if (v !== viewName && v !== prevViewId) {
          el.style.display = 'none';
        }
      }
    });

    const prevEl = prevViewId ? document.getElementById(prevViewId) : null;
    const nextEl = document.getElementById(viewName);

    if (prevEl && prevEl !== nextEl && prevEl.style.display !== 'none') {
      prevEl.classList.add('fade-out');
      
      const onOutEnd = function() {
        prevEl.style.display = 'none';
        prevEl.classList.remove('fade-out');
        prevEl.removeEventListener('animationend', onOutEnd);
        prevEl._outCleanup = null;
      };
      prevEl.addEventListener('animationend', onOutEnd);
      prevEl._outCleanup = onOutEnd;
    }

    if (nextEl) {
      nextEl.style.display = 'block';
      nextEl.classList.add('fade-in');
      
      const onInEnd = function() {
        nextEl.classList.remove('fade-in');
        nextEl.removeEventListener('animationend', onInEnd);
        nextEl._inCleanup = null;
      };
      nextEl.addEventListener('animationend', onInEnd);
      nextEl._inCleanup = onInEnd;
    }

    // Update nav active state
    const navIds = ['navOrders', 'navHistory'];
    const activeId = NAV_ACTIVE_MAP[viewName] || null;
    navIds.forEach(id => {
      const btn = document.getElementById(id);
      if (btn) btn.classList.toggle('active', id === activeId);
    });

    // Populate global action bar (static pages only; dynamic pages set their own)
    if (viewName === 'productSearchView') {
      setActionBar('', '');
    } else if (viewName === 'ordersListView') {
      setActionBar(
        '<span class="page-title">Customer Orders</span>' +
        '<span class="page-subtitle" id="ordersCount">Loading...</span>',
        '<button class="btn-header primary" onclick="openNewOrder()"><i class="ti ti-plus" aria-hidden="true"></i> <span>New Order</span></button>'
      );
    } else if (viewName === 'inventoryView') {
      setActionBar(
        '<span class="page-title">Product Management</span>',
        '<button class="btn-primary" onclick="window._pmOpenAddModal()" style="padding:0 12px; font-size:12px; height:32px;"><i class="ti ti-plus" aria-hidden="true"></i> Add Product</button>' +
        '<button class="btn-secondary" disabled style="padding:0 12px; font-size:12px; height:32px; opacity:0.5; cursor:not-allowed;">Import</button>' +
        '<button class="btn-secondary" disabled style="padding:0 12px; font-size:12px; height:32px; opacity:0.5; cursor:not-allowed;">Export</button>' +
        '<button class="btn-secondary" onclick="window._pmRefresh()" style="padding:0 10px; font-size:12px; height:32px;" title="Refresh list"><i class="ti ti-refresh" aria-hidden="true"></i></button>'
      );
    } else if (viewName === 'importCenterView') {
      setActionBar('');
    }
  }

  // ── CATEGORY PILLS ────────────────────────────────────────

  function renderCategoryPills(containerId, categories, activeCat, onClickFn) {
    const el = document.getElementById(containerId);
    if (!el) return;

    el.innerHTML = categories.map(c => {
      const isCustomerOrders = c === SearchManager.CUSTOMER_ORDERS;
      const isActive = c === activeCat;

      if (isCustomerOrders) {
        const activeClass = isActive ? ' active' : '';
        return `<button class="cat-pill cat-pill-orders${activeClass}" onclick="${onClickFn}('${c}')">${c}</button>`;
      }

      return `<button class="cat-pill${isActive ? ' active' : ''}" onclick="${onClickFn}('${c}')">${c}</button>`;
    }).join('');
  }

  // ── PRODUCT SEARCH RESULTS ────────────────────────────────

  function renderSearchResults(containerId, results, formatShortFn, onProductClickFn, showLocation = false) {
    const el = document.getElementById(containerId);
    if (!el) return;

    if (!results.length) {
      el.innerHTML = `
        <div class="empty">
          <i class="ti ti-search-off" aria-hidden="true"></i>
          <p>No products found.</p>
          <small>Try a different name, brand, or local word</small>
        </div>`;
      return;
    }

    const grouped = {};
    results.forEach(p => {
      if (!grouped[p.cat]) grouped[p.cat] = [];
      grouped[p.cat].push(p);
    });

    const catKeys = Object.keys(grouped).sort();
    const showGroupLabels = catKeys.length > 1;

    let html = '';
    catKeys.forEach(cat => {
      if (showGroupLabels) html += `<div class="group-label">${cat}</div>`;
      grouped[cat].forEach(p => {
        // Build subtitle: brand + subCat + variantType
        const parts = [
          p.brand && p.brand !== 'Various' ? p.brand : null,
          p.subCat || null,
          p.variantType || null
        ].filter(Boolean);
        const subtitle = parts.length ? parts.join(' · ') : p.cat;

        const locText = formatShortFn(p);
        const locDisplay = locText && locText !== 'null' && locText !== 'undefined'
          ? locText
          : 'Location TBA';

        html += `
          <div class="prod-card" onclick="${onProductClickFn}('${p.id}')" role="button" tabindex="0"
            onkeydown="if(event.key==='Enter')${onProductClickFn}('${p.id}')">
            <div class="prod-info">
              <div class="prod-name">${p.name}</div>
              <div class="prod-cat">${subtitle}</div>
            </div>
            <span class="loc-badge${locDisplay === 'Location TBA' ? ' loc-tba' : ''}">${locDisplay}</span>
          </div>`;
      });
    });

    el.innerHTML = html;
  }

  // ── ORDERS LIST VIEW ──────────────────────────────────────

  function renderOrdersList(orders, statusConfigFn, expandedOrderId = null, formatShortFn = null) {
    const el = document.getElementById('ordersList');
    const countEl = document.getElementById('ordersCount');
    if (countEl) countEl.textContent = `${orders.length} active order${orders.length === 1 ? '' : 's'}`;

    if (!orders.length) {
      if (el) {
        el.innerHTML = `
          <div class="empty">
            <i class="ti ti-clipboard-list" aria-hidden="true"></i>
            <p>No active orders.</p>
            <small>Create your first order to get started.</small>
          </div>`;
      }
      return;
    }

    if (el) {
      el.innerHTML = orders.map(o => {
        const cfg = statusConfigFn(o.status);
        const isCompleted = o.status === 'completed';
        const dateStr = new Date(o.createdAt).toLocaleDateString('en-IN', {
          day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
        });
        const displayName = o.customerName || 'Walk-in';
        const grandTotal = o.items.reduce((sum, item) => sum + (parseFloat(item.totalPrice) || 0), 0);

        let tableRowsHtml = '';
        if (!o.items.length) {
          tableRowsHtml = `
            <tr>
              <td colspan="5" style="text-align:center; padding:24px; color:var(--text-3);">
                No products in this order.
                <button class="btn-primary" style="padding:6px 12px; font-size:11px; margin-top:8px; display:inline-flex;" onclick="window._openSearch(${o.id})">
                  <i class="ti ti-plus" aria-hidden="true"></i> Add Products
                </button>
              </td>
            </tr>`;
        } else {
          tableRowsHtml = o.items.map(item => {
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
                  onchange="window._listChangeUnit(${o.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}', this.value, this.dataset.variant)" onclick="event.stopPropagation();">${unitOpts}</select>`
              : `<span style="font-size:10px; color:var(--text-3); font-weight:600;">${sym}</span>`;
            const stepperHtml = !isCompleted
              ? `<div class="qty-stepper xs" style="display:inline-flex; align-items:center;">
                  <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._listStepQty(${o.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}', -1)">−</button>
                  <input type="number" class="qty-value" value="${item.qty}" min="1" readonly style="min-width:24px; width:auto; height:20px; font-size:11px; text-align:center; padding:0 2px; -moz-appearance:textfield;" onclick="event.stopPropagation();" />
                  <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._listStepQty(${o.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}', 1)">+</button>
                </div>`
              : `<span style="font-size:12px;">${item.qty}</span>`;
            const removeHtml = !isCompleted
              ? `<button style="background:none; border:none; cursor:pointer; color:var(--text-3); padding:2px; font-size:12px; line-height:1; border-radius:3px; transition:color .15s;"
                  onclick="event.stopPropagation(); window._listRemoveItem(${o.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}')" title="Remove item">
                  <i class="ti ti-x" aria-hidden="true"></i>
                </button>`
              : '';
            return `
            <tr style="border-bottom:1px solid var(--border-light);">
              <td class="pick-pname" style="padding:6px 4px; font-weight:500;">
                <div>${item.name}${item.grade ? ` <span style="font-weight:normal;color:var(--text-3);font-size:10px;">(${item.grade})</span>` : ''}</div>
              </td>
              <td style="padding:6px 4px;">
                <span class="loc-badge sm" style="text-align:center;">${formatShortFn ? formatShortFn(item) || '-' : '-'}</span>
              </td>
              <td style="padding:6px 4px; white-space:nowrap;">
                ${stepperHtml} ${unitHtml}
              </td>
              <td style="padding:6px 4px; text-align:right; font-family:var(--mono);">
                ₹${(parseFloat(item.totalPrice) || 0).toFixed(2)}
              </td>
              <td style="padding:6px 4px; text-align:center; width:24px;">
                ${removeHtml}
              </td>
            </tr>`;
          }).join('');
        }

        const addBtnHtml = !isCompleted
          ? `<button class="btn-primary" style="padding:6px 12px; font-size:11px; display:inline-flex;" onclick="event.stopPropagation(); window._openSearch(${o.id})">
              <i class="ti ti-plus" aria-hidden="true"></i> Add Products
            </button>`
          : '';

        return `
          <div class="order-card-compact">
            <!-- Card Header -->
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div style="display:flex; align-items:center; gap:6px;">
                <span style="font-weight:600; font-size:15px; color:var(--text);">${displayName}</span>
                <i class="ti ti-pencil" onclick="event.stopPropagation(); window._wsEditCustomerNamePrompt(${o.id})" style="font-size:12px; opacity:0.6; cursor:pointer;" title="Edit customer name" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();window._wsEditCustomerNamePrompt(${o.id});}"></i>
              </div>
              <div style="display:flex; align-items:center; gap:8px;">
                <div class="status-dropdown-wrap" onclick="event.stopPropagation();window._toggleStatusDropdown(${o.id}, event)" role="button" aria-haspopup="listbox" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();window._toggleStatusDropdown(${o.id}, event);}">
                  <span class="status-badge" style="background:${cfg.bg};color:${cfg.color};border:1px solid ${cfg.color}22">
                    ${cfg.label}
                  </span>
                  <div class="status-dropdown" id="statusDropdown_${o.id}">
                    <div class="status-dropdown-item${o.status === 'pending' ? ' active' : ''}" onclick="window._setOrderStatus(${o.id}, 'pending')" role="option" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._setOrderStatus(${o.id}, 'pending');}">
                      <span class="status-dot" style="background:#DC2626"></span> Pending
                    </div>
                    <div class="status-dropdown-item${o.status === 'picking' ? ' active' : ''}" onclick="window._setOrderStatus(${o.id}, 'picking')" role="option" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._setOrderStatus(${o.id}, 'picking');}">
                      <span class="status-dot" style="background:#D97706"></span> Picking
                    </div>
                    <div class="status-dropdown-item${o.status === 'completed' ? ' active' : ''}" onclick="window._setOrderStatus(${o.id}, 'completed')" role="option" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._setOrderStatus(${o.id}, 'completed');}">
                      <span class="status-dot" style="background:#16A34A"></span> Completed
                    </div>
                  </div>
                </div>
                <button class="order-card-delete-btn" onclick="event.stopPropagation(); window._deleteOrderFromList(${o.id})" title="Delete order">
                  <i class="ti ti-trash" aria-hidden="true"></i>
                </button>
              </div>
            </div>

            <!-- Card Meta Info -->
            <div style="font-size:11px; color:var(--text-3); display:flex; flex-wrap:wrap; gap:6px; margin-top:2px;">
              <span>Ref: <strong>${o.ref}</strong></span>
              <span>•</span>
              <span>${o.items.length} product(s)</span>
              <span>•</span>
              <span>Total: ₹${grandTotal.toFixed(2)}</span>
              <span>•</span>
              <span>${dateStr}</span>
            </div>

            <!-- Compact Table -->
            <div style="flex:1; overflow-x:auto; margin-top:8px;">
              <table class="pick-table" style="width:100%; font-size:12px; border-collapse:collapse;" id="orderTable_${o.id}">
                <thead>
                  <tr style="border-bottom:1px solid var(--border-md);">
                    <th style="padding:6px 4px; text-align:left;">PRODUCT</th>
                    <th style="padding:6px 4px; text-align:left;">LOCATION</th>
                    <th style="padding:6px 4px; text-align:center;">QTY</th>
                    <th style="padding:6px 4px; text-align:right;">TOTAL</th>
                    ${!isCompleted ? '<th style="padding:6px 4px; width:24px;"></th>' : ''}
                  </tr>
                </thead>
                <tbody>
                  ${tableRowsHtml}
                </tbody>
              </table>
            </div>

            <!-- Card Footer -->
            <div style="border-top:1px dashed var(--border-md); padding-top:10px; margin-top:auto; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
              <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                ${addBtnHtml}
                <button class="btn-primary" onclick="event.stopPropagation(); window._generatePickingList(${o.id})" style="padding:4px 8px; font-size:11px; height:28px;">
                  <i class="ti ti-list-check" aria-hidden="true"></i> Picking List
                </button>
                <button class="btn-secondary" onclick="event.stopPropagation(); window._exportOrderPDF(${o.id})" style="padding:4px 8px; font-size:11px; height:28px;">
                  <i class="ti ti-file-text" aria-hidden="true"></i> PDF
                </button>
              </div>
              <div style="display:flex; align-items:center; gap:10px;">
                <div style="font-size:12px; font-weight:600; color:var(--text-2); white-space:nowrap;">
                  Final Bill Amount: <span style="color:var(--blue); font-family:var(--mono); font-size:13px; margin-left:4px;">₹${grandTotal.toFixed(2)}</span>
                </div>
                ${!isCompleted ? `
                  <button class="btn-ghost" style="padding:4px 10px; font-size:11px; height:26px; display:inline-flex; align-items:center; gap:4px; ${OrderManager.canUndo(o.id) ? '' : 'opacity:0.35; pointer-events:none; cursor:not-allowed;'}"
                    onclick="event.stopPropagation(); window._undoOrder(${o.id})" title="Undo last change">
                    <i class="ti ti-arrow-back-up" aria-hidden="true"></i> Undo
                  </button>
                ` : ''}
              </div>
            </div>
          </div>`;
      }).join('');

      el.querySelectorAll('.pick-table').forEach(table => {
        if (window.makeTableResizable) {
          window.makeTableResizable(table);
        }
      });
    }
  }

  // ── ORDER DETAIL VIEW ─────────────────────────────────────

  function renderOrderDetail(order, statusConfigFn, formatShortFn) {
    const container = document.getElementById('orderDetailView');
    if (!container || !order) return;

    const cfg = statusConfigFn(order.status);
    const dateStr = new Date(order.createdAt).toLocaleString('en-IN', {
      dateStyle: 'medium', timeStyle: 'short'
    });
    const displayName = order.customerName || 'Walk-in';

    let infoHtml = `<div class="order-info-block">`;
    infoHtml += `
      <div class="order-info-row">
        <span class="order-info-label">Reference</span>
        <span class="order-info-value" style="font-family:var(--mono);font-weight:600">${order.ref}</span>
      </div>`;
    if (order.customerName) {
      infoHtml += `
        <div class="order-info-row">
          <span class="order-info-label">Customer</span>
          <span class="order-info-value">${order.customerName}</span>
        </div>`;
    }
    if (order.phone) {
      infoHtml += `
        <div class="order-info-row">
          <span class="order-info-label">Phone</span>
          <span class="order-info-value">${order.phone}</span>
        </div>`;
    }
    if (order.notes) {
      infoHtml += `
        <div class="order-info-row">
          <span class="order-info-label">Notes</span>
          <span class="order-info-value" style="font-style:italic">${order.notes}</span>
        </div>`;
    }
    infoHtml += `
      <div class="order-info-row">
        <span class="order-info-label">Created</span>
        <span class="order-info-value">${dateStr}</span>
      </div>
      <div class="order-info-row">
        <span class="order-info-label">Status</span>
        <div class="status-dropdown-wrap" onclick="window._toggleStatusDropdown(${order.id}, event)" role="button" aria-haspopup="listbox" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();window._toggleStatusDropdown(${order.id}, event);}">
          <span class="status-badge" style="background:${cfg.bg};color:${cfg.color};border:1px solid ${cfg.color}22">
            ${cfg.label}
          </span>
          <div class="status-dropdown" id="statusDropdown_${order.id}">
            <div class="status-dropdown-item${order.status === 'pending' ? ' active' : ''}" onclick="window._setOrderStatus(${order.id}, 'pending')" role="option" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._setOrderStatus(${order.id}, 'pending');}">
              <span class="status-dot" style="background:#DC2626"></span> Pending
            </div>
            <div class="status-dropdown-item${order.status === 'picking' ? ' active' : ''}" onclick="window._setOrderStatus(${order.id}, 'picking')" role="option" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._setOrderStatus(${order.id}, 'picking');}">
              <span class="status-dot" style="background:#D97706"></span> Picking
            </div>
            <div class="status-dropdown-item${order.status === 'completed' ? ' active' : ''}" onclick="window._setOrderStatus(${order.id}, 'completed')" role="option" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._setOrderStatus(${order.id}, 'completed');}">
              <span class="status-dot" style="background:#16A34A"></span> Completed
            </div>
          </div>
        </div>
      </div>
    </div>`;

    let itemsHtml;
    if (!order.items.length) {
      itemsHtml = `
        <div style="display:flex;align-items:center;justify-content:center;padding:3rem 1rem" onclick="window._openSearch(${order.id})">
          <button class="btn-primary" style="padding:14px 28px;font-size:15px">
            <i class="ti ti-plus" aria-hidden="true"></i> Add Products
          </button>
        </div>`;
    } else {
      const isCompleted = order.status === 'completed';
      itemsHtml = `
        <div class="table-scroll">
        <table class="pick-table">
          <thead>
            <tr>
              <th>Product</th>
              <th>Location</th>
              <th style="text-align:center">Req Qty</th>
              <th style="text-align:right">Total</th>
              <th style="text-align:right">Action</th>
            </tr>
          </thead>
          <tbody>
            ${order.items.map(item => {
              const unitPrice = parseFloat(item.unitPrice) || 0;
              const totalPrice = parseFloat(item.totalPrice) || 0;
              const sym = Schema.UNITS[item.unit]?.symbol || item.unit;

              const product = typeof ProductService !== 'undefined' ? ProductService.getProduct(item.productId) : null;
              const allowedUnits = product ? (product.allowedUnits || []) : [];
              const uConf = allowedUnits.find(u => u.unitId === item.unit);
              const minVal = uConf ? uConf.minQty : 1;
              const stepVal = uConf ? uConf.step : 1;
              const unitOpts = allowedUnits.map(u => {
                const uSym = Schema.UNITS[u.unitId]?.symbol || u.unitId;
                return `<option value="${u.unitId}" ${u.unitId === item.unit ? 'selected' : ''}>${uSym}</option>`;
              }).join('');

              const unitHtml = unitOpts && allowedUnits.length > 1 && !isCompleted
                ? `<select style="font-size:10px; padding:1px 2px; border:1px solid var(--border); border-radius:3px; background:var(--surface); color:var(--text); font-family:var(--sans); cursor:pointer; height:20px; outline:none;"
                    data-variant="${btoa(JSON.stringify(item.variant || ''))}"
                    onchange="window._detailChangeUnit(${order.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}', this.value, this.dataset.variant)" onclick="event.stopPropagation();">${unitOpts}</select>`
                : `<span class="unit-label" style="font-size:11px; font-weight:600; color:var(--text-3); text-transform:lowercase;">${sym}</span>`;

              const qtyHtml = !isCompleted
                ? `<input type="number" class="qty-value" value="${item.qty}" min="${minVal}" step="${stepVal}" style="min-width:32px; width:auto; font-size:11px; height:24px; text-align:center; padding:0 4px; border:1px solid var(--border-md); border-radius:3px; background:var(--surface); color:var(--text); font-family:var(--sans); outline:none; -moz-appearance:textfield;"
                    onchange="window._detailQtyCommit(${order.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}', this.value)"
                    onkeydown="if(event.key==='ArrowUp'){event.preventDefault();window._stepItemQty(${order.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}', 1);}
                      else if(event.key==='ArrowDown'){event.preventDefault();window._stepItemQty(${order.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}', -1);}"
                    onclick="event.stopPropagation();" />`
                : `<span style="font-size:12px; font-weight:500;">${item.qty}</span>`;

              return `
              <tr>
                <td class="pick-pname">
                  <div>${item.name}${item.grade ? ` <span style="font-weight:normal;color:var(--text-3);font-size:10px;">(${item.grade})</span>` : ''}</div>
                  ${item.variantLabel ? `<div class="order-item-variant">${item.variantLabel}</div>` : ''}
                  <div style="font-size:10px; font-weight:normal; color:var(--text-3); margin-top:2px;">
                    ₹${unitPrice.toFixed(2)}/${sym}
                  </div>
                </td>
                <td><span class="loc-badge sm" style="text-align:center;">${formatShortFn(item) || '-'}</span></td>
                <td class="pick-qty-cell" style="display:flex; align-items:center; gap:6px;">
                  ${!isCompleted ? `<div class="qty-stepper sm">
                    <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._stepItemQty(${order.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}', -1)">-</button>
                    ${qtyHtml}
                    <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._stepItemQty(${order.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}', 1)">+</button>
                  </div>` : qtyHtml}
                  ${unitHtml}
                </td>
                <td style="text-align:right;">
                  <div style="display:inline-flex; align-items:center; gap:2px; justify-content:flex-end;">
                    <span style="font-size:10px; color:var(--text-3);">₹</span>
                    ${!isCompleted
                      ? `<input type="number" step="0.01" min="0" value="${totalPrice.toFixed(2)}"
                          style="width:60px; text-align:right; padding:2px 4px; border-radius:4px; border:1px solid var(--border-md); background:var(--surface); color:var(--text); font-family:var(--mono); font-size:11px; outline:none;"
                          onchange="window._onTotalPriceEdit(${order.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}', this.value)"
                          onclick="event.stopPropagation();" />`
                      : `<span style="font-family:var(--mono); font-size:11px;">${totalPrice.toFixed(2)}</span>`}
                  </div>
                </td>
                <td class="pick-action-cell">
                  ${!isCompleted ? `<button class="del-btn" onclick="event.stopPropagation();window._removeItem(${order.id}, '${item.productId}', '${item.unit}', '${item.grade || ''}')" title="Remove item">
                    <i class="ti ti-trash" aria-hidden="true"></i>
                  </button>` : ''}
                </td>
              </tr>`;
            }).join('')}
            <tr style="border-top:2px solid var(--border-md); font-weight:600;">
              <td colspan="3" style="text-align:right; padding:10px 8px; color:var(--text-2);">Final Bill Amount:</td>
              <td style="text-align:right; padding:10px 8px; font-family:var(--mono); color:var(--blue); font-size:13px;">₹${(order.items.reduce((sum, item) => sum + (parseFloat(item.totalPrice) || 0), 0)).toFixed(2)}</td>
              <td></td>
            </tr>
          </tbody>
        </table>
        </div>`;
    }

    container.innerHTML = `
      <div class="pick-panel pick-compact">
        ${infoHtml}
        <div style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px">
          <div style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:var(--text-3);margin-bottom:8px">Products</div>
          ${itemsHtml}
        </div>
        <div class="pick-actions" style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px">
          <button class="btn-secondary" onclick="window._openSearch(${order.id})">
            <i class="ti ti-plus" aria-hidden="true"></i> Add Products
          </button>
          <div class="order-actions-right">
            <button class="btn-primary" onclick="window._generatePickingList(${order.id})">
              <i class="ti ti-list-check" aria-hidden="true"></i> Generate Picking List
            </button>
            <button class="btn-secondary" onclick="window._exportOrderPDF(${order.id})">
              <i class="ti ti-file-text" aria-hidden="true"></i> Export PDF
            </button>
          </div>
        </div>
      </div>`;

    // Populate global action bar
    setActionBar(
      '<i class="ti ti-file-invoice" aria-hidden="true" style="font-size:18px;color:var(--blue)"></i>' +
      '<span class="page-title">' + displayName + '</span>' +
      '<i class="ti ti-pencil" onclick="window._wsEditCustomerNamePrompt(' + order.id + ')" style="font-size:12px; cursor:pointer; opacity:0.6; margin-left:4px;" title="Edit customer name" role="button" tabindex="0" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();window._wsEditCustomerNamePrompt(' + order.id + ');}"></i>' +
      '<span class="page-subtitle" style="font-family:var(--mono)">Ref: ' + order.ref + '</span>',
      '<button class="btn-header primary" onclick="window._openNewOrderFromDetail()" style="padding:5px 12px;font-size:12px"><i class="ti ti-plus" aria-hidden="true"></i> New Order</button>' +
      '<button class="btn-ghost" onclick="window._deleteOrder(' + order.id + ')"><i class="ti ti-trash" aria-hidden="true"></i> Delete</button>'
    );

    const tableEl = container.querySelector('.pick-table');
    if (tableEl && window.makeTableResizable) {
      window.makeTableResizable(tableEl);
    }
    updateBackButtonVisibility();
  }

  // ── SEARCH VIEW (Add Products within an order) ────────────

  function renderSearchView(order) {
    const container = document.getElementById('searchView');
    if (!container) return;

    const displayName = order.customerName || 'Walk-in';

    container.innerHTML = `
      <div class="pick-panel pick-compact">
        <div class="search-wrap" style="margin-bottom:12px">
          <i class="ti ti-search search-icon" aria-hidden="true"></i>
          <input
            class="search-input"
            id="searchInput"
            type="text"
            placeholder="Search products, brands, or local names…"
            autocomplete="off"
            spellcheck="false"
            aria-label="Search products, brands, or local names"
          />
        </div>
        <div class="cats" id="catPills"></div>
        <div class="results" id="searchResults" style="margin-top:12px"></div>
      </div>`;

    // Populate global action bar
    setActionBar(
      '<i class="ti ti-search" aria-hidden="true" style="font-size:18px;color:var(--blue)"></i>' +
      '<span class="page-title">Add Products \u2014 ' + displayName + '</span>' +
      '<i class="ti ti-pencil" onclick="window._wsEditCustomerNamePrompt(' + order.id + ')" style="font-size:12px; cursor:pointer; opacity:0.6; margin-left:4px;" title="Edit customer name" role="button" tabindex="0" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();window._wsEditCustomerNamePrompt(' + order.id + ');}"></i>' +
      '<span class="page-subtitle" style="font-family:var(--mono)">Ref: ' + order.ref + '</span>',
      '<button class="btn-ghost" onclick="window._closeSearch()"><i class="ti ti-x" aria-hidden="true"></i> Close Search</button>'
    );
    updateBackButtonVisibility();
  }

  // ── HISTORY VIEW ──────────────────────────────────────────
  // activeTab: 'completed' | 'trash'

  function renderHistoryView(orders, statusConfigFn, filters, activeTab) {
    const container = document.getElementById('historyView');
    if (!container) return;

    const tab = activeTab || 'completed';

    const dateOptions = [
      { value: 'all', label: 'All Time' },
      { value: 'today', label: 'Today' },
      { value: 'yesterday', label: 'Yesterday' },
      { value: 'thisWeek', label: 'This Week' },
      { value: 'thisMonth', label: 'This Month' },
      { value: 'custom', label: 'Custom Range' }
    ];

    const sortOptions = [
      { value: 'newest', label: 'Newest First' },
      { value: 'oldest', label: 'Oldest First' }
    ];

    const dateSelectHtml = dateOptions.map(o =>
      `<option value="${o.value}"${filters.dateRange === o.value ? ' selected' : ''}>${o.label}</option>`
    ).join('');

    const sortSelectHtml = sortOptions.map(o =>
      `<option value="${o.value}"${filters.sort === o.value ? ' selected' : ''}>${o.label}</option>`
    ).join('');

    const customDateHtml = filters.dateRange === 'custom' ? `
      <div style="display:flex;gap:8px;margin-top:8px">
        <input type="date" class="form-input" id="historyDateFrom" value="${filters.dateFrom || ''}" style="flex:1" aria-label="Date From" />
        <input type="date" class="form-input" id="historyDateTo" value="${filters.dateTo || ''}" style="flex:1" aria-label="Date To" />
      </div>
    ` : '';

    // ── Completed orders tab content ──
    let completedHtml;
    if (!orders.length) {
      completedHtml = `
        <div class="empty">
          <i class="ti ti-history-off" aria-hidden="true"></i>
          <p>No completed orders found.</p>
          <small>Completed orders will appear here automatically.</small>
        </div>`;
    } else {
      const listHtml = orders.map(o => {
        const cfg = statusConfigFn(o.status);
        const dateStr = new Date(o.completedAt || o.createdAt).toLocaleDateString('en-IN', {
          day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
        });
        const displayName = o.customerName || 'Walk-in';
        return `
          <div class="order-card" style="align-items:center" onclick="if(event.target.closest('.history-item-check'))return;window._openOrder(${o.id})" role="button" tabindex="0"
            onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window._openOrder(${o.id});}">
            <input type="checkbox" class="history-item-check" data-id="${o.id}"
              onclick="event.stopPropagation();window._onHistorySelectionChange()" />
            <div class="order-card-main">
              <div class="order-card-name">${displayName}</div>
              <div class="order-card-sub">Ref: ${o.ref} · ${o.items.length} product(s) · ${dateStr}</div>
            </div>
            <span class="status-badge" style="background:${cfg.bg};color:${cfg.color};border:1px solid ${cfg.color}22">
              ${cfg.label}
            </span>
          </div>`;
      }).join('');

      completedHtml = `
        <div class="trash-toolbar">
          <label class="trash-select-all">
            <input type="checkbox" id="historySelectAll" onclick="window._onHistorySelectAll(this)" />
            Select All
          </label>
          <button class="btn-ghost" id="historyDeleteSelectedBtn" disabled
            style="padding:5px 14px;font-size:12px;margin-left:auto;color:var(--danger);border-color:#FCA5A5"
            onclick="window._deleteHistorySelected()">
            <i class="ti ti-trash" aria-hidden="true"></i> Move to Trash
          </button>
        </div>
        <div id="historyList">${listHtml}</div>`;
    }

    container.innerHTML = `
      <div class="pick-panel pick-compact">

        <!-- Sub-tabs: Completed / Trash -->
        <div class="history-tabs">
          <button class="history-tab${tab === 'completed' ? ' active' : ''}" onclick="window._switchHistoryTab('completed')">
            <i class="ti ti-checks" aria-hidden="true"></i> Completed
          </button>
          <button class="history-tab${tab === 'trash' ? ' active' : ''}" onclick="window._switchHistoryTab('trash')">
            <i class="ti ti-trash" aria-hidden="true"></i> Trash
          </button>
        </div>

        <!-- Completed tab panel -->
        <div id="historyCompletedPanel" style="${tab === 'completed' ? '' : 'display:none'}">
          <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">
            <div class="search-wrap" style="flex:1;min-width:200px">
              <i class="ti ti-search search-icon" aria-hidden="true"></i>
              <input class="search-input" id="historySearchInput" type="text" placeholder="Search by name, ref, phone, product..." value="${filters.query || ''}" autocomplete="off" aria-label="Search history by name, ref, phone, or product" />
            </div>
            <select class="form-input" id="historyDateFilter" style="width:140px" aria-label="Filter by date range">
              ${dateSelectHtml}
            </select>
            <select class="form-input" id="historySortFilter" style="width:140px" aria-label="Sort history by">
              ${sortSelectHtml}
            </select>
          </div>
          ${customDateHtml}
          <div id="historyList">${completedHtml}</div>
        </div>

        <!-- Trash tab panel -->
        <div id="historyTrashPanel" style="${tab === 'trash' ? '' : 'display:none'}">
          <div id="trashPanelContent"></div>
        </div>
      </div>`;

    // Attach completed filter listeners
    setTimeout(() => {
      const searchInput = document.getElementById('historySearchInput');
      const dateFilter = document.getElementById('historyDateFilter');
      const sortFilter = document.getElementById('historySortFilter');
      const dateFrom = document.getElementById('historyDateFrom');
      const dateTo = document.getElementById('historyDateTo');

      if (searchInput) {
        searchInput.addEventListener('input', window._onHistoryFilterChange);
        searchInput.addEventListener('keydown', e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            window._onHistoryFilterChange();
            e.target.blur();
          }
        });
      }
      if (dateFilter) dateFilter.addEventListener('change', window._onHistoryFilterChange);
      if (sortFilter) sortFilter.addEventListener('change', window._onHistoryFilterChange);
      if (dateFrom) dateFrom.addEventListener('change', window._onHistoryFilterChange);
      if (dateTo) dateTo.addEventListener('change', window._onHistoryFilterChange);

      // If trash tab is active, render it immediately
      if (tab === 'trash') window._renderTrashPanel();

      // Populate global action bar
      setActionBar(
        '<i class="ti ti-history" aria-hidden="true" style="font-size:18px;color:var(--blue)"></i>' +
        '<span class="page-title">History</span>',
        ''
      );
      updateBackButtonVisibility();
    }, 0);
  }

  // ── TRASH PANEL (inside History) ──────────────────────────

  function renderTrashPanel(orders) {
    const container = document.getElementById('trashPanelContent');
    if (!container) return;

    if (!orders.length) {
      container.innerHTML = `
        <div class="empty">
          <i class="ti ti-trash-off" aria-hidden="true"></i>
          <p>Trash is empty.</p>
          <small>Deleted orders appear here for 3 days before auto-removal.</small>
        </div>`;
      return;
    }

    const listHtml = orders.map(o => {
      const deletedStr = new Date(o.deletedAt).toLocaleDateString('en-IN', {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
      });
      const displayName = o.customerName || 'Walk-in';
      const daysLeft = Math.max(0, 3 - Math.floor((Date.now() - new Date(o.deletedAt).getTime()) / (24 * 60 * 60 * 1000)));

      return `
        <div class="order-card" style="opacity:0.85;align-items:center">
          <input type="checkbox" class="trash-item-check" data-id="${o.id}"
            onclick="event.stopPropagation();window._onTrashSelectionChange()" />
          <div class="order-card-main">
            <div class="order-card-name">${displayName}</div>
            <div class="order-card-sub">Ref: ${o.ref} · ${o.items.length} product(s) · Deleted: ${deletedStr} · Expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}</div>
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0">
            <button class="btn-secondary" style="padding:5px 12px;font-size:12px" onclick="event.stopPropagation();window._restoreOrder(${o.id})">
              <i class="ti ti-arrow-back-up" aria-hidden="true"></i> Restore
            </button>
            <button class="btn-ghost" style="padding:5px 12px;font-size:12px" onclick="event.stopPropagation();window._permanentlyDeleteSingle(${o.id})">
              <i class="ti ti-trash-x" aria-hidden="true"></i> Delete
            </button>
          </div>
        </div>`;
    }).join('');

    container.innerHTML = `
      <div class="trash-toolbar">
        <label class="trash-select-all">
          <input type="checkbox" id="trashSelectAll" onclick="window._onTrashSelectAll(this)" />
          Select All
        </label>
        <button class="btn-ghost" id="trashDeleteSelectedBtn" disabled
          style="padding:5px 14px;font-size:12px;margin-left:auto;color:var(--danger);border-color:#FCA5A5"
          onclick="window._deleteSelected()">
          <i class="ti ti-trash-x" aria-hidden="true"></i> Delete Selected
        </button>
      </div>
      <div id="trashList">${listHtml}</div>`;
  }

  // ── QTY STEPPER ───────────────────────────────────────────

  function renderQtyStepper({ value, size = '', onDec, onInc, inputId = '' }) {
    const sizeClass = size ? ` ${size}` : '';
    const idAttr = inputId ? ` id="${inputId}"` : '';
    // onDec/onInc are JS strings like "window._stepItemQty(id, pid, -1)"
    // Extract the base call so we can also use it for direct input changes.
    return `
      <div class="qty-stepper${sizeClass}">
        <button type="button" class="qty-btn" onclick="event.stopPropagation();${onDec}" aria-label="Decrease quantity">−</button>
        <input${idAttr}
          type="number"
          class="qty-value qty-input"
          value="${value}"
          min="1"
          inputmode="numeric"
          aria-label="Quantity"
          onclick="event.stopPropagation();this.select()"
          onkeydown="event.stopPropagation();
            if(event.key==='ArrowUp'){event.preventDefault();var v=Math.max(1,(parseInt(this.value)||1)+1);this.value=v;window._onQtyInputCommit(this);}
            else if(event.key==='ArrowDown'){event.preventDefault();var v=Math.max(1,(parseInt(this.value)||1)-1);this.value=v;window._onQtyInputCommit(this);}
            else if(event.key==='Enter'){event.preventDefault();window._onQtyInputCommit(this);}"
          onblur="window._onQtyInputBlur(this)"
        />
        <button type="button" class="qty-btn" onclick="event.stopPropagation();${onInc}" aria-label="Increase quantity">+</button>
      </div>`;
  }

  // ── PRODUCT MODAL ─────────────────────────────────────────

  function openProductModal(product, formatFullFn) {
    const loc = formatFullFn(product);

    document.getElementById('mProdName').textContent = product.name;

    // Build category line: Brand · SubCat
    const catParts = [
      product.brand && product.brand !== 'Various' ? product.brand : null,
      product.subCat || product.cat
    ].filter(Boolean);
    document.getElementById('mCat').textContent = catParts.join(' · ');

    document.getElementById('mRack').textContent = loc.rack || 'Not assigned';
    document.getElementById('mDetail').textContent = loc.detail || '-';

    // Update extended detail row if it exists in the modal
    const mVariant = document.getElementById('mVariant');
    if (mVariant) {
      const variantParts = [
        product.variantType || null,
        product.gst ? ('GST: ' + product.gst + '%') : null,
        product.supplier ? ('Supplier: ' + product.supplier) : null
      ].filter(Boolean);
      mVariant.textContent = variantParts.join(' · ') || '-';
      mVariant.closest('.modal-variant-row') && (mVariant.closest('.modal-variant-row').style.display = variantParts.length ? '' : 'none');
    }

    // Populate variant dimension selectors
    const variantDimsContainer = document.getElementById('mVariantDims');
    if (variantDimsContainer) {
      const dims = product.variantDimensions || [];
      const currentVariant = product.currentVariant || {};

      if (dims.length > 0) {
        variantDimsContainer.innerHTML = dims.map(dim => {
          const optionsHtml = dim.options.map(opt =>
            `<option value="${opt}"${currentVariant[dim.key] === opt ? ' selected' : ''}>${opt}</option>`
          ).join('');
          return `
            <div class="variant-dim-row">
              <span class="variant-dim-label">${dim.label}:</span>
              <select class="variant-dim-select" data-dim-key="${dim.key}" onchange="window._onVariantDimChange('${product.id}', '${dim.key}', this.value)">
                <option value="">-</option>
                ${optionsHtml}
              </select>
            </div>`;
        }).join('');
        variantDimsContainer.style.display = 'flex';
      } else {
        variantDimsContainer.innerHTML = '';
        variantDimsContainer.style.display = 'none';
      }
    }

    // Populate units select dropdown
    const unitSelect = document.getElementById('mUnitSelect');
    if (unitSelect) {
      unitSelect.innerHTML = (product.allowedUnits || []).map(u => 
        `<option value="${u.unitId}">${u.label} — ₹${u.price.toFixed(2)}/${u.label}</option>`
      ).join('');
      
      const defUnit = (product.allowedUnits || []).find(u => u.isDefault) || (product.allowedUnits || [])[0];
      if (defUnit) {
        unitSelect.value = defUnit.unitId;
        const input = document.getElementById('mQtyValue');
        if (input) {
          input.value = defUnit.minQty || 1;
          input.min = defUnit.minQty || 1;
          input.step = defUnit.step || 1;
        }
      }
      
      // Always show unit dropdown
      unitSelect.style.display = 'inline-block';
    }

    const gradeRow = document.getElementById('mGradeRow');
    if (gradeRow) {
      const isPlumbing = product.cat === 'Plumbing';
      gradeRow.style.display = isPlumbing ? 'flex' : 'none';
      const gradeSelect = document.getElementById('mGradeSelect');
      if (gradeSelect) gradeSelect.value = '4kg';
    }

    // Initialize pricing display
    if (window._onModalQtyChange) {
      window._onModalQtyChange();
    }

    if (window._resetOrderChosenForSession) {
      window._resetOrderChosenForSession();
    }

    const modal = document.getElementById('modalWrap');
    if (window._animateOpenModal) {
      window._animateOpenModal(modal);
    } else {
      modal.style.display = 'flex';
      modal.classList.add('open');
    }
  }

  function closeModal() {
    const modal = document.getElementById('modalWrap');
    if (window._animateCloseModal) {
      window._animateCloseModal(modal);
    } else {
      modal.classList.remove('open');
      modal.style.display = 'none';
    }
  }

  function setModalQty(val) {
    const safe = Math.max(1, parseInt(val, 10) || 1);
    const el = document.getElementById('mQtyValue');
    if (el) el.value = safe;
    return safe;
  }

  function getModalQty() {
    const el = document.getElementById('mQtyValue');
    const val = parseFloat(el ? el.value : '1') || 1;
    const min = parseFloat(el ? el.min : '1') || 1;
    return Math.max(min, val);
  }

  // ── NEW ORDER MODAL ─────────────────────────────────────

  function openNewOrderModal() {
    const modal = document.getElementById('newOrderModal');
    if (!modal) return;
    const form = document.getElementById('newOrderForm');
    if (form) form.reset();
    if (window._animateOpenModal) {
      window._animateOpenModal(modal);
    } else {
      modal.style.display = 'flex';
      modal.classList.add('open');
    }
    const firstInput = modal.querySelector('input');
    if (firstInput) firstInput.focus();
  }

  function closeNewOrderModal() {
    const modal = document.getElementById('newOrderModal');
    if (!modal) return;
    if (window._animateCloseModal) {
      window._animateCloseModal(modal);
    } else {
      modal.classList.remove('open');
      modal.style.display = 'none';
    }
  }

  // ── PICKING LIST PANEL ────────────────────────────────────

  function renderPickingList(pickingList, formatShortFn) {
    const section = document.getElementById('pickSection');
    const body = document.getElementById('pickBody');
    if (!section || !body) return;

    section.style.display = 'block';
    section.querySelector('.pick-panel')?.classList.add('pick-compact');

    if (!pickingList || !pickingList.items.length) {
      body.innerHTML = `
        <tr><td colspan="4" class="pick-empty">
          Picking list is empty. Add products to the order first.
        </td></tr>`;
      return;
    }

    const header = section.querySelector('.pick-panel-header');
    if (header) {
      const displayName = pickingList.customerName || 'Walk-in';
      header.style.display = 'flex';
      header.style.justifyContent = 'space-between';
      header.style.alignItems = 'center';
      header.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px">
          <i class="ti ti-clipboard-list" aria-hidden="true"></i>
          Picking List — ${displayName} (Ref: ${pickingList.ref})
        </div>
        <button class="btn-secondary" onclick="window._editOrderFromPickingList(${pickingList.orderId})" style="padding:5px 12px;font-size:12px">
          <i class="ti ti-pencil" aria-hidden="true"></i> Edit Order
        </button>
      `;
    }

    body.innerHTML = pickingList.items.map(item => `
      <tr>
        <td class="pick-pname">${item.name}${item.grade ? ` (${item.grade})` : ''}${item.variantLabel ? ` <span class="order-item-variant">${item.variantLabel}</span>` : ''}</td>
        <td><span class="loc-badge sm" style="text-align:center;">${formatShortFn(item) || '-'}</span></td>
        <td class="pick-qty-cell">${item.qty} ${Schema.UNITS[item.unit]?.symbol || item.unit}</td>
        <td class="pick-action-cell" style="text-align:center;"><input type="checkbox" style="cursor:pointer; width:16px; height:16px; accent-color:var(--blue);" onclick="this.closest('tr').style.opacity = this.checked ? '0.4' : '1'" /></td>
      </tr>
    `).join('');

    const actions = section.querySelector('.pick-actions');
    if (actions) {
      actions.innerHTML = `
        <button class="btn-secondary" onclick="window._exportPickingListPDF()">
          <i class="ti ti-printer" aria-hidden="true"></i> Print / PDF
        </button>
        <button class="btn-ghost" onclick="window._closePickingList()">Close</button>
      `;
    }
  }

  function hidePickingList() {
    const section = document.getElementById('pickSection');
    if (section) section.style.display = 'none';
  }

  // ── PUBLIC API ────────────────────────────────────────────
  return {
    showToast,
    showView,
    renderBackButton,
    renderCategoryPills,
    renderSearchResults,
    renderOrdersList,
    renderOrderDetail,
    renderSearchView,
    renderHistoryView,
    renderTrashPanel,
    renderQtyStepper,
    openProductModal,
    closeModal,
    setModalQty,
    getModalQty,
    openNewOrderModal,
    closeNewOrderModal,
    renderPickingList,
    hidePickingList,
    setActionBar,
  };
})();
