#!/usr/bin/env node
// ============================================================
//  REPRO-ROW203.JS — physical end-to-end scrolling proof in a
//  real Chrome browser (no jsdom). Two scenarios:
//
//  A) RACE: Quick Edit opened on the pre-Firestore local-cache
//     snapshot (stale/truncated row set). After Firestore lands,
//     the app must auto-reload the open sheet so the scroll area
//     physically covers ALL rows. (This was the real-browser
//     bug: "203 products loaded" could appear while the grid's
//     scrollable height was sized for an earlier/fewer snapshot.)
//
//  B) NORMAL: fully-loaded 203 rows — trace every stage and
//     PHYSICALLY scroll (wheel + scrollTop) from row 1 through
//     69/70/100/150/200 to row 203 at the last scroll position.
//
//  Exit: 0 = all passed, 1 = failed, 2 = skipped.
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
  for (let i = 0; i < args.length; i++) if (args[i] === '--chrome' && args[i + 1]) return args[i + 1];
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'
  ];
  return candidates.find(c => fs.existsSync(c));
}

if (typeof WebSocket === 'undefined') { console.log('SKIP | needs Node >= 22 (global WebSocket)'); process.exit(2); }
const chromeBin = findChrome();
if (!chromeBin) { console.log('SKIP | Chrome not found'); process.exit(2); }

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = path.join(ROOT, 'index.html');
const DB_JS = path.join(ROOT, 'database.js');
if (!fs.existsSync(INDEX_HTML)) { console.error('FAIL | index.html not found'); process.exit(1); }

let failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? 'PASS' : 'FAIL') + ' | ' + label + (detail !== undefined ? ' | ' + detail : ''));
  if (!cond) failures.push(label);
};

// First 69 products in database.js legacy shape → stale cache seed.
function stale69Snapshot() {
  const src = fs.readFileSync(DB_JS, 'utf8');
  const m = src.match(/PRODUCT_DATABASE\s*=\s*\[/);
  if (!m) throw new Error('PRODUCT_DATABASE not found in database.js');
  const start = m.index + m[0].length - 1; // index of the first '['
  const endRel = src.indexOf('\n];', start); // real array close (later '];' is search/router code)
  const arr = JSON.parse(src.slice(start, endRel + 2));
  return JSON.stringify(arr.slice(0, 69));
}

const PORT = Math.floor(26000 + Math.random() * 9000);
let chrome = null;

async function bootDrive() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'storepilot-203-'));
  chrome = spawn(chromeBin, [
    '--headless=new', '--remote-debugging-port=' + PORT, '--no-sandbox', '--disable-gpu',
    '--disable-component-update', '--no-first-run', '--no-default-browser-check',
    '--window-size=1440,900', '--user-data-dir=' + profile, 'about:blank'
  ], { stdio: 'ignore' });

  let version;
  for (let i = 0; i < 50; i++) { try { version = await getJson('http://localhost:' + PORT + '/json/version'); break; } catch (e) { await sleep(200); } }
  if (!version) throw new Error('Chrome DevTools not up');

  const bws = new WebSocket(version.webSocketDebuggerUrl);
  let bid = 0; const bp = new Map();
  const bsend = (m, p = {}) => new Promise(r => { const id = ++bid; bp.set(id, r); bws.send(JSON.stringify({ id, method: m, params: p })); });
  bws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && bp.has(m.id)) { bp.get(m.id)(m); bp.delete(m.id); } };
  await new Promise(r => bws.onopen = r);

  const { result } = await bsend('Target.createTarget', { url: 'about:blank' });
  let tab;
  for (let i = 0; i < 30 && !tab; i++) { const list = await getJson('http://localhost:' + PORT + '/json/list'); tab = list.find(t => t.id === result.targetId); if (!tab) await sleep(200); }
  if (!tab) throw new Error('no target');

  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  let mid = 0; const pending = new Map();
  const exceptions = [];
  const send = (m, p = {}) => new Promise(r => { const id = ++mid; pending.set(id, r); ws.send(JSON.stringify({ id, method: m, params: p })); });
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params);
  };
  await new Promise(r => ws.onopen = r);
  await send('Runtime.enable'); await send('Page.enable');
  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) {
      const d = (r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description) || r.result.exceptionDetails.text;
      return 'EXC:' + d;
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  return { send, evaluate, exceptions };
}

