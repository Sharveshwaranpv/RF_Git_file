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
