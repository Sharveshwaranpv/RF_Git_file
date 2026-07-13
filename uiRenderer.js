// ============================================================
//  UIRENDERER.JS  —  DOM Rendering & UI Components (Phase 2.0)
//  Added: History views, Trash views, Reference Number display,
//         Date filters, Search in history, Sort controls
// ============================================================

const UIRenderer = (function () {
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
  };

  function showView(viewName) {
    const views = ['productSearchView', 'ordersListView', 'orderDetailView', 'searchView', 'historyView'];
    views.forEach(v => {
      const el = document.getElementById(v);
      if (el) el.style.display = 'none';
    });
    const target = document.getElementById(viewName);
    if (target) target.style.display = 'block';

    // Update nav active state — header layout never shifts
    const navIds = ['navOrders', 'navHistory'];
    const activeId = NAV_ACTIVE_MAP[viewName] || null;
    navIds.forEach(id => {
      const btn = document.getElementById(id);
      if (btn) btn.classList.toggle('active', id === activeId);
    });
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
          <div class="prod-card" onclick="${onProductClickFn}(${p.id})" role="button" tabindex="0"
            onkeydown="if(event.key==='Enter')${onProductClickFn}(${p.id})">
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
        const dateStr = new Date(o.createdAt).toLocaleDateString('en-IN', {
          day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
        });
        const displayName = o.customerName || 'Walk-in';
        const isExpanded = expandedOrderId === o.id;

        const fullDateStr = new Date(o.createdAt).toLocaleString('en-IN', {
          dateStyle: 'medium', timeStyle: 'short'
        });

        let infoHtml = `<div class="order-info-block" style="background:var(--bg); border:1px solid var(--border); border-radius:var(--radius-sm); padding:12px; margin-top:12px; display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:10px;">`;
        infoHtml += `
          <div class="order-info-row" style="display:flex; justify-content:space-between; border-bottom:1px solid var(--border); padding-bottom:6px;">
            <span class="order-info-label" style="font-size:12px; color:var(--text-3)">Reference</span>
            <span class="order-info-value" style="font-size:12px; font-family:var(--mono); font-weight:600; color:var(--text)">${o.ref}</span>
          </div>`;
        if (o.customerName) {
          infoHtml += `
            <div class="order-info-row" style="display:flex; justify-content:space-between; border-bottom:1px solid var(--border); padding-bottom:6px;">
              <span class="order-info-label" style="font-size:12px; color:var(--text-3)">Customer</span>
              <span class="order-info-value" style="font-size:12px; color:var(--text)">${o.customerName}</span>
            </div>`;
        }
        if (o.phone) {
          infoHtml += `
            <div class="order-info-row" style="display:flex; justify-content:space-between; border-bottom:1px solid var(--border); padding-bottom:6px;">
              <span class="order-info-label" style="font-size:12px; color:var(--text-3)">Phone</span>
              <span class="order-info-value" style="font-size:12px; color:var(--text)">${o.phone}</span>
            </div>`;
        }
        if (o.notes) {
          infoHtml += `
            <div class="order-info-row" style="display:flex; justify-content:space-between; border-bottom:1px solid var(--border); padding-bottom:6px;">
              <span class="order-info-label" style="font-size:12px; color:var(--text-3)">Notes</span>
              <span class="order-info-value" style="font-size:12px; color:var(--text); font-style:italic">${o.notes}</span>
            </div>`;
        }
        infoHtml += `
          <div class="order-info-row" style="display:flex; justify-content:space-between; border-bottom:1px solid var(--border); padding-bottom:6px;">
            <span class="order-info-label" style="font-size:12px; color:var(--text-3)">Created</span>
            <span class="order-info-value" style="font-size:12px; color:var(--text)">${fullDateStr}</span>
          </div>
          <div class="order-info-row" style="display:flex; justify-content:space-between; align-items:center; padding-bottom:6px;">
            <span class="order-info-label" style="font-size:12px; color:var(--text-3)">Status</span>
            <div class="status-dropdown-wrap" onclick="window._toggleStatusDropdown(${o.id}, event)">
              <span class="status-badge" style="background:${cfg.bg};color:${cfg.color};border:1px solid ${cfg.color}22; cursor:pointer;">
                ${cfg.label}
              </span>
              <div class="status-dropdown" id="statusDropdown_${o.id}">
                <div class="status-dropdown-item${o.status === 'pending' ? ' active' : ''}" onclick="window._setOrderStatus(${o.id}, 'pending')">
                  <span class="status-dot" style="background:#DC2626"></span> Pending
                </div>
                <div class="status-dropdown-item${o.status === 'picking' ? ' active' : ''}" onclick="window._setOrderStatus(${o.id}, 'picking')">
                  <span class="status-dot" style="background:#D97706"></span> Picking
                </div>
                <div class="status-dropdown-item${o.status === 'completed' ? ' active' : ''}" onclick="window._setOrderStatus(${o.id}, 'completed')">
                  <span class="status-dot" style="background:#16A34A"></span> Completed
                </div>
              </div>
            </div>
          </div>
        </div>`;

        let itemsHtml = '';
        if (!o.items.length) {
          itemsHtml = `
            <div style="display:flex;align-items:center;justify-content:center;padding:24px 12px" onclick="window._openSearch(${o.id})">
              <button class="btn-primary" style="padding:10px 20px;font-size:13px">
                <i class="ti ti-plus" aria-hidden="true"></i> Add Products
              </button>
            </div>`;
        } else {
          const grandTotal = o.items.reduce((sum, item) => sum + (item.totalPrice || 0), 0);
          o._grandTotal = grandTotal; // Cache for header access
          itemsHtml = `
            <table class="pick-table" style="width:100%; font-size:12px; margin-top:8px;">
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
                ${o.items.map(item => {
                  const unitPrice = parseFloat(item.unitPrice) || 0;
                  const totalPrice = parseFloat(item.totalPrice) || 0;
                  const sym = Schema.UNITS[item.unit]?.symbol || item.unit;
                  return `
                  <tr>
                    <td class="pick-pname" style="font-weight:600;">
                      <div>${item.name}${item.grade ? ` <span style="font-weight:normal;color:var(--text-3);font-size:10px;">(${item.grade})</span>` : ''}</div>
                      <div style="font-size:10px; font-weight:normal; color:var(--text-3); margin-top:2px;">
                        ₹${unitPrice.toFixed(2)}/${sym}
                      </div>
                    </td>
                    <td><span class="loc-badge sm">${formatShortFn ? formatShortFn(item) : ''}</span></td>
                    <td class="pick-qty-cell" style="display:flex; justify-content:center; align-items:center; gap:6px;">
                      <div class="qty-stepper sm">
                        <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._stepItemQty(${o.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', -1)">-</button>
                        <input type="number" class="qty-value" value="${item.qty}" min="1" readonly style="width: 32px; font-size:11px; height:24px;" />
                        <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._stepItemQty(${o.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', 1)">+</button>
                      </div>
                      <span class="unit-label" style="font-size:11px; font-weight:600; color:var(--text-3); text-transform:lowercase;">${sym}</span>
                    </td>
                    <td style="text-align:right;">
                      <div style="display:inline-flex; align-items:center; gap:2px; justify-content:flex-end;">
                        <span style="font-size:10px; color:var(--text-3);">₹</span>
                        <input type="number" step="0.01" min="0" value="${totalPrice.toFixed(2)}"
                          style="width:65px; text-align:right; padding:2px 4px; border-radius:4px; border:1px solid var(--border-md); background:var(--surface); color:var(--text); font-family:var(--mono); font-size:11px; outline:none;"
                          onchange="window._onTotalPriceEdit(${o.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', this.value)"
                          onclick="event.stopPropagation();" />
                      </div>
                    </td>
                    <td class="pick-action-cell" style="text-align:right;">
                      <button class="del-btn" onclick="event.stopPropagation();window._removeItem(${o.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}')" title="Remove item" style="padding:4px 8px;">
                        <i class="ti ti-trash" aria-hidden="true"></i>
                      </button>
                    </td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>`;
        }

        const grandTotal = o._grandTotal || 0;
        return `
          <div class="order-card${isExpanded ? ' expanded' : ''}" onclick="window._toggleOrderExpand(${o.id})" role="button" tabindex="0"
            onkeydown="if(event.key==='Enter')window._toggleOrderExpand(${o.id})">
            <div class="order-card-header">
              <div class="order-card-main">
                <div class="order-card-name">${displayName}</div>
                <div class="order-card-sub">Ref: ${o.ref} · ${o.items.length} product(s) · Total: ₹${grandTotal.toFixed(2)} · ${dateStr}</div>
              </div>
              <div style="display:flex; align-items:center; gap:12px;">
                <div class="status-dropdown-wrap" onclick="event.stopPropagation();window._toggleStatusDropdown(${o.id}, event)">
                  <span class="status-badge" style="background:${cfg.bg};color:${cfg.color};border:1px solid ${cfg.color}22">
                    ${cfg.label}
                  </span>
                  <div class="status-dropdown" id="statusDropdown_${o.id}">
                    <div class="status-dropdown-item${o.status === 'pending' ? ' active' : ''}" onclick="window._setOrderStatus(${o.id}, 'pending')">
                      <span class="status-dot" style="background:#DC2626"></span> Pending
                    </div>
                    <div class="status-dropdown-item${o.status === 'picking' ? ' active' : ''}" onclick="window._setOrderStatus(${o.id}, 'picking')">
                      <span class="status-dot" style="background:#D97706"></span> Picking
                    </div>
                    <div class="status-dropdown-item${o.status === 'completed' ? ' active' : ''}" onclick="window._setOrderStatus(${o.id}, 'completed')">
                      <span class="status-dot" style="background:#16A34A"></span> Completed
                    </div>
                  </div>
                </div>
                <button class="order-card-delete-btn" onclick="event.stopPropagation(); window._deleteOrderFromList(${o.id})" title="Delete order">
                  <i class="ti ti-trash" aria-hidden="true"></i>
                </button>
              </div>
            </div>
            
            <div class="order-card-details-wrapper${isExpanded ? ' expanded' : ''}">
              <div class="order-card-details-content" style="cursor:default;" onclick="event.stopPropagation();">
                ${infoHtml}
                <div style="margin-top:16px; border-top:1px solid var(--border); padding-top:12px">
                  <div style="font-size:12px; font-weight:600; text-transform:uppercase; letter-spacing:.07em; color:var(--text-3); margin-bottom:8px">Products</div>
                  ${itemsHtml}
                </div>
                <div class="pick-actions" style="margin-top:16px; border-top:1px solid var(--border); padding-top:12px; display:flex; justify-content:space-between; align-items:center;">
                  <button class="btn-secondary" onclick="window._openSearch(${o.id})" style="padding:6px 12px; font-size:12px;">
                    <i class="ti ti-plus" aria-hidden="true"></i> Add Products
                  </button>
                  <div class="order-actions-right" style="display:flex; gap:8px;">
                    <button class="btn-primary" onclick="window._generatePickingList(${o.id})" style="padding:6px 12px; font-size:12px;">
                      <i class="ti ti-list-check" aria-hidden="true"></i> Generate Picking List
                    </button>
                    <button class="btn-secondary" onclick="window._exportOrderPDF(${o.id})" style="padding:6px 12px; font-size:12px;">
                      <i class="ti ti-file-text" aria-hidden="true"></i> Export PDF
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>`;
      }).join('');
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
        <div class="status-dropdown-wrap" onclick="window._toggleStatusDropdown(${order.id}, event)">
          <span class="status-badge" style="background:${cfg.bg};color:${cfg.color};border:1px solid ${cfg.color}22">
            ${cfg.label}
          </span>
          <div class="status-dropdown" id="statusDropdown_${order.id}">
            <div class="status-dropdown-item${order.status === 'pending' ? ' active' : ''}" onclick="window._setOrderStatus(${order.id}, 'pending')">
              <span class="status-dot" style="background:#DC2626"></span> Pending
            </div>
            <div class="status-dropdown-item${order.status === 'picking' ? ' active' : ''}" onclick="window._setOrderStatus(${order.id}, 'picking')">
              <span class="status-dot" style="background:#D97706"></span> Picking
            </div>
            <div class="status-dropdown-item${order.status === 'completed' ? ' active' : ''}" onclick="window._setOrderStatus(${order.id}, 'completed')">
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
      itemsHtml = `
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
              return `
              <tr>
                <td class="pick-pname">
                  <div>${item.name}${item.grade ? ` <span style="font-weight:normal;color:var(--text-3);font-size:10px;">(${item.grade})</span>` : ''}</div>
                  <div style="font-size:10px; font-weight:normal; color:var(--text-3); margin-top:2px;">
                    ₹${unitPrice.toFixed(2)}/${sym}
                  </div>
                </td>
                <td><span class="loc-badge sm">${formatShortFn(item)}</span></td>
                <td class="pick-qty-cell" style="display:flex; justify-content:center; align-items:center; gap:6px;">
                  <div class="qty-stepper sm">
                    <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._stepItemQty(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', -1)">-</button>
                    <input type="number" class="qty-value" value="${item.qty}" min="1" readonly style="width: 28px; font-size:11px; height:24px;" />
                    <button type="button" class="qty-btn" onclick="event.stopPropagation(); window._stepItemQty(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', 1)">+</button>
                  </div>
                  <span class="unit-label" style="font-size:11px; font-weight:600; color:var(--text-3); text-transform:lowercase;">${sym}</span>
                </td>
                <td style="text-align:right;">
                  <div style="display:inline-flex; align-items:center; gap:2px; justify-content:flex-end;">
                    <span style="font-size:10px; color:var(--text-3);">₹</span>
                    <input type="number" step="0.01" min="0" value="${totalPrice.toFixed(2)}"
                      style="width:60px; text-align:right; padding:2px 4px; border-radius:4px; border:1px solid var(--border-md); background:var(--surface); color:var(--text); font-family:var(--mono); font-size:11px; outline:none;"
                      onchange="window._onTotalPriceEdit(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}', this.value)"
                      onclick="event.stopPropagation();" />
                  </div>
                </td>
                <td class="pick-action-cell">
                  <button class="del-btn" onclick="event.stopPropagation();window._removeItem(${order.id}, ${item.productId}, '${item.unit}', '${item.grade || ''}')" title="Remove item">
                    <i class="ti ti-trash" aria-hidden="true"></i>
                  </button>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>`;
    }

    container.innerHTML = `
      <div class="pick-panel pick-compact">
        <div class="pick-panel-header" style="justify-content:space-between">
          <div style="display:flex;align-items:center;gap:8px">
            <i class="ti ti-file-invoice" aria-hidden="true" style="font-size:18px;color:var(--blue)"></i>
            ${displayName} <span style="font-family:var(--mono);font-size:12px;color:var(--text-3);margin-left:4px">Ref: ${order.ref}</span>
          </div>
          <div style="display:flex;gap:8px;flex-shrink:0">
            <button class="btn-header primary" onclick="window._openNewOrderFromDetail()" style="padding:5px 12px;font-size:12px">
              <i class="ti ti-plus" aria-hidden="true"></i> New Order
            </button>
            <button class="btn-ghost" onclick="window._deleteOrder(${order.id})" style="margin-left:0">
              <i class="ti ti-trash" aria-hidden="true"></i> Delete
            </button>
          </div>
        </div>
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
  }

  // ── SEARCH VIEW (Add Products within an order) ────────────

  function renderSearchView(order) {
    const container = document.getElementById('searchView');
    if (!container) return;

    const displayName = order.customerName || 'Walk-in';

    container.innerHTML = `
      <div class="pick-panel pick-compact">
        <div class="pick-panel-header" style="justify-content:space-between">
          <div style="display:flex;align-items:center;gap:8px">
            <i class="ti ti-search" aria-hidden="true" style="font-size:18px;color:var(--blue)"></i>
            Add Products — ${displayName} <span style="font-family:var(--mono);font-size:12px;color:var(--text-3);margin-left:4px">Ref: ${order.ref}</span>
          </div>
          <button class="btn-ghost" onclick="window._closeSearch()" style="margin-left:0">
            <i class="ti ti-x" aria-hidden="true"></i> Close Search
          </button>
        </div>
        <div class="search-wrap" style="margin-bottom:12px">
          <i class="ti ti-search search-icon" aria-hidden="true"></i>
          <input
            class="search-input"
            id="searchInput"
            type="text"
            placeholder="Search products, brands, or local names…"
            autocomplete="off"
            spellcheck="false"
          />
        </div>
        <div class="cats" id="catPills"></div>
        <div class="results" id="searchResults" style="margin-top:12px"></div>
      </div>`;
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
        <input type="date" class="form-input" id="historyDateFrom" value="${filters.dateFrom || ''}" style="flex:1" />
        <input type="date" class="form-input" id="historyDateTo" value="${filters.dateTo || ''}" style="flex:1" />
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
            onkeydown="if(event.key==='Enter')window._openOrder(${o.id})">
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
        <div class="pick-panel-header" style="justify-content:space-between">
          <div style="display:flex;align-items:center;gap:8px">
            <i class="ti ti-history" aria-hidden="true" style="font-size:18px;color:var(--blue)"></i>
            History
          </div>
        </div>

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
              <input class="search-input" id="historySearchInput" type="text" placeholder="Search by name, ref, phone, product..." value="${filters.query || ''}" autocomplete="off" />
            </div>
            <select class="form-input" id="historyDateFilter" style="width:140px">
              ${dateSelectHtml}
            </select>
            <select class="form-input" id="historySortFilter" style="width:140px">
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
    document.getElementById('mDetail').textContent = loc.detail || '—';

    // Update extended detail row if it exists in the modal
    const mVariant = document.getElementById('mVariant');
    if (mVariant) {
      const variantParts = [
        product.variantType || null,
        product.gst ? ('GST: ' + product.gst + '%') : null,
        product.supplier ? ('Supplier: ' + product.supplier) : null
      ].filter(Boolean);
      mVariant.textContent = variantParts.join(' · ') || '—';
      mVariant.closest('.modal-variant-row') && (mVariant.closest('.modal-variant-row').style.display = variantParts.length ? '' : 'none');
    }

    // Populate units select dropdown
    const unitSelect = document.getElementById('mUnitSelect');
    if (unitSelect) {
      unitSelect.innerHTML = (product.allowedUnits || []).map(u => 
        `<option value="${u.unitId}">${u.label}</option>`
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
    modal.style.display = 'flex';
    setTimeout(() => modal.classList.add('open'), 10);
  }

  function closeModal() {
    const modal = document.getElementById('modalWrap');
    modal.classList.remove('open');
    setTimeout(() => { modal.style.display = 'none'; }, 200);
  }

  function setModalQty(val) {
    const safe = Math.max(1, parseInt(val, 10) || 1);
    const el = document.getElementById('mQtyValue');
    if (el) el.value = safe;
    return safe;
  }

  function getModalQty() {
    const el = document.getElementById('mQtyValue');
    return Math.max(1, parseInt(el ? el.value : '1', 10) || 1);
  }

  // ── NEW ORDER MODAL ─────────────────────────────────────

  function openNewOrderModal() {
    const modal = document.getElementById('newOrderModal');
    if (!modal) return;
    const form = document.getElementById('newOrderForm');
    if (form) form.reset();
    modal.style.display = 'flex';
    setTimeout(() => modal.classList.add('open'), 10);
    const firstInput = modal.querySelector('input');
    if (firstInput) firstInput.focus();
  }

  function closeNewOrderModal() {
    const modal = document.getElementById('newOrderModal');
    if (!modal) return;
    modal.classList.remove('open');
    setTimeout(() => { modal.style.display = 'none'; }, 200);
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
        <td class="pick-pname">${item.name}${item.grade ? ` (${item.grade})` : ''}</td>
        <td><span class="loc-badge sm">${formatShortFn(item)}</span></td>
        <td class="pick-qty-cell">${item.qty} ${Schema.UNITS[item.unit]?.symbol || item.unit}</td>
        <td class="pick-action-cell">—</td>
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
  };
})();