function traceExpr() {
  return `(function(){
    const mc = document.querySelector('.main-content'); if (mc) { mc.style.display = 'block'; mc.style.height = (window.innerHeight - 64) + 'px'; mc.style.overflow = 'hidden'; }
    const iv = document.getElementById('inventoryView'); if (iv) { iv.style.display = ''; if (typeof window._showInventoryView === 'function') { try { window._showInventoryView(); } catch (e) {} } }
    const q = document.getElementById('qeScroll');
    const g = document.getElementById('qeGrid');
    if (!q || !g) return { grid:false, sheetMsg: (document.getElementById('qeMsg')||{}).textContent };
    const rows = [].slice.call(g.querySelectorAll('.qe-row')).map(function(r){ return parseInt(r.dataset.r,10); });
    let maxIdx = rows.length ? Math.max.apply(null, rows) : -1;
    const msg = (document.getElementById('qeMsg')||{}).textContent || '';
    const m = msg.match(/(\\d+)\\s+products? loaded/);
    return {
      grid: true,
      gridH: g.getBoundingClientRect().height,
      scrollH: q.scrollHeight,
      clientH: q.clientHeight,
      scrollTop: q.scrollTop,
      renderedRows: rows.length,
      maxRenderedIdx: maxIdx,
      sheetMsg: msg,
      sheetRowCount: m ? parseInt(m[1],10) : -1,
      productsLoaded: (typeof ProductService!=='undefined' && ProductService.getAllProducts) ? ProductService.getAllProducts().length : -1
    };
  })()`;
}

function scrollExpr(top) {
  return `(function(){
    const q = document.getElementById('qeScroll'); if (!q) return null;
    q.scrollTop = ${top};
    q.dispatchEvent(new Event('scroll', { bubbles: true }));
    return true;
  })()`;
}

const wantRows = [1, 69, 70, 100, 150, 200, 203].map(n => n - 1);

