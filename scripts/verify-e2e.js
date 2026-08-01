#!/usr/bin/env node
// ============================================================
//  VERIFY-E2E.JS  —  StorePilot runtime regression harness
// ------------------------------------------------------------
//  Boots the real app (file://, headless Chrome) and walks the
//  core Customer Orders -> Add Products -> Sales Panel flow.
//  This is the runtime counterpart to verify-structure.js: it
//  would have caught the invisible-Sales-Panel regression at
//  the moment it happened (modalWrap 0x0 / nested in a hidden
//  overlay).
//
//  Flow under test:
//    boot -> structural assertions -> Add Products (search)
//    -> click product -> Sales Panel opens (BODY child, sized,
//       populated) -> qty +/- -> add to order -> order detail
//    -> qty step -> picking list
//
//  Requirements: local Google Chrome (or Chromium) and a Node
//  build with the global WebSocket API (Node >= 22). If either
//  is missing the harness reports SKIPPED and exits 2 so the
//  deterministic checks can still gate CI.
//
//  Usage:
//    node scripts/verify-e2e.js
//    node scripts/verify-e2e.js --chrome /path/to/chrome --port 9333
//    CHROME_PATH=/path/to/chrome node scripts/verify-e2e.js
//
//  Exit: 0 = all checks passed, 1 = failure, 2 = skipped.
// ============================================================

'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJson(url) { const resp = await fetch(url); return resp.json(); }

function findChrome() {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--chrome' && args[i + 1]) return args[i + 1];
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ];
  return candidates.find(c => fs.existsSync(c));
}

function argPort() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port' && args[i + 1]) return Number(args[i + 1]);
  }
  return 9333;
}

const INDEX_HTML = path.resolve(__dirname, '..', 'index.html');

if (typeof WebSocket === 'undefined') {
  console.log('SKIP | verify-e2e requires a Node build with the global WebSocket API (Node >= 22)');
  process.exit(2);
}
const chromeBin = findChrome();
if (!chromeBin) {
  console.log('SKIP | Chrome/Chromium not found (set CHROME_PATH to enable E2E verification)');
  process.exit(2);
}
if (!fs.existsSync(INDEX_HTML)) {
  console.error('FAIL | index.html not found at ' + INDEX_HTML);
  process.exit(1);
}

const PORT = argPort();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'storepilot-e2e-'));
const chrome = spawn(chromeBin, [
  '--headless=new',
  '--remote-debugging-port=' + PORT,
  '--no-sandbox',
  '--disable-gpu',
  '--disable-component-update',
  '--no-first-run',
  '--no-default-browser-check',
  '--window-size=1400,1000',
  '--user-data-dir=' + profile,
  'about:blank'
], { stdio: 'ignore' });

let failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? 'PASS' : 'FAIL') + ' | ' + label + (detail ? ' | ' + detail : ''));
  if (!cond) failures.push(label);
};