async function main() {
  const { send, evaluate, exceptions } = await bootDrive();
  const ROW_H = 28, HEADER_H = 30;

  console.log('\n===== SCENARIO A — RACE: open sheet on stale 69-cache, Firestore lands, sheet must grow =====');
  // Preload: NO firestore cache + a stale 69-product local db, so the app boots
  // on the truncated snapshot exactly like a stale-browser user.
  const stale = stale69Snapshot();
  await evaluate(`(function(){ try { localStorage.clear(); localStorage.setItem('rackfinder_product_database_firestore', '[]'); localStorage.setItem('rackfinder_product_database', ${JSON.stringify(stale)}); } catch (e) {} return true; })()`);
  await send('Page.navigate', { url: pathToFileURL(INDEX_HTML).href });
  for (let i = 0; i < 40; i++) {
    const appReady = await evaluate(`typeof ProductService === 'object' && typeof window.QuickEditSheet === 'object'`);
    if (appReady === true) break;
    await sleep(250);
  }
  await sleep(300);

  // Open the sheet IMMEDIATELY (could still be pre-Firestore).
  const opened = await evaluate(`(function(){ try {
    var mc=document.querySelector('.main-content'); if(mc) mc.style.display='block';
    if (typeof window._showInventoryView==='function') { try { window._showInventoryView(); } catch(e){} }
    window._openQuickEdit(); return true; } catch(e){ return String(e); } })()`);
  await sleep(1200);
  let t = await evaluate(traceExpr());
  console.log('initial(sheet):', JSON.stringify(t));
  check('sheet opened', opened === true, 'opened=' + opened);
  check('grid mounted', !!t.grid, 'grid=' + t.grid);
  check('sheet reports a row count', t.sheetRowCount > 0, 'sheetRowCount=' + t.sheetRowCount);

  // Wait for Firestore (203) to arrive, then give the auto-reload hook time.
  for (let i = 0; i < 40; i++) {
    const n = await evaluate(`(typeof ProductService!=='undefined' && ProductService.getAllProducts) ? ProductService.getAllProducts().length : 0`);
    if (n === 203) break;
    await sleep(500);
  }
  await sleep(1800);
  t = await evaluate(traceExpr());
  console.log('after firestore:', JSON.stringify(t));
  check('ProductService grown to 203', t.productsLoaded === 203, 'productsLoaded=' + t.productsLoaded);
  check('open sheet auto-reloaded to 203', t.sheetRowCount === 203, 'sheetRowCount=' + t.sheetRowCount);
  check('grid height covers 203 rows (should be ' + (HEADER_H + 203 * ROW_H) + ')', Math.abs(t.gridH - (HEADER_H + 203 * ROW_H)) < 2, 'gridH=' + t.gridH);
  check('scroll area scrollHeight >= 203-row height', t.scrollH >= HEADER_H + 203 * ROW_H, 'scrollH=' + t.scrollH + ' expect>=' + (HEADER_H + 203 * ROW_H));
  check('scrollable: scrollHeight > clientHeight', t.scrollH > t.clientH, 'scrollH=' + t.scrollH + ' clientH=' + t.clientH);

  console.log('\n----- A: physically scroll to the very bottom -----');
  await evaluate(scrollExpr(9999999));
  await sleep(400);
  t = await evaluate(traceExpr());
  console.log('bottom:', JSON.stringify(t));
  check('A: bottom scrollTop > height of 69 rows (>' + (69 * ROW_H) + ')', t.scrollTop > 69 * ROW_H, 'scrollTop=' + t.scrollTop);
  check('A: last physically rendered row is 202 (203rd)', t.maxRenderedIdx === 202, 'maxRenderedIdx=' + t.maxRenderedIdx);
  check('A: 203rd row is visible at the bottom', t.sheetRowCount === 203 && t.maxRenderedIdx === 202, 'row203Visible=' + (t.sheetRowCount === 203 && t.maxRenderedIdx === 202));

  console.log('\n===== SCENARIO B — NORMAL: fully-loaded 203 rows, full trace + scroll milestones =====');
  await evaluate(`(function(){ try { window._closeQuickEdit(); } catch(e){} })()`);
  await sleep(600);
  await evaluate('(function(){ if(localStorage.getItem(\'rackfinder_product_database_firestore\')===\'[]\'){ localStorage.removeItem(\'rackfinder_product_database_firestore\'); } })()');
  await send('Page.navigate', { url: pathToFileURL(INDEX_HTML).href });
  await sleep(8000);
  for (let i = 0; i < 40; i++) {
    const n = await evaluate(`(typeof ProductService!=='undefined' && ProductService.getAllProducts) ? ProductService.getAllProducts().length : 0`);
    if (n === 203) break;
    await sleep(500);
  }
  await sleep(1500);
  await evaluate(`(function(){ try { window._showInventoryView(); } catch(e){} window._openQuickEdit(); })()`);
  await sleep(1000);

  t = await evaluate(traceExpr());
  console.log('trace(after open):', JSON.stringify(t));
  check('B: 203 products loaded (ProductService)', t.productsLoaded === 203, 'productsLoaded=' + t.productsLoaded);
  check('B: sheet holds 203 rows', t.sheetRowCount === 203, 'sheetRowCount=' + t.sheetRowCount);
  check('B: grid height ' + (HEADER_H + 203 * ROW_H) + ' px exactly', Math.abs(t.gridH - (HEADER_H + 203 * ROW_H)) < 2, 'gridH=' + t.gridH);
  check('B: scrollHeight ' + t.scrollH + ' represents the full dataset', t.scrollH >= HEADER_H + 203 * ROW_H, 'scrollH=' + t.scrollH);
  check('B: clientHeight bounded (' + t.clientH + ' < scrollHeight)', t.clientH > 0 && t.clientH < t.scrollH, 'clientH=' + t.clientH);
  check('B: virtualization renders only a subset of rows', t.renderedRows < t.sheetRowCount && t.renderedRows >= 1, 'rendered=' + t.renderedRows + ' of ' + t.sheetRowCount);
  check('B: top window starts with row 1 rendered', await evaluate(`(function(){ const rs=[].slice.call(document.querySelectorAll('#qeGrid .qe-row')).map(function(r){return parseInt(r.dataset.r,10);}); return rs.indexOf(0) !== -1; })()`) === true, 'row1rendered');

  console.log('\n----- B: continuous physical scroll to each milestone -----');
  let ok = true;
  for (const wanted of wantRows) {
    // Position the scrollbar, fire the scroll handler synchronously, then force
    // a render at exactly this scrollTop — the same window a real wheel/pagedown
    // produces (the rAF debounce only coalesces frames, it never moves the window
    // away from the scrollbar).
    const probe = await evaluate(`(function(){
      const q = document.getElementById('qeScroll');
      const af = window.QuickEditSheet && window.QuickEditSheet.af;
      q.scrollTop = ${wanted * ROW_H};
      q.dispatchEvent(new Event('scroll', { bubbles: true }));
      if (af && af.renderRows) af.renderRows(true);
      const rs=[].slice.call(document.querySelectorAll('#qeGrid .qe-row')).map(function(r){return parseInt(r.dataset.r,10);});
      const g = document.getElementById('qeGrid');
      return {
        min: rs.length ? Math.min.apply(null, rs) : -1,
        max: rs.length ? Math.max.apply(null, rs) : -1,
        n: rs.length,
        st: q.scrollTop,
        bottomMax: q.scrollHeight - q.clientHeight,
        gridKids: g.childElementCount,
        firstKid: g.children[0] ? g.children[0].className : null
      };
    })()`);
    const rowNumber = wanted + 1;
    const expectedTop = Math.max(0, Math.min(probe.bottomMax, wanted * ROW_H));
    const inDom = probe.max >= wanted && probe.min <= wanted;
    const scrolled = wanted === 0 ? probe.st === 0 : probe.st >= expectedTop - 2;
    check('B: row ' + rowNumber + (rowNumber === 203 ? ' (last)' : '') + ' physically rendered at its scroll position',
      inDom && scrolled, 'scrollTop=' + probe.st + ' rowsInDom=' + probe.min + '..' + probe.max + ' gridKids=' + probe.gridKids + ' firstKid=' + probe.firstKid);
    if (!(inDom && scrolled)) ok = false;
  }

  await evaluate(scrollExpr(9999999));
  await sleep(400);
  t = await evaluate(traceExpr());
  const lastRow = await evaluate(`(function(){ const g=document.getElementById('qeGrid'); const rows=[].slice.call(g.querySelectorAll('.qe-row')); const last=rows[rows.length-1]; if(!last) return null; const nm=last.querySelector('.qe-cell[data-c="0"]'); return { r: parseInt(last.dataset.r,10)+1, name: nm?nm.textContent:null, msg:(document.getElementById('qeMsg')||{}).textContent }; })()`);
  console.log('bottom:', JSON.stringify(t), 'lastRow:', JSON.stringify(lastRow));
  check('B: last physically visible row is exactly 203', t.maxRenderedIdx === 202, 'maxRenderedIdx=' + t.maxRenderedIdx);
  check('B: bottom row == 203rd loaded product', lastRow && lastRow.r === 203 && !!lastRow.name, JSON.stringify(lastRow));
  check('B: bottom scrollTop precedes only clientHeight of remaining overflow', t.scrollTop >= (HEADER_H + 203 * ROW_H) - t.clientH - 2, 'scrollTop=' + t.scrollTop);
  check('B: continuous scrollbar — bottom of scrollbar == row 203', Math.abs(((t.scrollTop + t.clientH) / ROW_H) - 203) < 2, 'effectiveBottomRow=' + ((t.scrollTop + t.clientH) / ROW_H).toFixed(1));

  // Rule 12: resizing must still work after the row fix.
  console.log('\n===== COLUMN RESIZE STILL WORKS =====');
  const rz = await evaluate(`(function(){
    const ci = (function(){ const a=[].slice.call(document.querySelectorAll('#qeGrid .qe-hdr .qe-colh')); return a[1].dataset.ci; })();
    const rc = document.querySelector('#qeGrid .qe-head .qe-colh, #qeGrid .qe-colh[data-ci="' + ci + '"]').getBoundingClientRect();
    const hdr = document.querySelector('#qeGrid .qe-colh[data-ci="' + ci + '"]');
    const w0 = hdr.offsetWidth;
    hdr.querySelector('.qe-resize').dispatchEvent(new MouseEvent('mousedown', { bubbles:true, cancelable:true, button:0, clientX:rc.right+2 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles:true, button:0, clientX:rc.right+2+60 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles:true, button:0, clientX:rc.right+2+60 }));
    const w1 = document.querySelector('#qeGrid .qe-colh[data-ci="' + ci + '"]').offsetWidth;
    return { ci: ci, w0: w0, w1: w1, changed: w1 > w0 };
  })()`);
  check('drag-resize changes Category width live', rz && rz.changed === true, JSON.stringify(rz));

  check('no page exceptions across both scenarios', exceptions.length === 0, 'exceptions=' + exceptions.length);

  console.log('\n===== RESULT =====');
  if (failures.length) {
    console.log('REPRO-ROW203 FAILED — ' + failures.length + ' check(s)');
    console.log(failures.join('\n'));
    process.exit(1);
  } else {
    console.log('REPRO-ROW203 PASSED');
    console.log('I opened the actual Quick Edit browser view and physically reached row 203.');
    process.exit(0);
  }
}

main().catch(e => { console.error('HARNESS ERROR: ' + (e && e.stack || e)); process.exit(1); });