async function main() {
  try {
    let version;
    for (let i = 0; i < 50; i++) {
      try { version = await getJson('http://localhost:' + PORT + '/json/version'); break; } catch (e) { await sleep(200); }
    }
    if (!version) throw new Error('Chrome DevTools endpoint did not come up on port ' + PORT);

    const bws = new WebSocket(version.webSocketDebuggerUrl);
    let bid = 0; const bpending = new Map();
    const bsend = (method, params = {}) => new Promise(resolve => {
      const id = ++bid; bpending.set(id, resolve);
      bws.send(JSON.stringify({ id, method, params }));
    });
    bws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && bpending.has(m.id)) { bpending.get(m.id)(m); bpending.delete(m.id); }
    };
    await new Promise(r => bws.onopen = r);

    const { result } = await bsend('Target.createTarget', { url: 'about:blank' });
    let tab = null;
    for (let i = 0; i < 30 && !tab; i++) {
      const list = await getJson('http://localhost:' + PORT + '/json/list');
      tab = list.find(t => t.id === result.targetId);
      if (!tab) await sleep(200);
    }
    if (!tab) throw new Error('Could not attach to target');

    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    let mid = 0; const pending = new Map();
    const exceptions = []; const consoleErrors = [];
    const send = (method, params = {}) => new Promise(resolve => {
      const id = ++mid; pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      else if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params);
      else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        const text = (m.params.args || []).map(a => a.value !== undefined ? a.value : a.description).join(' ');
        if (text.indexOf('[TRACE]') === -1) consoleErrors.push(text);
      }
    };
    await new Promise(r => ws.onopen = r);
    await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable'); await send('Network.enable');

    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) {
        return 'EXC:' + (r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description || r.result.exceptionDetails.text);
      }
      return r.result && r.result.result ? r.result.result.value : JSON.stringify(r).slice(0, 400);
    };

    await send('Page.navigate', { url: pathToFileURL(INDEX_HTML).href });
    await sleep(12000);
    for (let i = 0; i < 40; i++) {
      const booted = await evaluate(`typeof ProductService === 'object' && typeof OrderManager === 'object'`);
      if (booted === true) break;
      await sleep(500);
    }
    await sleep(3000);

    console.log('\n===== 1. Boot =====');
    check('app booted (ProductService/OrderManager present)',
      await evaluate(`typeof ProductService === 'object' && typeof OrderManager === 'object'`));
    check('no page exceptions at boot', exceptions.length === 0, 'exceptions=' + exceptions.length);
    check('no console errors at boot', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' ; '));

    console.log('\n===== 2. Structural assertions (modal placement) =====');
    check('modalWrap parent is BODY',
      await evaluate(`document.getElementById('modalWrap').parentElement === document.body`) === true);
    check('modalWrap not inside newPurchaseOrderModal',
      await evaluate(`!!document.getElementById('modalWrap').closest('#newPurchaseOrderModal')`) === false);
    check('all modal-overlays except pmProductModal are BODY children',
      await evaluate(`[...document.querySelectorAll('.modal-overlay')].filter(m => m.id !== 'pmProductModal').every(m => m.parentElement === document.body)`) === true);

    console.log('\n===== 3. Customer Orders -> Add Products =====');
    await evaluate(`(function(){
      if (typeof _onAuthStateChanged === 'function') _onAuthStateChanged({ email: 't@t.com', role: 'admin' });
      const o = OrderManager.createOrder({ customerName: 'E2E' + Date.now(), phone: '123', notes: '' });
      window._openSearch(o.id);
      return o.id;
    })()`);
    await sleep(2000);
    const cards = await evaluate(`document.getElementById('searchResults') ? document.getElementById('searchResults').querySelectorAll('.prod-card').length : -1`);
    check('Add Products view renders product cards', cards > 0, 'cards=' + cards);
    check('no exceptions rendering search', exceptions.length === 0, 'exceptions=' + exceptions.length);

    console.log('\n===== 4. Click product -> Sales Panel opens =====');
    await evaluate(`(function(){ const card = document.querySelector('#searchResults .prod-card'); if (!card) return 'NO-CARD'; card.click(); return 'clicked'; })()`);
    await sleep(800);
    const modal = await evaluate(`(function(){
      const m = document.getElementById('modalWrap');
      if (!m) return 'NO-MODAL';
      const r = m.getBoundingClientRect();
      const cs = getComputedStyle(m);
      return JSON.stringify({
        parent: m.parentElement.tagName + (m.parentElement.id ? '#' + m.parentElement.id : ''),
        display: cs.display, cls: m.className, opacity: cs.opacity,
        w: Math.round(r.width), h: Math.round(r.height),
        name: (document.getElementById('mProdName') || {}).textContent || ''
      });
    })()`);
    const m = JSON.parse(modal);
    check('modal parent BODY', m.parent === 'BODY', modal);
    check('modal display flex + class open', m.display === 'flex' && m.cls.indexOf('open') !== -1, modal);
    check('modal has non-zero size (was 0x0 before fix)', m.w > 0 && m.h > 0, 'rect=' + m.w + 'x' + m.h);
    check('modal product name populated', !!m.name, 'name=' + m.name);
    check('no exceptions opening modal', exceptions.length === 0, 'exceptions=' + exceptions.length);

    console.log('\n===== 5. Set quantity + Add to Order =====');
    await evaluate(`(function(){
      if (window._stepModalQty) window._stepModalQty(1);
      if (window._stepModalQty) window._stepModalQty(1);
      return true;
    })()`);
    const qtySet = await evaluate(`document.getElementById('mQtyValue') ? document.getElementById('mQtyValue').value : 'NO-INPUT'`);
    check('modal qty controls work (+2)', qtySet === '3', 'qty=' + qtySet);
    await evaluate(`addToList()`);
    await sleep(1000);
    const orderState = await evaluate(`(function(){
      const o = OrderManager.getCurrentOrder();
      if (!o) return 'NO-ORDER';
      return JSON.stringify({
        id: o.id, items: o.items.length,
        first: o.items[0] ? { name: o.items[0].name, qty: o.items[0].qty, unit: o.items[0].unit, productId: o.items[0].productId } : null
      });
    })()`);
    const os_ = JSON.parse(orderState);
    check('item added to order', os_.items === 1, orderState);
    check('order item qty = 3', os_.first && os_.first.qty === 3, JSON.stringify(os_.first));
    check('modal closed after add',
      await evaluate(`getComputedStyle(document.getElementById('modalWrap')).display`) === 'none');

    console.log('\n===== 6. Order list + quantity controls =====');
    const orderId = os_.id;
    await evaluate(`openOrderDetail(${orderId})`);
    await sleep(1200);
    const orderDom = await evaluate(`(function(){
      const name = '${os_.first.name.replace(/'/g, "\\'")}';
      return JSON.stringify({ hasName: document.body.innerText.indexOf(name) !== -1 });
    })()`);
    const od = JSON.parse(orderDom);
    check('order view shows the product', od.hasName === true, JSON.stringify(od));
    const qtyInc = await evaluate(`(function(){
      const o = OrderManager.getCurrentOrder();
      const it = o.items[0];
      const before = OrderManager.getOrder(o.id).items[0].qty;
      window._stepItemQty(o.id, it.productId, it.unit, it.grade || '', 1);
      const after = OrderManager.getOrder(o.id).items[0].qty;
      window._stepItemQty(o.id, it.productId, it.unit, it.grade || '', -1);
      const afterDown = OrderManager.getOrder(o.id).items[0].qty;
      return JSON.stringify({ before, after, afterDown });
    })()`);
    const qi = JSON.parse(qtyInc);
    check('item qty +1 and -1 controls work', qi.before === qi.after - 1 && qi.afterDown === qi.before, JSON.stringify(qi));

    console.log('\n===== 7. Checkout / Picking List =====');
    await evaluate(`window._generatePickingList(${orderId})`);
    await sleep(1200);
    const pickDom = await evaluate(`(function(){
      const section = document.getElementById('pickSection');
      if (!section) return JSON.stringify({ section: 'MISSING' });
      return JSON.stringify({
        display: getComputedStyle(section).display,
        rows: section.querySelectorAll('tbody tr').length,
        hasName: section.innerText.indexOf('${os_.first.name.replace(/'/g, "\\'")}') !== -1
      });
    })()`);
    const pd = JSON.parse(pickDom);
    check('picking list section visible', pd.display !== 'none', JSON.stringify(pd));
    check('picking list has the item row', pd.rows > 0 && pd.hasName === true, JSON.stringify(pd));
    check('no page exceptions through checkout', exceptions.length === 0, 'exceptions=' + exceptions.length);

    console.log('\n===== 8. DEMO read-only regression =====');
    const ro = await evaluate(`(function(){
      const results = {};
      const orderCount = OrderManager.getAllOrders().length;
      const o = OrderManager.getCurrentOrder();
      const orderId = o ? o.id : null;
      const prods = ProductService.getAllProducts() || [];
      const prod = prods[0] || null;

      results.permMatrix = (function(){
        const p = AuthService.ROLE_PERMISSIONS[AuthService.ROLES.DEMO] || [];
        const has = function (perm) { return p.indexOf(perm) !== -1; };
        return {
          noManageProducts: !has('products:manage'),
          noManageOrders: !has('orders:manage'),
          noCreateOrders: !has('orders:create'),
          noManageInventory: !has('inventory:manage'),
          canViewProducts: has('products:view')
        };
      })();

      // Admin/staff matrices must be unaffected by read-only work
      results.roleMatrices = (function(){
        const A = AuthService.ROLE_PERMISSIONS[AuthService.ROLES.ADMIN] || [];
        const S = AuthService.ROLE_PERMISSIONS[AuthService.ROLES.STAFF] || [];
        const aHas = function (perm) { return A.indexOf(perm) !== -1; };
        const sHas = function (perm) { return S.indexOf(perm) !== -1; };
        return {
          adminWrites: aHas('products:manage') && aHas('inventory:manage') && aHas('orders:create') && aHas('orders:manage') && aHas('users:manage') && aHas('settings:manage'),
          staffMatrix: AuthService.ROLES.STAFF !== AuthService.ROLES.DEMO &&
            sHas('products:view') && sHas('orders:view') && sHas('orders:create') && sHas('orders:manage') &&
            !sHas('products:manage') && !sHas('inventory:manage') && !sHas('users:manage') && !sHas('settings:manage'),
          readOnlyOnlyDemo: AuthService.isReadOnly.toString().indexOf('isDemo') !== -1
        };
      })();

      const savedOrig = { isReadOnly: AuthService.isReadOnly, canWrite: AuthService.canWrite };
      AuthService.isReadOnly = function () { return true; };
      AuthService.canWrite = function () { return false; };

      results.readOnly = AuthService.isReadOnly() === true;
      results.canWrite = AuthService.canWrite() === false;

      results.createOrder = OrderManager.createOrder({ customerName: 'HACK', phone: '', notes: '' }) === null;
      results.createOrderNoGrowth = OrderManager.getAllOrders().length === orderCount;

      if (orderId != null) {
        const beforeName = OrderManager.getOrder(orderId).customerName;
        const upd = OrderManager.updateOrder(orderId, { customerName: 'HACKED' });
        results.updateOrderDenied = upd === null || OrderManager.getOrder(orderId).customerName === beforeName;
      } else {
        results.updateOrderDenied = true;
      }

      if (orderId != null && prod) {
        const beforeItems = OrderManager.getOrder(orderId).items.length;
        const add = OrderManager.addItem(orderId, { id: prod.id, name: prod.name });
        results.addItemDenied = add === null || OrderManager.getOrder(orderId).items.length === beforeItems;
        const items = OrderManager.getOrder(orderId).items;
        if (items.length) {
          const beforeQty = items[0].qty;
          window._stepItemQty(orderId, items[0].productId, items[0].unit, items[0].grade || '', 1);
          results.stepQtyDenied = OrderManager.getOrder(orderId).items[0].qty === beforeQty;
        } else {
          results.stepQtyDenied = true;
        }
      } else {
        results.addItemDenied = true;
        results.stepQtyDenied = true;
      }

      results.productCreate = ProductService.createProduct({ name: 'HACK PRODUCT', sellingPrice: 1 }) === null;
      results.productUnitPrice = ProductService.updateUnitPrice(prod ? prod.id : 'prod_1', 'piece', 0.01) === false;
      const prodCountBefore = ProductService.getAllProducts(true).length;
      ProductService.saveProductsToDB();
      results.saveProductsToDBNoOp = ProductService.getAllProducts(true).length === prodCountBefore;

      results.storageSaveNow = storage.saveNow({ orders: [], completedOrders: [], trashOrders: [], nextRefSeq: 1 }) === false;
      results.storageOrdersUntouched = (function(){
        const raw = localStorage.getItem('rackfinder_orders_v2');
        if (!raw) return true;
        try {
          const d = JSON.parse(raw);
          return Array.isArray(d.orders) && d.orders.length === orderCount;
        } catch (e) { return false; }
      })();

      results.categoryCreate = CategoryService.createCategory({ name: 'HACK CAT', description: '' }) === null;
      results.supplierCreate = SupplierService.createSupplier({ name: 'HACK SUP' }) === null;

      results.inventorySet = (function(){
        const inv = InventoryAdjustmentService.setStock(prod ? prod.id : 'prod_1', 9999);
        return inv === null || inv.success === false;
      })();

      const histBefore = localStorage.getItem('rackfinder_import_history');
      ImportHistoryService.createHistoryRecord({ fileName: 'HACK.xlsx', importMode: 'Standard Import', totalRows: 1, productsImported: 0 });
      results.importHistoryNoOp = localStorage.getItem('rackfinder_import_history') === histBefore;

      const cmdNewOrder = CommandRegistry.getAll().find(function (c) { return c.id === 'new_order'; });
      const cmdNewProduct = CommandRegistry.getAll().find(function (c) { return c.id === 'new_product'; });

      const newOrderBefore = OrderManager.getAllOrders().length;
      window.openNewOrder();
      results.openNewOrderNoGrowth = OrderManager.getAllOrders().length === newOrderBefore;

      // UI entry-point gates (would previously throw TypeError on null order)
      const wsBefore = OrderManager.getAllOrders().length;
      window._wsCreateNewOrder();
      results.wsCreateNewOrderNoGrowth = OrderManager.getAllOrders().length === wsBefore;

      const coaBefore = OrderManager.getAllOrders().length;
      window._createOrderAndAdd();
      results.createOrderAndAddNoGrowth = OrderManager.getAllOrders().length === coaBefore;

      const nfdBefore = OrderManager.getAllOrders().length;
      window._openNewOrderFromDetail();
      results.openNewOrderFromDetailNoGrowth = OrderManager.getAllOrders().length === nfdBefore;

      const cur = OrderManager.getCurrentOrder();
      const curItemsBefore = cur ? cur.items.length : -1;
      window._modalQtyCommitAndAdd();
      const curItemsAfter = OrderManager.getCurrentOrder() ? OrderManager.getCurrentOrder().items.length : -1;
      results.modalQtyCommitAndAddNoOp = curItemsAfter === curItemsBefore;

      results.pmSaveProductNoThrow = (function () {
        try { window._pmSaveProduct({ preventDefault: function () {} }); return true; } catch (e) { return false; }
      })();

      results.wsEditNameNoThrow = (function () {
        if (orderId == null) return true;
        try { window._wsEditCustomerNamePrompt(orderId); return true; } catch (e) { return false; }
      })();

      // UI write-control marking (readonly-mode class + dimmed controls)
      _applyReadOnlyUI();
      const probe = document.createElement('div');
      probe.setAttribute('onclick', 'window._wsCreateNewOrder()');
      document.body.appendChild(probe);
      _applyReadOnlyUI();
      results.readonlyClassSet = document.body.classList.contains('readonly-mode');
      results.probeMarked = probe.classList.contains('readonly-write');
      results.readonlyControlsMarked = results.readonlyClassSet && results.probeMarked;
      probe.remove();
      document.querySelectorAll('.readonly-write').forEach(function (el) { el.classList.remove('readonly-write'); });

      // Restore real auth functions
      AuthService.isReadOnly = savedOrig.isReadOnly;
      AuthService.canWrite = savedOrig.canWrite;
      results.restoredCanWrite = AuthService.canWrite() === true;
      _applyReadOnlyUI();

      return JSON.stringify(results);
    })()`);
    const roo = JSON.parse(ro);
    const roChecks = {
      'DEMO matrix view-only (no manage/create perms)': roo.permMatrix && roo.permMatrix.noManageProducts && roo.permMatrix.noManageOrders && roo.permMatrix.noCreateOrders && roo.permMatrix.noManageInventory && roo.permMatrix.canViewProducts,
      'admin matrix keeps all write perms': roo.roleMatrices && roo.roleMatrices.adminWrites,
      'staff matrix unchanged (orders write, no product/inventory/users/settings manage)': roo.roleMatrices && roo.roleMatrices.staffMatrix && roo.roleMatrices.readOnlyOnlyDemo,
      'read-only flag honored (isReadOnly true, canWrite false)': roo.readOnly === true && roo.canWrite === true,
      'OrderManager.createOrder denied + no growth': roo.createOrder === true && roo.createOrderNoGrowth === true,
      'OrderManager.updateOrder denied': roo.updateOrderDenied === true,
      'OrderManager.addItem + _stepItemQty denied': roo.addItemDenied === true && roo.stepQtyDenied === true,
      'ProductService.createProduct / updateUnitPrice / saveProductsToDB denied': roo.productCreate === true && roo.productUnitPrice === true && roo.saveProductsToDBNoOp === true,
      'storage.saveNow denied + orders untouched': roo.storageSaveNow === true && roo.storageOrdersUntouched === true,
      'CategoryService / SupplierService creation denied': roo.categoryCreate === true && roo.supplierCreate === true,
      'InventoryAdjustmentService.setStock denied': roo.inventorySet === true,
      'ImportHistoryService write is a no-op': roo.importHistoryNoOp === true,
      'openNewOrder produces no new order': roo.openNewOrderNoGrowth === true,
      'workspace/order-selector/detail new-order entry points denied': roo.wsCreateNewOrderNoGrowth === true && roo.createOrderAndAddNoGrowth === true && roo.openNewOrderFromDetailNoGrowth === true,
      'Enter-to-add + product-save + edit-name entry points denied': roo.modalQtyCommitAndAddNoOp === true && roo.pmSaveProductNoThrow === true && roo.wsEditNameNoThrow === true,
      'readonly UI marking applied (class + dimmed controls)': roo.readonlyControlsMarked === true,
      'auth functions restored after test': roo.restoredCanWrite === true
    };
    Object.keys(roChecks).forEach(function (label) { check(label, roChecks[label] === true, ro); });
    check('no console errors during demo read-only regression', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' ; '));
    check('no page exceptions during demo read-only regression', exceptions.length === 0, 'exceptions=' + exceptions.length);

    console.log('\n===== 9. Store & membership data layer (Phase 1) =====');
    const p1 = await evaluate(`(function(){
      const results = {};

      results.storeServiceExists = typeof StoreService !== 'undefined';
      results.membershipServiceExists = typeof MembershipService !== 'undefined';

      // Schema factories produce ADR-compliant shapes
      results.schemaFactories = (function(){
        const s = Schema.Store({ id: 's1', code: 'ABC-DEFG', name: 'T' });
        const m = Schema.StoreMembership({ id: 'm1', storeId: 's1', uid: 'u1' });
        const u = Schema.User({ id: 'u1', email: 'a@b.com', name: 'N' });
        const ok = s.id === 's1' && s.code === 'ABC-DEFG' && s.primaryOwnerUid === null &&
          m.storeId === 's1' && m.uid === 'u1' && m.role === 'staff' && m.isActive === true &&
          u.role === undefined && u.storeId === undefined && u.permissions === undefined;
        const roles = JSON.stringify(Schema.STORE_ROLES) === JSON.stringify(['owner', 'admin', 'staff']);
        return ok && roles;
      })();

      // Default store is seeded at boot with a valid PPP-XXXX code
      const store = StoreService.getStore(StoreService.DEFAULT_STORE_ID);
      results.storeSeeded = !!store && !!store.id && !!store.code;
      results.storeCodeFormat = !!store && /^[A-Z]{0,3}-[A-Z2-9]{4}$/.test(store.code);
      results.storeCodeReserved = !!store && !!DBAdapter.read('store_codes', store.code);

      // Code generation format
      const gen = StoreService.generateStoreCode('ABC');
      results.generatedCodeFormat = /^[A-Z]{0,3}-[A-Z2-9]{4}$/.test(gen);

      // Membership CRUD + last-owner protection (ADR-001 §5)
      const storeA = 'p1_store_a';
      const storeB = 'p1_store_b';
      MembershipService.removeMembership(storeA, 'u_a1');
      MembershipService.removeMembership(storeA, 'u_a2');

      results.ownerCreated = (function(){
        const m = MembershipService.ensureMembership(storeA, 'u_a1', MembershipService.ROLES.OWNER);
        return m && m.role === MembershipService.ROLES.OWNER;
      })();
      results.staffCreated = (function(){
        const m = MembershipService.ensureMembership(storeA, 'u_a2', MembershipService.ROLES.STAFF);
        return m && m.role === MembershipService.ROLES.STAFF;
      })();
      results.ownerCount = MembershipService.getOwnerCount(storeA) === 1;
      results.activeRole = MembershipService.getActiveRole(storeA, 'u_a2') === MembershipService.ROLES.STAFF;
      results.isOwnerTrue = MembershipService.isOwner(storeA, 'u_a1') === true;
      results.isOwnerFalse = MembershipService.isOwner(storeA, 'u_a2') === false;

      // Last owner cannot be demoted or removed
      results.lastOwnerDemoteBlocked = MembershipService.setRole(storeA, 'u_a1', MembershipService.ROLES.STAFF) === false;
      results.lastOwnerRemoveBlocked = MembershipService.removeMembership(storeA, 'u_a1') === false;
      results.lastOwnerRoleIntact = MembershipService.getActiveRole(storeA, 'u_a1') === MembershipService.ROLES.OWNER;

      // With a second owner, demotion is allowed
      MembershipService.ensureMembership(storeB, 'u_b1', MembershipService.ROLES.OWNER);
      results.soleOwnerBlocked = MembershipService.setRole(storeB, 'u_b1', MembershipService.ROLES.STAFF) === false;
      MembershipService.ensureMembership(storeB, 'u_b2', MembershipService.ROLES.OWNER);
      results.demoteWithSecondOwner = MembershipService.setRole(storeB, 'u_b1', MembershipService.ROLES.STAFF) === true;

      // Membership list helpers
      results.storeMemberships = MembershipService.getMembershipsForStore(storeB).length >= 2;
      results.userMemberships = MembershipService.getMembershipsForUser('u_b2').length >= 1;

      return JSON.stringify(results);
    })()`);
    const p1o = JSON.parse(p1);
    const p1Checks = {
      'store + membership services present': p1o.storeServiceExists === true && p1o.membershipServiceExists === true,
      'schema factories ADR-compliant (Store/StoreMembership/User identity-only)': p1o.schemaFactories === true,
      'default store seeded at boot with PPP-XXXX code': p1o.storeSeeded === true && p1o.storeCodeFormat === true && p1o.storeCodeReserved === true,
      'store code generator emits PPP-XXXX format': p1o.generatedCodeFormat === true,
      'membership create + role read (owner/staff)': p1o.ownerCreated === true && p1o.staffCreated === true && p1o.ownerCount === true && p1o.activeRole === true,
      'isOwner reflects membership role': p1o.isOwnerTrue === true && p1o.isOwnerFalse === true,
      'last-owner protection blocks demote + remove': p1o.lastOwnerDemoteBlocked === true && p1o.lastOwnerRemoveBlocked === true && p1o.lastOwnerRoleIntact === true,
      'second owner permits demotion': p1o.soleOwnerBlocked === true && p1o.demoteWithSecondOwner === true,
      'membership list helpers work': p1o.storeMemberships === true && p1o.userMemberships === true
    };
    Object.keys(p1Checks).forEach(function (label) { check(label, p1Checks[label] === true, p1); });

    console.log('\n===== 10. Auth facade role model (Phase 2) =====');
    const p2 = await evaluate(`(function(){
      const results = {};
      const A = AuthService.ROLE_PERMISSIONS[AuthService.ROLES.ADMIN] || [];
      const O = AuthService.ROLE_PERMISSIONS[AuthService.ROLES.OWNER] || [];

      results.ownerRole = AuthService.ROLES.OWNER === 'owner';
      results.ownerSuperset = O.indexOf('products:manage') !== -1 && O.indexOf('inventory:manage') !== -1 &&
        O.indexOf('users:manage') !== -1 && O.indexOf('settings:manage') !== -1;
      results.ownerCoversAdmin = A.every(function (perm) { return O.indexOf(perm) !== -1; });
      results.ownerStoreManageDormant = O.indexOf('store:manage') !== -1;
      results.ownerAssignmentBlocked = AuthService.setUserRole('u_x', 'owner') === false;
      results.legacyRolesUnchanged = AuthService.ROLES.ADMIN === 'admin' && AuthService.ROLES.STAFF === 'staff' && AuthService.ROLES.DEMO === 'demo';
      results.legacyMatrixUnchanged = (function(){
        const S = AuthService.ROLE_PERMISSIONS[AuthService.ROLES.STAFF] || [];
        const D = AuthService.ROLE_PERMISSIONS[AuthService.ROLES.DEMO] || [];
        return S.indexOf('orders:create') !== -1 && S.indexOf('products:manage') === -1 &&
          D.indexOf('products:view') !== -1 && D.indexOf('products:manage') === -1;
      })();
      return JSON.stringify(results);
    })()`);
    const p2o = JSON.parse(p2);
    const p2Checks = {
      'OWNER role added to permission model': p2o.ownerRole === true,
      'OWNER permissions superset of ADMIN': p2o.ownerSuperset === true && p2o.ownerCoversAdmin === true,
      'store:manage is dormant (model only, no UI)': p2o.ownerStoreManageDormant === true,
      'OWNER assignment dormant (setUserRole blocked)': p2o.ownerAssignmentBlocked === true,
      'ADMIN/STAFF/DEMO roles + matrices unchanged': p2o.legacyRolesUnchanged === true && p2o.legacyMatrixUnchanged === true
    };
    Object.keys(p2Checks).forEach(function (label) { check(label, p2Checks[label] === true, p2); });

    console.log('\n===== 11. Onboarding routing (Phase 3) =====');
    const p3 = await evaluate(`(function(){
      const results = {};
      const onboardingScreen = document.getElementById('onboardingScreen');
      const selectorScreen = document.getElementById('storeSelectorScreen');
      const mainContent = document.querySelector('.main-content');

      const fakeUser = { uid: 'e2e_onboard_user', email: 'e2e_onboard@test.com', role: 'staff' };

      // clean state for the routing user
      MembershipService.getMembershipsForUser(fakeUser.uid).forEach(function (m) {
        MembershipService.removeMembership(m.storeId, fakeUser.uid);
      });

      // 0 memberships → onboarding
      _onAuthStateChanged(fakeUser);
      results.onboarding0 = onboardingScreen.style.display === 'flex' && mainContent.style.display === 'none';

      // 1 membership → auto-enter that store
      MembershipService.ensureMembership(StoreService.DEFAULT_STORE_ID, fakeUser.uid, MembershipService.ROLES.STAFF);
      _onAuthStateChanged(fakeUser);
      results.enter1 = mainContent.style.display !== 'none' && onboardingScreen.style.display === 'none' &&
        window._getActiveStoreId() === StoreService.DEFAULT_STORE_ID;

      // >1 memberships → store selector placeholder
      const s2 = StoreService.createStore({ name: 'Second Store', ownerUid: fakeUser.uid });
      _onAuthStateChanged(fakeUser);
      results.selectorN = selectorScreen.style.display === 'flex' && mainContent.style.display === 'none';
      results.selectorList2 = document.getElementById('storeSelectorList').children.length >= 2;

      // demo always bypasses onboarding/selector
      const origIsDemo = AuthService.isDemo;
      AuthService.isDemo = function () { return true; };
      _onAuthStateChanged(fakeUser);
      results.demoBypass = mainContent.style.display !== 'none' && onboardingScreen.style.display === 'none' && selectorScreen.style.display === 'none';
      AuthService.isDemo = origIsDemo;

      // legacy user (profile but no membership) migrates into default store
      const legacyUser = { uid: 'e2e_legacy_user', email: 'e2e_legacy@test.com', role: 'staff' };
      MembershipService.getMembershipsForUser(legacyUser.uid).forEach(function (m) {
        MembershipService.removeMembership(m.storeId, legacyUser.uid);
      });
      const origProfiles = AuthService.getAllProfiles() || {};
      localStorage.setItem('storepilot_user_profiles', JSON.stringify(Object.assign({}, origProfiles, { 'e2e_legacy_user': { role: 'staff' } })));
      _onAuthStateChanged(legacyUser);
      const migrated = MembershipService.getMembership(StoreService.DEFAULT_STORE_ID, legacyUser.uid);
      results.legacyMigrate = mainContent.style.display !== 'none' && !!migrated && migrated.role === MembershipService.ROLES.STAFF;
      localStorage.setItem('storepilot_user_profiles', JSON.stringify(origProfiles));

      // cleanup test memberships (best effort)
      MembershipService.removeMembership(StoreService.DEFAULT_STORE_ID, fakeUser.uid);
      MembershipService.removeMembership(StoreService.DEFAULT_STORE_ID, legacyUser.uid);

      return JSON.stringify(results);
    })()`);
    const p3o = JSON.parse(p3);
    const p3Checks = {
      '0 memberships → onboarding screen': p3o.onboarding0 === true,
      '1 membership → auto-enter store (activeStore set)': p3o.enter1 === true,
      '>1 memberships → store selector placeholder': p3o.selectorN === true && p3o.selectorList2 === true,
      'demo always bypasses onboarding/selector': p3o.demoBypass === true,
      'legacy users migrate into default store without losing access': p3o.legacyMigrate === true
    };
    Object.keys(p3Checks).forEach(function (label) { check(label, p3Checks[label] === true, p3); });

    console.log('\n===== SUMMARY =====');
    console.log('failures:', failures.length ? failures.join(' ; ') : 'NONE');
    console.log('console errors:', consoleErrors.length ? consoleErrors.slice(0, 5).join(' | ') : 'NONE');
    return failures.length ? 1 : 0;
  } finally {
    chrome.kill();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* best effort */ }
  }
}

main().then(code => process.exit(code)).catch(e => { console.error('FATAL', e); process.exit(1); });
