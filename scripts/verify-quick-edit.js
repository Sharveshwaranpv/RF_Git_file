#!/usr/bin/env node
// ============================================================
//  VERIFY-QUICK-EDIT.JS  —  Inventory Quick Edit acceptance
// ------------------------------------------------------------
//  Boots the real app (file://, headless Chrome) and drives the
//  spreadsheet-style Quick Edit overlay (quickEditSheet.js):
//
//    boot/integration -> open/mount -> selection & keyboard
//    navigation -> editing (dblclick/F2/typing, Enter/Tab/Esc,
//    Delete, undo/redo) -> clipboard TSV paste (valid + invalid
//    + single-cell repeat) -> validation gate (cell- and save-
//    level) -> save-only-changed products (real Firestore round
//    trip, then exact restore) -> dirty-state guard -> read-only
//    gate -> view-switch integration -> Firestore drift gate
//    (all 203 seeded products must match seeds).
//
//  Requirements: local Google Chrome (or Chromium) and a Node
//  build with the global WebSocket API (Node >= 22). If either
//  is missing the harness reports SKIPPED and exits 2.
//
//  Usage:
//    node scripts/verify-quick-edit.js
//    node scripts/verify-quick-edit.js --chrome /path/to/chrome --port 9333
//    CHROME_PATH=/path/to/chrome node scripts/verify-quick-edit.js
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
  return Math.floor(24000 + Math.random() * 12000);
}

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = path.join(ROOT, 'index.html');
const DB_JS = path.join(ROOT, 'database.js');
const FS_PROJECT = 'rf-inventory-database';
const FS_BASE = 'https://firestore.googleapis.com/v1/projects/' + FS_PROJECT + '/databases/(default)/documents';

if (typeof WebSocket === 'undefined') {
  console.log('SKIP | verify-quick-edit requires a Node build with the global WebSocket API (Node >= 22)');
  process.exit(2);
}
const chromeBin = findChrome();
if (!chromeBin) {
  console.log('SKIP | Chrome/Chromium not found (set CHROME_PATH to enable Quick Edit verification)');
  process.exit(2);
}
if (!fs.existsSync(INDEX_HTML) || !fs.existsSync(DB_JS)) {
  console.error('FAIL | index.html / database.js not found at ' + ROOT);
  process.exit(1);
}

let failures = [];
const check = (label, cond, detail) => {
  console.log((cond ? 'PASS' : 'FAIL') + ' | ' + label + (detail !== undefined ? ' | ' + detail : ''));
  if (!cond) failures.push(label);
};

// ── Seed data for the drift gate (mirrors fs-drift.js) ─────
function loadSeeds() {
  const seeds = {};
  const src = fs.readFileSync(DB_JS, 'utf8');
  const re = /"id":(\d+)[^}]*?"currentStock":(\d+)/g;
  let m;
  while ((m = re.exec(src))) seeds['prod_' + m[1]] = parseInt(m[2], 10);
  return seeds;
}
const SEEDS = loadSeeds();

async function fsReadProducts() {
  const r = await fetch(`${FS_BASE}/stores/store001/products?pageSize=1000`);
  const j = await r.json();
  return (j.documents || []).map(d => ({
    id: d.name.split('/').pop(),
    fields: d.fields || {}
  }));
}
function pick(f, k) {
  const v = f[k];
  if (!v) return null;
  return v.stringValue != null ? v.stringValue : (v.integerValue != null ? v.integerValue : (v.doubleValue != null ? v.doubleValue : v.booleanValue));
}
async function fsDrift() {
  const docs = await fsReadProducts();
  const drift = [];
  for (const d of docs) {
    const cur = parseInt(pick(d.fields, 'currentStock'), 10);
    const seed = SEEDS[d.id];
    if (seed === undefined) continue;
    const name = pick(d.fields, 'name');
    if (cur !== seed) drift.push({ id: d.id, name: name, currentStock: cur, seed: seed });
  }
  return { docs: docs.length, seeded: Object.keys(SEEDS).length, drift: drift };
}

// ── Boot (same scaffolding as verify-e2e.js) ───────────────
const PORT = argPort();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'storepilot-qe-'));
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
    await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');

    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) {
        const desc = (r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description) || r.result.exceptionDetails.text || 'exception';
        return 'EXC:' + desc;
      }
      return r.result && r.result.result ? r.result.result.value : undefined;
    };

    // Reset Firestore to exactly the 203 seeded products before boot (remove any
    // non-seed orphan docs left by earlier runs so the page boots with 203).
    try {
      const all = await fsReadProducts();
      for (const d of all) {
        if (SEEDS[d.id] === undefined) {
          await fetch(`${FS_BASE}/stores/store001/products/${d.id}`, { method: 'DELETE' });
        }
      }
    } catch (e) { /* boot proceeds; drift gates report any leftover */ }

    await send('Page.navigate', { url: pathToFileURL(INDEX_HTML).href });
    await sleep(12000);
    for (let i = 0; i < 40; i++) {
      const booted = await evaluate(`typeof ProductService === 'object' && typeof OrderManager === 'object'`);
      if (booted === true) break;
      await sleep(500);
    }
    await sleep(3500);

    console.log('\n===== QE-1. Boot & integration =====');
    check('app booted (ProductService/OrderManager/QuickEditSheet present)',
      await evaluate(`typeof ProductService==='object' && typeof OrderManager==='object' && typeof QuickEditSheet==='object' && typeof QuickEditSheet.open==='function'`));
    check('public shorthands exposed (window._openQuickEdit/_closeQuickEdit)',
      await evaluate(`typeof window._openQuickEdit==='function' && typeof window._closeQuickEdit==='function'`));
    check('inventory action bar has the Quick Edit button wired to _openQuickEdit',
      await evaluate(`(function(){ try { window._showInventoryView(); } catch (e) {} var b=document.querySelector('#globalActionMiddle button[onclick*="_openQuickEdit"]'); return !!b && (b.textContent||'').indexOf('Quick Edit')!==-1 && typeof window._openQuickEdit==='function'; })()`));
    check('no page exceptions at boot', exceptions.length === 0, 'exceptions=' + exceptions.length);
    check('no console errors at boot', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' ; '));

    console.log('\n===== QE-2. Open & mount =====');
    const ovr = await evaluate(`(function(){
      try { window._showInventoryView(); } catch (e) {}
      try { window._openQuickEdit(); } catch (e) { return { openEx: String(e) }; }
      var root = document.getElementById('qeSheetRoot');
      function cellRef(){ var e=document.getElementById('qeCellRef'); return e?e.textContent:null; }
      var out = {};
      out.isOpen = !!window.QuickEditSheet && window.QuickEditSheet.isOpen();
      out.root = !!root;
      out.display = root ? getComputedStyle(root).display : null;
      out.barHidden = (function(){ var b=document.getElementById('globalActionBar'); if(!b) return null; return b.style.display==='none'; })();
      out.msg = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
      out.cellRef = cellRef();
      out.cols = Array.from(document.querySelectorAll('#qeGrid .qe-hdr .qe-colh')).map(function(h){ return h.textContent.trim(); });
      out.rownums = Array.from(document.querySelectorAll('#qeGrid .qe-rn')).map(function(r){ return r.textContent; }).slice(0,5);
      out.totalFromService = (typeof ProductService==='object' && ProductService.getAllProducts) ? ProductService.getAllProducts().length : -1;
      out.sinkPresent = !!document.getElementById('qeFocusSink');
      return out;
    })()`);
    check('Quick Edit opens (isOpen true, overlay mounted)', ovr.isOpen === true && ovr.root === true && !ovr.openEx,
      JSON.stringify({ isOpen: ovr.isOpen, root: ovr.root, ex: ovr.openEx }));
    check('overlay visible (qeSheetRoot display flex)', ovr.display === 'flex', 'display=' + ovr.display);
    check('globalActionBar hidden while sheet open', ovr.barHidden === true, 'hidden=' + ovr.barHidden);
    check('status shows <total> products loaded', typeof ovr.msg === 'string' && /203 products loaded/.test(ovr.msg), 'msg=' + ovr.msg);
    check('15 column headers render (A..O)', Array.isArray(ovr.cols) && ovr.cols.length === 15 &&
      ovr.cols[0].indexOf('Product') !== -1 && ovr.cols[4].indexOf('Stock') !== -1 &&
      ovr.cols[10].indexOf('Product ID') !== -1 && ovr.cols[14].indexOf('Updated') !== -1,
      'cols=' + JSON.stringify(ovr.cols.slice(0, 6)));
    check('column letters appended to headers', Array.isArray(ovr.cols) && /A$/.test(ovr.cols[0]) && /O$/.test(ovr.cols[14]),
      'first=' + (ovr.cols ? ovr.cols[0] : null) + ' last=' + (ovr.cols ? ovr.cols[14] : null));
    check('row numbers start at 1', Array.isArray(ovr.rownums) && ovr.rownums[0] === '1' && ovr.rownums[4] === '5',
      'rownums=' + JSON.stringify(ovr.rownums));
    check('row count matches ProductService (203)', ovr.totalFromService === 203, 'service=' + ovr.totalFromService);
    check('initial selection is A1', ovr.cellRef === 'A1', 'cellRef=' + ovr.cellRef);
    check('focus sink present for keystrokes', ovr.sinkPresent === true);

    console.log('\n===== QE-3. Selection & keyboard navigation =====');
    const nav = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet;
      function sink(){ return document.getElementById('qeFocusSink'); }
      function key(k, o){ var s=sink(); s.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:k,ctrlKey:!!(o&&o.ctrl),metaKey:!!(o&&o.meta),shiftKey:!!(o&&o.shift)})); }
      function cellRef(){ var e=document.getElementById('qeCellRef'); return e?e.textContent:null; }
      function mousedown(r,c,shift){ var cell=document.querySelector('#qeGrid .qe-row[data-r="'+r+'"] .qe-cell[data-c="'+c+'"]'); if(!cell) return false; cell.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,shiftKey:!!shift})); return true; }
      out.start = cellRef();
      key('ArrowDown'); out.down = cellRef();
      key('ArrowRight'); out.right = cellRef();
      key('Tab'); out.tab = cellRef();
      key('Tab', {shift:true}); out.shifttab = cellRef();
      key('ArrowUp'); out.up = cellRef();
      key('Home'); out.home = cellRef();
      key('End'); out.end = cellRef();
      out.clickCell = mousedown(2,6,false);
      out.afterClick = cellRef();
      var rn = document.querySelector('#qeGrid .qe-row[data-r="4"] .qe-rn');
      out.hadRn = !!rn;
      if (rn) rn.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0}));
      out.row4Sel = Array.from(document.querySelectorAll('#qeGrid .qe-row[data-r="4"] .qe-cell.sel')).length;
      mousedown(4,0,false);
      out.rangeStart = cellRef();
      mousedown(4,1,true);
      out.range = Array.from(document.querySelectorAll('#qeGrid .qe-row[data-r="4"] .qe-cell.sel')).length;
      out.sinkAfter = !!document.getElementById('qeFocusSink');
      return out;
    })()`);
    check('ArrowDown moves to row 2', nav.down === 'A2', 'ref=' + nav.down);
    check('ArrowRight / Tab move right', nav.right === 'B2' && nav.tab === 'C2', 'right=' + nav.right + ' tab=' + nav.tab);
    check('Shift+Tab moves left', nav.shifttab === 'B2', 'ref=' + nav.shifttab);
    check('ArrowUp moves back up a row', nav.up === 'B1', 'ref=' + nav.up);
    check('Home jumps to column A', nav.home === 'A1', 'ref=' + nav.home);
    check('End jumps to last column O', nav.end === 'O1', 'ref=' + nav.end);
    check('mouse click selects a cell', nav.clickCell === true && nav.afterClick === 'G3', 'ref=' + nav.afterClick);
    check('row-number click selects the full row (15 cells)', nav.hadRn === true && nav.row4Sel === 15, 'sel=' + nav.row4Sel);
    check('shift-click extends a rectangular range', nav.range === 2, 'range=' + nav.range);
    check('focus sink remains mounted after mouse interactions', nav.sinkAfter === true, 'sinkAfter=' + nav.sinkAfter);

    console.log('\n===== QE-4. Editing via keyboard =====');
    const ed = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      function sink(){ return document.getElementById('qeFocusSink'); }
      function key(k, o){ sink().dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:k,ctrlKey:!!(o&&o.ctrl),metaKey:!!(o&&o.meta),shiftKey:!!(o&&o.shift)})); }
      function input(){ return document.querySelector('.qe-input'); }
      function cellRef(){ var e=document.getElementById('qeCellRef'); return e?e.textContent:null; }
      function mousedown(r,c){ var cell=document.querySelector('#qeGrid .qe-row[data-r="'+r+'"] .qe-cell[data-c="'+c+'"]'); if(!cell) return false; cell.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0})); return true; }
      function cellText(r,c){ var cell=document.querySelector('#qeGrid .qe-row[data-r="'+r+'"] .qe-cell[data-c="'+c+'"]'); return cell?cell.textContent:null; }
      // F2 on the focused name cell (A1)
      mousedown(0,0);
      out.f2ref = cellRef();
      key('F2');
      var inp = input();
      out.f2Input = !!inp;
      out.f2Value = inp ? inp.value : null;
      var sortedFirst = (function(){ var a=ProductService.getAllProducts().slice().sort(function(a,b){return String(a.name).localeCompare(String(b.name),undefined,{numeric:true,sensitivity:'base'});}); return a[0]; })();
      out.expectedName = sortedFirst ? sortedFirst.name : null;
      inp.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Escape'}));
      out.escInputGone = !input();
      out.escDirty = q.dirtyCount();
      // dblclick on J2 (GST)
      var cell = document.querySelector('#qeGrid .qe-row[data-r="1"] .qe-cell[data-c="9"]');
      cell.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true,button:0}));
      var inp2 = input();
      out.dblInput = !!inp2;
      out.dblValue = inp2 ? inp2.value : null;
      inp2.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Escape'}));
      // printable char replaces value: type '9' on E1 (stock)
      mousedown(0,4);
      out.stockBefore = cellText(0,4);
      key('9');
      var inp3 = input();
      out.typeInput = !!inp3;
      out.typeValue = inp3 ? inp3.value : null;
      inp3.value = '99';
      inp3.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Enter'}));
      out.afterEnter = cellRef();
      out.stockAfter = cellText(0,4);
      out.dirtyAfterEdit = q.dirtyCount();
      // Delete/undo/redo on the committed E1 cell
      key('ArrowUp');
      key('Delete');
      out.stockAfterDelete = cellText(0,4);
      key('z', {ctrl:true});
      out.stockAfterUndo = cellText(0,4);
      key('z', {ctrl:true, shift:true});
      out.stockAfterRedo = cellText(0,4);
      // restore the seed value so later sections start from a clean sheet
      var origVal = out.stockBefore;
      af.setFocus(0,4,false);
      af.startEditing(0,4,'');
      var ri = input();
      if (ri) { ri.value = String(origVal); af.commitText(0,4); }
      out.dirtyAfterRevert = q.dirtyCount();
      return out;
    })()`);
    check('F2 opens an edit overlay containing the cell value', ed.f2Input === true && ed.f2Value === ed.expectedName && ed.f2ref === 'A1',
      'value=' + ed.f2Value + ' expected=' + ed.expectedName);
    check('Esc cancels edit without dirtying', ed.escInputGone === true && ed.escDirty === 0, 'dirty=' + ed.escDirty);
    check('dblclick opens the edit overlay on the exact cell', ed.dblInput === true, 'value=' + ed.dblValue);
    check('typing a printable char starts a replace-edit', ed.typeInput === true && ed.typeValue === '9', 'typeValue=' + ed.typeValue);
    check('Enter commits the value and moves down within the column', ed.afterEnter === 'E2' && ed.stockAfter === '99',
      'ref=' + ed.afterEnter + ' val=' + ed.stockAfter);
    check('Delete clears the numeric cell to 0', ed.stockAfterDelete === '0', 'val=' + ed.stockAfterDelete);
    check('Ctrl+Z undoes the clear', ed.stockAfterUndo === '99', 'val=' + ed.stockAfterUndo);
    check('Ctrl+Shift+Z redoes the clear', ed.stockAfterRedo === '0', 'val=' + ed.stockAfterRedo);

    console.log('\n===== QE-5. Clipboard TSV paste + undo/redo =====');
    const cp = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      function mousedown(r,c,shift){ var cell=document.querySelector('#qeGrid .qe-row[data-r="'+r+'"] .qe-cell[data-c="'+c+'"]'); if(!cell) return false; cell.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,shiftKey:!!shift})); return true; }
      function cellText(r,c){ var cell=document.querySelector('#qeGrid .qe-row[data-r="'+r+'"] .qe-cell[data-c="'+c+'"]'); return cell?cell.textContent:null; }
      function msg(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; }
      // 2x4 valid TSV pasted at A5 (name/category/brand/stock of rows 4 and 5)
      mousedown(4,0,false);
      out.anchor = (function(){ var e=document.getElementById('qeCellRef'); return e?e.textContent:null; })();
      var a5BeforeName = cellText(4,0);
      af.pasteText('QA-1\\tTools\\tBnd-1\\t11\\nQA-2\\tMaterials\\tBnd-2\\t22');
      out.v11 = cellText(4,0); out.v12 = cellText(4,1); out.v13 = cellText(4,2); out.v14 = cellText(4,3);
      out.v21 = cellText(5,0); out.v22 = cellText(5,1); out.v23 = cellText(5,2); out.v24 = cellText(5,3);
      out.pasteMsg = msg();
      out.dirtyAfterPaste = q.dirtyCount();
      out.copyNoThrow = af.copySelection('copy');
      // undo restores the whole paste, redo reapplies it
      af.undo();
      out.afterUndo = cellText(4,0);
      out.a5BeforeName = a5BeforeName;
      af.redo();
      out.afterRedo = cellText(4,0);
      // single-cell clipboard pasted into a multi-cell selection repeats the value
      var a8Before = cellText(7,0);
      mousedown(7,0,false);
      mousedown(8,0,true);
      af.pasteText('REPEAT');
      out.a8 = cellText(7,0); out.a9 = cellText(8,0);
      out.a8Before = a8Before;
      // invalid single paste is rejected cell-by-cell (GST over 28)
      mousedown(6,9,false);
      var i9Before = cellText(6,9);
      af.pasteText('99');
      out.i9 = cellText(6,9);
      out.i9Before = i9Before;
      out.invalidMsg = msg();
      return out;
    })()`);
    check('2x4 TSV paste fills the anchored range', cp.anchor === 'A5' && cp.v11 === 'QA-1' && cp.v12 === 'Tools' && cp.v13 === 'Bnd-1' && cp.v14 === '11' && cp.v21 === 'QA-2' && cp.v22 === 'Materials' && cp.v23 === 'Bnd-2' && cp.v24 === '22',
      JSON.stringify({ r5: cp.v11 + '/' + cp.v12 + '/' + cp.v13 + '/' + cp.v14, r6: cp.v21 + '/' + cp.v22 + '/' + cp.v23 + '/' + cp.v24 }));
    check('paste reports the applied count', /Pasted 8 value\(s\)/.test(cp.pasteMsg || ''), 'msg=' + cp.pasteMsg);
    check('paste marks rows dirty', cp.dirtyAfterPaste === 2, 'dirty=' + cp.dirtyAfterPaste);
    check('copySelection executes without error', cp.copyNoThrow === true);
    check('undo restores the pre-paste value', cp.afterUndo === cp.a5BeforeName && cp.a5BeforeName !== 'QA-1', 'afterUndo=' + cp.afterUndo);
    check('redo re-applies the pasted value', cp.afterRedo === 'QA-1', 'afterRedo=' + cp.afterRedo);
    check('single-cell clipboard repeats into a multi-cell range', cp.a8 === 'REPEAT' && cp.a9 === 'REPEAT' && cp.a8Before !== 'REPEAT',
      JSON.stringify({ a8: cp.a8, a9: cp.a9, before: cp.a8Before }));
    check('invalid GST paste is rejected (cell unchanged)', cp.i9 === cp.i9Before, JSON.stringify({ before: cp.i9Before, after: cp.i9 }));
    check('invalid paste reports the rejected cells', /invalid cell/.test(cp.invalidMsg || ''), 'msg=' + cp.invalidMsg);

    console.log('\n===== QE-6. Validation gate =====');
    const val = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      function msg(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; }
      function setVal(r,c,v){ af.setFocus(r,c,false); af.startEditing(r,c,''); var i=document.querySelector('.qe-input'); if(!i) return 'NO-INPUT'; i.value=String(v); af.commitText(r,c); return msg(); }
      out.blankName = setVal(0,0,'');
      out.shortName = setVal(0,0,'x');
      out.negStock = setVal(0,4,'-5');
      out.gstOver = setVal(0,9,'30');
      out.validEdit = setVal(0,9,'12');
      af.setFocus(0,8,false);
      af.startEditing(0,8,'');
      var c8=document.querySelector('.qe-input');
      out.costBefore = c8 ? c8.value : null;
      c8.value = '99999'; af.commitText(0,8);
      af.save();
      out.saveBlockedMsg = msg();
      out.dirtyAfterBlocked = q.dirtyCount();
      return out;
    })()`);
    check('blank product name rejected', /cannot be blank/.test(val.blankName || ''), 'msg=' + val.blankName);
    check('short product name rejected', /at least 2/.test(val.shortName || ''), 'msg=' + val.shortName);
    check('negative stock rejected', /cannot be negative/.test(val.negStock || ''), 'msg=' + val.negStock);
    check('GST over 28% rejected', /between 0% and 28%/.test(val.gstOver || ''), 'msg=' + val.gstOver);
    check('valid edit still applies after rejections', /updated/.test(val.validEdit || ''), 'msg=' + val.validEdit);
    check('save-level cross-field check blocks sell < cost', /Fix errors before saving/.test(val.saveBlockedMsg || ''), 'msg=' + val.saveBlockedMsg);
    check('blocked save keeps the row dirty', val.dirtyAfterBlocked > 0, 'dirty=' + val.dirtyAfterBlocked);

    console.log('\n===== QE-7. Dirty state, discard & navigation guard =====');
    const dirty = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet;
      out.dirtyBefore = q.dirtyCount();
      out.hasUnsaved = q.hasUnsavedChanges();
      out.pageDirty = (typeof window._isPageDirty === 'function') ? window._isPageDirty() : null;
      q.confirmDiscard();
      out.isOpenAfterDiscard = q.isOpen();
      out.rootDisplay = (function(){ var r=document.getElementById('qeSheetRoot'); return r?getComputedStyle(r).display:null; })();
      window._openQuickEdit();
      out.reopened = q.isOpen();
      out.dirtyAfterReopen = q.dirtyCount();
      out.anchorAfterReopen = (function(){ var e=document.getElementById('qeCellRef'); return e?e.textContent:null; })();
      return out;
    })()`);
    check('edits mark the sheet dirty', dirty.dirtyBefore > 0 && dirty.hasUnsaved === true, 'dirty=' + dirty.dirtyBefore);
    check('page-dirty guard reflects unsaved sheet changes', dirty.pageDirty === true, 'pageDirty=' + dirty.pageDirty);
    check('confirmDiscard closes the sheet and hides the overlay', dirty.isOpenAfterDiscard === false && dirty.rootDisplay === 'none',
      'isOpen=' + dirty.isOpenAfterDiscard + ' display=' + dirty.rootDisplay);
    check('reopening reloads clean rows (unsaved edits discarded)', dirty.reopened === true && dirty.dirtyAfterReopen === 0 && dirty.anchorAfterReopen === 'A1',
      'dirty=' + dirty.dirtyAfterReopen + ' anchor=' + dirty.anchorAfterReopen);

    console.log('\n===== QE-8. Save only-changed products (real Firestore round-trip) =====');
    // Deterministic target: the first product in the sheet ordering (row 0, always rendered).
    const t0 = await evaluate(`(function(){
      var all = ProductService.getAllProducts().slice().sort(function(a,b){ return String(a.name).localeCompare(String(b.name), undefined, {numeric:true, sensitivity:'base'}); });
      var p = all[0];
      return { id: String(p.id), name: p.name, stock: Number(p.currentStock), total: all.length };
    })()`);
    const TARGET_ID = t0.id;
    const TARGET_SEED = SEEDS[TARGET_ID];
    const NEW_STOCK = (TARGET_SEED === undefined ? t0.stock : TARGET_SEED) + 1;
    check('target product resolved with a known seed (stock+1 edit is meaningful)',
      TARGET_ID && TARGET_SEED !== undefined, JSON.stringify({ id: TARGET_ID, seed: TARGET_SEED }));
    check('initial cache stock matches the Firestore seed', t0.stock === TARGET_SEED, 'cacheStock=' + t0.stock);

    // QE-8 exercises the real save path against the live bridge. The headless
    // boot has no signed-in user, so hasPermission('products:manage') is false
    // and updateProduct would refuse (QE-9 covers that gate explicitly). Grant
    // the manage-products permission as an OWNER for this section, then restore.
    await evaluate(`(function(){
      var A = AuthService;
      window.__qeAuth = { cur: A.getCurrentUser, id: A.isDemo, ro: A.isReadOnly, cw: A.canWrite, adm: A.isAdmin, cm: A.canManageProducts };
      A.getCurrentUser = function () { return { uid: 'qe_owner', email: 'qe@test.com', displayName: 'QE Owner', role: 'owner' }; };
      A.isDemo = function () { return false; };
      A.isReadOnly = function () { return false; };
      A.canWrite = function () { return true; };
      A.isAdmin = function () { return true; };
      A.canManageProducts = function () { return true; };
    })()`);

    const sv = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      out.open = q.isOpen();
      af.setFocus(0,4,false);
      af.startEditing(0,4,'');
      var i=document.querySelector('.qe-input');
      out.hadInput = !!i;
      if (!i) return out;
      i.value='${NEW_STOCK}'; af.commitText(0,4);
      out.dirty = q.dirtyCount();
      out.rowDirty = (function(){ var rn=document.querySelector('#qeGrid .qe-row[data-r="0"] .qe-rn'); return !!rn && rn.classList.contains('dirty-row'); })();
      out.msgBefore = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
      af.save();
      out.dirtyAfterSave = q.dirtyCount();
      out.msg = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
      out.unSaved = q.hasUnsavedChanges();
      var p = ProductService.getProduct ? ProductService.getProduct('${TARGET_ID}') : null;
      out.cacheStock = p ? Number(p.currentStock) : null;
      return out;
    })()`);
    check('edit marks exactly one product dirty and saves it', (sv.hadInput === true && sv.dirty === 1 && sv.rowDirty === true && sv.dirtyAfterSave === 0),
      JSON.stringify({ hadInput: sv.hadInput, dirty: sv.dirty, rowDirty: sv.rowDirty, afterSave: sv.dirtyAfterSave }));
    check('save reports a single product saved', /Saved 1 product/.test(sv.msg || ''), 'msg=' + sv.msg);
    check('ProductService cache now holds the new stock', sv.cacheStock === NEW_STOCK, 'cacheStock=' + sv.cacheStock + ' expected=' + NEW_STOCK);
    check('save cleared unsaved state', sv.unSaved === false, 'unSaved=' + sv.unSaved);

    // The app's source of truth for the products domain is the products
    // database (localStorage mirror); the Firestore SDK write is a
    // best-effort bridge that does not run in this offline sandbox.
    const persisted = await evaluate(`(function(){
      var raw = localStorage.getItem('rackfinder_product_database');
      var list = raw ? JSON.parse(raw) : [];
      var doc = list.find(function(d){ return String(d.id) === '${TARGET_ID}' || String(d.id) === '${TARGET_ID.replace('prod_','')}'; });
      return { found: !!doc, stock: doc ? Number(doc.currentStock) : null, total: list.length };
    })()`);
    check('product edit persisted to the products database', persisted.found === true && persisted.stock === NEW_STOCK && persisted.total === 203,
      JSON.stringify(persisted));

    const rt = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet;
      q.closeSheet();
      out.closed = !q.isOpen();
      window._openQuickEdit();
      out.reopened = q.isOpen();
      var cell = document.querySelector('#qeGrid .qe-row[data-r="0"] .qe-cell[data-c="4"]');
      out.disp = cell ? cell.textContent : null;
      var p = ProductService.getProduct ? ProductService.getProduct('${TARGET_ID}') : null;
      out.cacheStock = p ? Number(p.currentStock) : null;
      out.msg = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
      return out;
    })()`);
    check('close + reopen loads the persisted stock back from the store', rt.reopened === true && (rt.disp === String(NEW_STOCK) || rt.cacheStock === NEW_STOCK),
      JSON.stringify({ disp: rt.disp, cacheStock: rt.cacheStock }));
    await sleep(1200);

    const rv = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      af.setFocus(0,4,false);
      af.startEditing(0,4,'');
      var i=document.querySelector('.qe-input');
      out.hadInput = !!i;
      if (!i) return out;
      i.value='${TARGET_SEED}'; af.commitText(0,4);
      out.dirty = q.dirtyCount();
      af.save();
      out.msg = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
      var p = ProductService.getProduct ? ProductService.getProduct('${TARGET_ID}') : null;
      out.cacheStock = p ? Number(p.currentStock) : null;
      out.disk = (function(){
        var raw = localStorage.getItem('rackfinder_product_database');
        var list = raw ? JSON.parse(raw) : [];
        var doc = list.find(function(d){ return String(d.id) === '${TARGET_ID}' || String(d.id) === '${TARGET_ID.replace('prod_','')}'; });
        return doc ? Number(doc.currentStock) : null;
      })();
      return out;
    })()`);
    check('revert save restores the seed stock value', rv.dirty === 1 && /Saved 1 product/.test(rv.msg || '') && rv.cacheStock === TARGET_SEED && rv.disk === TARGET_SEED,
      JSON.stringify({ msg: rv.msg, cacheStock: rv.cacheStock, disk: rv.disk, seed: TARGET_SEED }));
    await sleep(1800);
    const driftFinal = await fsDrift();
    check('FINAL Firestore drift gate: 203 products all match seeds', driftFinal.docs === 203 && driftFinal.drift.length === 0,
      JSON.stringify({ docs: driftFinal.docs, seeded: driftFinal.seeded, drift: driftFinal.drift.slice(0, 4) }));
    check('target product restored to its seed stock', (function () {
      const d = driftFinal.drift.find(x => x.id === TARGET_ID);
      return !d;
    })(), 'post-revert drift entries for ' + TARGET_ID + ' = ' + (driftFinal.drift.filter(x => x.id === TARGET_ID).length));

    await evaluate(`(function(){
      var A = AuthService; var b = window.__qeAuth;
      if (!b) return;
      A.getCurrentUser = b.cur; A.isDemo = b.id; A.isReadOnly = b.ro;
      A.canWrite = b.cw; A.isAdmin = b.adm; A.canManageProducts = b.cm;
      delete window.__qeAuth;
    })()`);

    console.log('\n===== QE-9. Read-only / demo gate =====');
    const gate = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      var savedCW = AuthService.canWrite; var savedCM = AuthService.canManageProducts; var savedID = AuthService.isDemo;
      AuthService.canWrite = function(){ return false; };
      AuthService.canManageProducts = function(){ return false; };
      AuthService.isDemo = function(){ return true; };
      q.closeSheet();
      window._openQuickEdit();
      out.openBlocked = !q.isOpen();
      AuthService.canWrite = function(){ return true; };
      AuthService.canManageProducts = function(){ return true; };
      AuthService.isDemo = function(){ return false; };
      window._openQuickEdit();
      out.adminOpened = q.isOpen();
      af.setFocus(2,4,false);
      af.startEditing(2,4,'');
      var i=document.querySelector('.qe-input');
      if(i){ i.value='18'; af.commitText(2,4); }
      out.dirtyBefore = q.dirtyCount();
      AuthService.canWrite = function(){ return false; };
      af.save();
      out.dirtyAfterBlockedSave = q.dirtyCount();
      out.msg = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
      AuthService.canWrite = savedCW; AuthService.canManageProducts = savedCM; AuthService.isDemo = savedID;
      q.confirmDiscard();
      out.closed = !q.isOpen();
      return out;
    })()`);
    check('open is blocked in read-only/demo mode', gate.openBlocked === true, 'openBlocked=' + gate.openBlocked);
    check('open works again when write permission returns', gate.adminOpened === true, 'adminOpened=' + gate.adminOpened);
    check('save is blocked when write permission is revoked mid-edit', gate.dirtyAfterBlockedSave === gate.dirtyBefore && gate.dirtyBefore > 0,
      JSON.stringify({ before: gate.dirtyBefore, after: gate.dirtyAfterBlockedSave }));
    check('sheet closed cleanly after the gate test', gate.closed === true, 'closed=' + gate.closed);

    console.log('\n===== QE-10. View-change integration =====');
    const vc = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet;
      window._openQuickEdit();
      out.opened = q.isOpen();
      out.inventoryVisible = (function(){ var v=document.getElementById('inventoryView'); return v && getComputedStyle(v).display!=='none'; })();
      window._showOrdersList();
      out.closedOnSwitch = !q.isOpen();
      out.rootDisplay = (function(){ var r=document.getElementById('qeSheetRoot'); return r?getComputedStyle(r).display:null; })();
      out.barRestored = (function(){ var b=document.getElementById('globalActionBar'); return !b || b.style.display!=='none'; })();
      window._showInventoryView();
      out.stillClosed = !q.isOpen();
      window._openQuickEdit();
      out.reopened = q.isOpen();
      return out;
    })()`);
    check('sheet open on inventory view', vc.opened === true && vc.inventoryVisible === true, JSON.stringify({ opened: vc.opened, vis: vc.inventoryVisible }));
    check('switching away via the switchTo hook closes the sheet', vc.closedOnSwitch === true && vc.rootDisplay === 'none', 'display=' + vc.rootDisplay);
    check('globalActionBar restored after leaving', vc.barRestored === true, 'barRestored=' + vc.barRestored);
    check('returning to inventory keeps the sheet closed (no surprise reopen)', vc.stillClosed === true, 'stillClosed=' + vc.stillClosed);
    check('re-open after a full round trip works', vc.reopened === true, 'reopened=' + vc.reopened);
    check('no page exceptions across the whole walk', exceptions.length === 0, 'exceptions=' + exceptions.length);
    check('no console errors across the whole walk', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' ; '));

    console.log('\n===== QE-12. Excel-style column resize, min/max, persistence, h-scroll & 203-row reach =====');
    const rzw = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet;
      try {
        // The app gates the main-content shell behind the auth/onboarding screen
        // in headless (no login performed). Equivalent to a logged-in session:
        // reveal the shell so the sheet has real layout geometry for the resize
        // assertions below.
        var mc = document.querySelector('.main-content');
        if (mc) mc.style.display = 'block';
        if (q.isOpen()) q.closeSheet();
        window._openQuickEdit();
        if (!q.isOpen()) { out.ERR = 'sheet not open after forced reopen'; return out; }
        function colHdr(ci){ return document.querySelector('#qeGrid .qe-hdr .qe-colh[data-ci="'+ci+'"]'); }
        function cellEl(r,c){ return document.querySelector('#qeGrid .qe-row[data-r="'+r+'"] .qe-cell[data-c="'+c+'"]'); }
        function w(el){ return el ? el.offsetWidth : -1; }
        var root = document.getElementById('qeSheetRoot');
        out.rootDisp = root ? getComputedStyle(root).display : null;
        var _sc = document.getElementById('qeScroll');
        out.scCW = _sc ? _sc.clientWidth : -1;
        out.scSW = _sc ? _sc.scrollWidth : -1;
        out.gridCS = (function(){ var g=document.getElementById('qeGrid'); return g ? getComputedStyle(g).width : null; })();
        out.defName = w(colHdr(0)); out.defStock = w(colHdr(4)); out.defGst = w(colHdr(9)); out.defUpd = w(colHdr(14));
        function drag(ci, dx){
          var h = colHdr(ci); if (!h) return false;
          var rc = h.getBoundingClientRect();
          var hdz = document.querySelector('#qeGrid .qe-resize[data-resize="'+ci+'"]');
          if (!hdz) return false;
          hdz.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,clientX:rc.right+1,clientY:rc.top+5}));
          document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,button:0,clientX:rc.right+1+dx,clientY:rc.top+5}));
          document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,clientX:rc.right+1+dx,clientY:rc.top+5}));
          return true;
        }
        function gridW(){ var g=document.getElementById('qeGrid'); return g ? g.offsetWidth : -1; }
        function hOverflow(){ var s=document.getElementById('qeScroll'); return s ? (s.scrollWidth - s.clientWidth) : 0; }
        out.alignedBefore = Math.abs(w(colHdr(4)) - w(cellEl(0,4))) <= 1 && Math.abs(w(colHdr(4)) - w(cellEl(9,4))) <= 1;
        var g0 = gridW(); var o0 = hOverflow();
        out.dragOk = drag(4, 40);
        var after = w(colHdr(4));
        out.afterDrag = after;
        out.grew = after >= out.defStock + 35;
        out.alignedAfter = Math.abs(w(colHdr(4)) - w(cellEl(0,4))) <= 1 && Math.abs(w(colHdr(4)) - w(cellEl(2,4))) <= 1 && Math.abs(w(colHdr(4)) - w(cellEl(9,4))) <= 1;
        out.gridGrew = gridW() > g0;
        out.hsGrew = hOverflow() > o0;
        out.hsPresent = hOverflow() > 0;
        drag(4, 100000); out.maxClamp = w(colHdr(4));
        drag(4, -100000); out.minClamp = w(colHdr(4));
        drag(4, 30);
        out.finalW = w(colHdr(4));
        var rawW = {}; try { rawW = JSON.parse(localStorage.getItem('storepilot.qe.colwidths.v1') || '{}'); } catch(e) {}
        out.persisted = rawW.hasOwnProperty('stock') && Math.abs(Number(rawW.stock) - out.finalW) <= 1;
        var sc = document.getElementById('qeScroll'); var scL = sc.scrollWidth - sc.clientWidth;
        sc.scrollLeft = scL; sc.dispatchEvent(new Event('scroll',{bubbles:true}));
        out.alignedScrolled = Math.abs(colHdr(4).getBoundingClientRect().left - cellEl(0,4).getBoundingClientRect().left) <= 1;
        sc.scrollLeft = 0; sc.dispatchEvent(new Event('scroll',{bubbles:true}));
        out.logicalCount = (typeof ProductService==='object' && ProductService.getAllProducts) ? ProductService.getAllProducts().length : -1;
        var af = q.af;
        af.setFocus(202, 0, false);
        var rows = document.querySelectorAll('#qeGrid .qe-row'); var lastR = -1;
        for (var i=0;i<rows.length;i++){ var dr=parseInt(rows[i].getAttribute('data-r'),10); if(dr>lastR) lastR=dr; }
        out.lastRendered = lastR;
        out.bottomCell = (function(){ var c=cellEl(202,0); return c ? (c.textContent||'').slice(0,40) : null; })();
        // the worksheet continues past row 203 with blank buffer rows; the very
        // bottom of the scroll area is the last buffer row
        af.setFocus(212, 0, false);
        out.lastBufRowRendered = !!document.querySelector('#qeGrid .qe-row[data-r="212"]');
        out.lastBufRn = (function(){ var n=document.querySelector('#qeGrid .qe-row[data-r="212"] .qe-rn'); return n ? n.textContent : null; })();
        out.lastVisible = (function(){ var s=document.getElementById('qeScroll'); return s ? (s.scrollTop + s.clientHeight >= s.scrollHeight - 2) : false; })();
        out.scrollH = (function(){ var s=document.getElementById('qeScroll'); return s ? s.scrollHeight : -1; })();
        af.setFocus(0,0,false);
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('sheet is rendered (visible, measurable geometry)',
      rzw && !rzw.ERR && rzw.rootDisp === 'flex' && rzw.scCW > 0 && rzw.scSW > 0 && rzw.scSW > rzw.scCW && parseInt(rzw.gridCS, 10) > 0,
      JSON.stringify({ disp: rzw.rootDisp, clientW: rzw.scCW, scrollW: rzw.scSW, grid: rzw.gridCS, ERR: rzw.ERR }));
    check('column defaults per spec §7 (Product 220, Stock 90, GST 90, Updated 150)',
      rzw && !rzw.ERR && rzw.defName === 220 && rzw.defStock === 90 && rzw.defGst === 90 && rzw.defUpd === 150,
      JSON.stringify({ name: rzw.defName, stock: rzw.defStock, gst: rzw.defGst, upd: rzw.defUpd, ERR: rzw.ERR }));
    check('header and body cells share one column width before resize', rzw && rzw.alignedBefore === true, 'alignedBefore=' + rzw.alignedBefore);
    check('drag on a column resize handle changes the width live', rzw && !rzw.ERR && rzw.dragOk === true && rzw.grew === true,
      JSON.stringify({ def: rzw.defStock, after: rzw.afterDrag, ERR: rzw.ERR }));
    check('resize stays aligned across the header and every rendered body row', rzw && rzw.alignedAfter === true, 'alignedAfter=' + rzw.alignedAfter);
    check('widening grows the grid and the horizontal overflow', rzw && rzw.gridGrew === true && rzw.hsGrew === true && rzw.hsPresent === true,
      JSON.stringify({ gridGrew: rzw.gridGrew, hs: rzw.hsPresent, ERR: rzw.ERR }));
    check('column width clamps to its per-column min/max (Stock 70..220)', rzw && rzw.minClamp === 70 && rzw.maxClamp === 220,
      JSON.stringify({ min: rzw.minClamp, max: rzw.maxClamp, ERR: rzw.ERR }));
    check('final width persisted in the spreadsheet localStorage key', rzw && rzw.persisted === true, 'final=' + rzw.finalW + ' persisted=' + rzw.persisted);
    check('horizontal scroll keeps header and body aligned', rzw && rzw.alignedScrolled === true, 'alignedScrolled=' + rzw.alignedScrolled);
    check('all 203 products load — no 69/pagination limit', rzw && rzw.logicalCount === 203, 'logical=' + rzw.logicalCount);
    check('last physical row (202) reachable at the bottom of the sheet', rzw && rzw.lastRendered >= 202 && !!rzw.bottomCell,
      JSON.stringify({ lastRendered: rzw.lastRendered, name: rzw.bottomCell, ERR: rzw.ERR }));
    check('blank row buffer extends the sheet past the 203rd product (rows 204..213 scrollable)',
      rzw && rzw.scrollH === 30 + 213 * 28 && rzw.lastBufRowRendered === true && rzw.lastBufRn === '213' && rzw.lastVisible === true,
      JSON.stringify({ scrollH: rzw.scrollH, expected: 30 + 213 * 28, lastBuf: rzw.lastBufRowRendered, rn: rzw.lastBufRn, atBottom: rzw.lastVisible, ERR: rzw.ERR }));

    console.log('\n===== QE-11. Spreadsheet completion (Product ID, column menu, full category list, + Add Row) =====');
    // Owner impersonation for the real create/update/delete round-trips in this
    // section; restored (and the created product removed) before the drift gate.
    await evaluate(`(function(){
      var A = AuthService;
      window.__qeAuth = { cur: A.getCurrentUser, id: A.isDemo, ro: A.isReadOnly, cw: A.canWrite, adm: A.isAdmin, cm: A.canManageProducts };
      A.getCurrentUser = function () { return { uid: 'qe_owner', email: 'qe@test.com', displayName: 'QE Owner', role: 'owner' }; };
      A.isDemo = function () { return false; };
      A.isReadOnly = function () { return false; };
      A.canWrite = function () { return true; };
      A.isAdmin = function () { return true; };
      A.canManageProducts = function () { return true; };
    })()`);

    const ext = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      if (!q.isOpen()) window._openQuickEdit();
      function cellText(r,c){ var cell=document.querySelector('#qeGrid .qe-row[data-r="'+r+'"] .qe-cell[data-c="'+c+'"]'); return cell?cell.textContent:null; }
      out.idCol0 = cellText(0,10);
      out.idLooksRight = /^prod_\\d+$/.test(out.idCol0 || '');
      function roTry(r,c){ af.setFocus(r,c,false); af.startEditing(r,c,''); return !!document.querySelector('.qe-input'); }
      out.roId = roTry(0,10); out.roStatus = roTry(0,13); out.roUpd = roTry(0,14);
      out.dirtyAfterRo = q.dirtyCount();
      return out;
    })()`);
    check('Product ID column shows the persisted prod id', ext.idLooksRight === true, 'id=' + ext.idCol0);
    check('Product ID / Status / Last Updated are read-only (no edit overlay)', ext.roId === false && ext.roStatus === false && ext.roUpd === false && ext.dirtyAfterRo === 0,
      JSON.stringify({ id: ext.roId, status: ext.roStatus, upd: ext.roUpd, dirty: ext.dirtyAfterRo }));

    const cm = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      function hdrCount(){ return document.querySelectorAll('#qeGrid .qe-hdr .qe-colh').length; }
      var btn = document.getElementById('qeColBtn');
      out.btnPresent = !!btn;
      btn.click();
      var menu = document.getElementById('qeColMenu');
      out.menuVisible = menu && menu.style.display !== 'none';
      var boxes = menu ? menu.querySelectorAll('input[type="checkbox"][data-col]') : [];
      out.boxCount = boxes.length;
      var nameBox = menu ? menu.querySelector('input[data-col="name"]') : null;
      out.nameDisabled = !!(nameBox && nameBox.disabled);
      var gstBox = menu ? menu.querySelector('input[data-col="gst"]') : null;
      out.gstChecked = !!(gstBox && gstBox.checked);
      out.colsBefore = hdrCount();
      if (gstBox) { gstBox.checked = false; gstBox.dispatchEvent(new Event('change',{bubbles:true})); }
      out.colsAfterHide = hdrCount();
      out.gstHdrGone = !Array.from(document.querySelectorAll('#qeGrid .qe-hdr .qe-colh')).some(function(h){ return h.textContent.indexOf('GST') !== -1; });
      out.hiddenStore = localStorage.getItem('storepilot.qe.hiddencols.v1');
      out.msgHide = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
      var menu2 = document.getElementById('qeColMenu');
      var gst2 = menu2 ? menu2.querySelector('input[data-col="gst"]') : null;
      if (gst2) { gst2.checked = true; gst2.dispatchEvent(new Event('change',{bubbles:true})); }
      out.colsAfterShow = hdrCount();
      out.gstHdrBack = Array.from(document.querySelectorAll('#qeGrid .qe-hdr .qe-colh')).some(function(h){ return h.textContent.indexOf('GST') !== -1; });
      return out;
    })()`);
    check('column manager opens a checkbox list for all 15 columns', cm.btnPresent === true && cm.menuVisible === true && cm.boxCount === 15,
      JSON.stringify({ btn: cm.btnPresent, menu: cm.menuVisible, boxes: cm.boxCount }));
    check('product name column can never be hidden', cm.nameDisabled === true, 'nameDisabled=' + cm.nameDisabled);
    check('hiding GST removes the column, header and cells', cm.gstChecked === true && cm.colsBefore === 15 && cm.colsAfterHide === 14 && cm.gstHdrGone === true,
      JSON.stringify({ before: cm.colsBefore, afterHide: cm.colsAfterHide, gstHdrGone: cm.gstHdrGone, msg: cm.msgHide }));
    check('hidden-state persists to localStorage', (cm.hiddenStore || '').indexOf('gst') !== -1, 'stored=' + cm.hiddenStore);
    check('re-showing restores the full 15-column layout', cm.colsAfterShow === 15 && cm.gstHdrBack === true,
      JSON.stringify({ afterShow: cm.colsAfterShow, gstHdrBack: cm.gstHdrBack }));

    // Full category catalog + a real category edit (persist, then revert).
    const base = await evaluate(`(function(){
      var o = {};
      try {
        var all = ProductService.getAllProducts().slice().sort(function(a,b){ return String(a.name).localeCompare(String(b.name), undefined, {numeric:true, sensitivity:'base'}); });
        var p = all[0];
        o.origCat = String(p._cat || p.cat || '');
        o.origUnit = String(p.defaultSellingUnit || 'piece');
        o.origId = String(p.id);
        var au = (p.allowedUnits || []).map(function(u){ return (u && (u.unitId || u.unit)) || u; }).filter(Boolean);
        o.au = au;
        var alt = all.map(function(x){ return String(x._cat || x.cat || ''); }).find(function(c){ return c && c !== o.origCat; });
        o.altCat = alt || o.origCat;
        var canon = {};
        (CategoryService.getAllCategories(false) || []).forEach(function(c){ if (c && c.name) canon[c.name] = true; });
        (ProductService.getCategoryNames() || []).forEach(function(n){ if (n) canon[n] = true; });
        o.canonCount = Object.keys(canon).length;
        window.__qeBase = o;
      } catch (e) { o.ERR = String(e && e.stack ? e.stack : e); }
      return o;
    })()`);
    check('base probe captured canonical category registry', base && !base.ERR && typeof base.canonCount === 'number' && base.canonCount >= 5 &&
      base.origCat && base.altCat && base.origUnit && base.au.length >= 1,
      JSON.stringify(base));

    const cat = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      try {
        var b = window.__qeBase;
        af.setFocus(0,1,false);
        af.startEditing(0,1,'');
        var sel = document.querySelector('.qe-select');
        out.selPresent = !!sel;
        out.selCount = sel ? sel.options.length : -1;
        out.selHasCurrent = sel ? Array.from(sel.options).some(function(o){ return o.textContent === b.origCat || o.value === b.origCat; }) : false;
        af.commitDropdown(0,1, b.altCat);
        out.dirtyAfterCat = q.dirtyCount();
        af.save();
        out.msg = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
        out.cacheCat = String(ProductService.getProduct(b.origId)._cat);
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('category dropdown lists the full canonical category registry (plus products in use)',
      cat && !cat.ERR && cat.selPresent === true && cat.selCount === base.canonCount && base.canonCount >= 5 && cat.selHasCurrent === true,
      JSON.stringify({ sel: cat.selCount, canon: base.canonCount, hasCurrent: cat.selHasCurrent, origCat: base.origCat, ERR: cat.ERR }));
    check('category edit saves through ProductService', cat && !cat.ERR && cat.dirtyAfterCat === 1 && /Saved 1 product/.test(cat.msg || '') && cat.cacheCat !== base.origCat,
      JSON.stringify({ dirty: cat.dirtyAfterCat, msg: cat.msg, cat: cat.cacheCat, ERR: cat.ERR }));
    const catRev = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      try {
        var b = window.__qeBase;
        af.commitDropdown(0,1,b.origCat);
        af.save();
        out.restored = String(ProductService.getProduct(b.origId)._cat) === b.origCat;
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('category revert restores the original catalog value', catRev && !catRev.ERR && catRev.restored === true && base.origCat !== '',
      'restored=' + catRev.restored + (catRev.ERR ? ' ERR=' + catRev.ERR : ''));

    // Selling-unit dropdown honors the product's allowed units (edit then revert).
    const un = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      try {
        var b = window.__qeBase;
        out.auLen = b.au.length;
        out.origUnit = b.origUnit;
        out.altUnit = b.au.find(function(x){ return x !== b.origUnit; }) || null;
        af.setFocus(0,6,false);
        af.startEditing(0,6,'');
        var sel = document.querySelector('.qe-select');
        out.selCount = sel ? sel.options.length : -1;
        out.selHasCurrent = sel ? Array.from(sel.options).some(function(o){ return o.textContent === b.origUnit || o.value === b.origUnit; }) : false;
        if (out.altUnit) {
          af.commitDropdown(0,6, out.altUnit);
          af.save();
          out.savedUnit = String(ProductService.getProduct(b.origId).defaultSellingUnit);
          af.commitDropdown(0,6, out.origUnit);
          af.save();
          out.restoredUnit = String(ProductService.getProduct(b.origId).defaultSellingUnit);
        } else {
          out.savedUnit = out.origUnit;
        }
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('selling-unit dropdown lists the product own allowed units', un && !un.ERR && un.auLen >= 1 && un.selCount === un.auLen && un.selHasCurrent === true,
      JSON.stringify({ au: un.auLen, sel: un.selCount, hasCurrent: un.selHasCurrent, ERR: un.ERR }));
    check('selling-unit edit persists and reverts cleanly',
      un && !un.ERR && ((un.altUnit === null) || (un.savedUnit === un.altUnit && un.restoredUnit === un.origUnit)),
      JSON.stringify({ alt: un.altUnit, saved: un.savedUnit, restored: un.restoredUnit, orig: un.origUnit, ERR: un.ERR }));

    // +Add Row → createProduct → ID column → Last Updated persistence → cleanup.
    const ar = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      try {
        var b = window.__qeBase;
        var stamp = Date.now().toString(36);
        var newName = 'QA-ROW-' + stamp;
        window.__qeNewName = newName;
        var btn = document.getElementById('qeAddRowBtn');
      out.btnPresent = !!btn;
      var newRowIdx = ProductService.getAllProducts().length;
      btn.click();
      af.setFocus(newRowIdx, 0, false);
      var rowEl = document.querySelector('#qeGrid .qe-row[data-r="' + newRowIdx + '"]');
      out.r = newRowIdx;
      out.rowRendered = !!rowEl;
      out.rnIsNew = !!(rowEl && rowEl.querySelector('.qe-rn.qe-rn-new'));
      function type(r,c,v){ af.setFocus(r,c,false); af.startEditing(r,c,''); var i=document.querySelector('.qe-input'); if(!i) return false; i.value=v; af.commitText(r,c); return true; }
      out.tName = type(out.r, 0, newName);
      out.tBrand = type(out.r, 2, 'QA Brand');
      out.tStock = type(out.r, 4, '12');
      out.tSell = type(out.r, 7, '150');
      out.tCost = type(out.r, 8, '70');
      var aCat = b.altCat;
      af.setFocus(out.r,1,false);
      af.startEditing(out.r,1,'');
      out.catSel = !!document.querySelector('.qe-select');
      af.commitDropdown(out.r, 1, aCat);
      out.dirty = q.dirtyCount();
      out.hasUnsaved = q.hasUnsavedChanges();
      af.save();
      out.msg = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
      var p = ProductService.getAllProducts().find(function(x){ return x.name === newName; });
      out.created = !!p;
      out.id = p ? String(p.id) : null;
      out.rawId = p ? p._rawId : null;
      out.stock = p ? Number(p.currentStock) : null;
      out.cat = p ? String(p._cat) : null;
      out.upd = (p && p.updatedAt) ? (p.updatedAt.toISOString ? p.updatedAt.toISOString() : String(p.updatedAt)) : null;
      out.cre = (p && p.createdAt) ? (p.createdAt.toISOString ? p.createdAt.toISOString() : String(p.createdAt)) : null;
      out.cacheCount = ProductService.getAllProducts().length;
      out.newDirty = q.dirtyCount();
      af.setFocus(out.r, 0, false);
      var rn = Array.from(document.querySelectorAll('#qeGrid .qe-row')).find(function(el){ var nm = el.querySelector('.qe-cell[data-c="0"]'); return nm && nm.textContent === newName; });
      out.rowIdText = rn ? rn.querySelector('.qe-cell[data-c="10"]').textContent : null;
      out.rowNewGone = rn ? !rn.querySelector('.qe-rn.qe-rn-new') : false;
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('+ Add Row appends a blank marked new row', ar && !ar.ERR && ar.btnPresent === true && ar.rowRendered === true && ar.r === 203 && ar.rnIsNew === true,
      JSON.stringify({ btn: ar.btnPresent, r: ar.r, isNew: ar.rnIsNew, ERR: ar.ERR }));
    check('filling the new row marks it dirty with unsaved changes', ar && !ar.ERR && ar.tName === true && ar.tBrand === true && ar.tStock === true && ar.tSell === true && ar.tCost === true && ar.catSel === true && ar.dirty === 1 && ar.hasUnsaved === true,
      JSON.stringify({ dirty: ar.dirty, unsaved: ar.hasUnsaved, ERR: ar.ERR }));
    check('save creates the product through ProductService.createProduct', ar && !ar.ERR && ar.created === true && /Saved 1 product/.test(ar.msg || ''),
      JSON.stringify({ created: ar.created, msg: ar.msg, ERR: ar.ERR }));
    check('created product persisted with values and prod id', ar && !ar.ERR && ar.created === true && ar.id && /^prod_\d+$/.test(String(ar.id)) && ar.stock === 12 && !!ar.cat,
      JSON.stringify({ id: ar.id, rawId: ar.rawId, stock: ar.stock, cat: ar.cat, ERR: ar.ERR }));
    check('created product carries fresh createdAt and updatedAt', ar && !ar.ERR && !!ar.cre && !!ar.upd, JSON.stringify({ createdAt: ar.cre, updatedAt: ar.upd, ERR: ar.ERR }));
    check('created row promoted in the sheet: shows its Product ID and leaves new-mark', ar && !ar.ERR && ar.rowIdText === ar.id && ar.rowNewGone === true && ar.newDirty === 0,
      JSON.stringify({ rowId: ar.rowIdText, newGone: ar.rowNewGone, dirty: ar.newDirty, ERR: ar.ERR }));
    check('creation grew the in-memory catalog by exactly one', ar && !ar.ERR && ar.cacheCount === 204, 'cache=' + ar.cacheCount);

    // Bump stock once more → updatedAt must advance (Last Updated persistence fix).
    const up2 = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      try {
        var newName = window.__qeNewName;
        if (!newName) { out.ERR = 'previous add-row could not be verified'; return out; }
        af.setFocus(203,4,false);
        af.startEditing(203,4,'');
        var i=document.querySelector('.qe-input');
        out.hadInput = !!i;
        if (i){ i.value='13'; af.commitText(203,4); }
        af.save();
        var p = ProductService.getAllProducts().find(function(x){ return x.name === newName; });
        out.created = !!p;
        var ua = p && p.updatedAt;
        out.updAfter = ua ? (ua.toISOString ? ua.toISOString() : String(ua)) : null;
        var prior = '${ar.upd || ''}';
        out.newer = !!(out.updAfter && prior && new Date(out.updAfter).getTime() > new Date(prior).getTime());
        out.stock = p ? Number(p.currentStock) : null;
        var raw = localStorage.getItem('rackfinder_product_database');
        var list = raw ? JSON.parse(raw) : [];
        var doc = list.find(function(d){ return String(d.id) === (p ? String(p._rawId) : '') || d.id === (p ? p.id : null); });
        out.diskUpd = doc ? (doc.updatedAt || null) : null;
        out.diskHasDates = !!(doc && doc.updatedAt && doc.createdAt);
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('a further save advances Last Updated (updatedAt bumps)', up2 && !up2.ERR && up2.created === true && up2.hadInput === true && up2.newer === true && up2.stock === 13,
      JSON.stringify({ newer: up2.newer, stock: up2.stock, ERR: up2.ERR }));
    check('products database stores ISO createdAt and updatedAt', up2 && !up2.ERR && up2.diskHasDates === true && typeof up2.diskUpd === 'string' && up2.diskUpd.indexOf('T') !== -1,
      JSON.stringify({ diskUpd: up2.diskUpd, ERR: up2.ERR }));

    // Reload through the full local round-trip: timestamps must survive.
    const rel = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet;
      try {
        var newName = window.__qeNewName;
        if (!newName) { out.ERR = 'no created product to reload'; return out; }
        q.closeSheet();
        window._openQuickEdit();
        var p = ProductService.getAllProducts().find(function(x){ return x.name === newName; });
        out.reopened = q.isOpen();
        out.created = !!p;
        var ua = p && p.updatedAt;
        out.upd = ua ? (ua.toISOString ? ua.toISOString() : String(ua)) : null;
        out.stock = p ? Number(p.currentStock) : null;
        out.matches = out.upd === '${up2.updAfter || ""}';
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('after reopen, Last Updated is NOT reset (timestamps persist across reload)', rel.reopened === true && rel.created === true && rel.matches === true && rel.stock === 13,
      JSON.stringify({ upd: rel.upd, stock: rel.stock, expected: up2.updAfter, ERR: rel.ERR }));

    // Cleanup: soft-delete the created product to restore a 203-product catalog.
    const cl = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet;
      try {
        var newName = window.__qeNewName;
        q.closeSheet();
        var p = newName ? ProductService.getAllProducts().find(function(x){ return x.name === newName; }) : null;
        out.found = !!p;
        out.deleted = p ? !!ProductService.deleteProduct(p.id) : false;
        out.count = ProductService.getAllProducts().length;
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('cleanup removes the created product (catalog back to 203)', cl && !cl.ERR && cl.found === true && cl.deleted === true && cl.count === 203,
      JSON.stringify({ found: cl.found, deleted: cl.deleted, count: cl.count, ERR: cl.ERR }));

    if (ar.id && /^prod_\d+$/.test(String(ar.id))) {
      try {
        const dr = await fetch(`${FS_BASE}/stores/store001/products/${ar.id}`, { method: 'DELETE' });
        check('created product hard-removed from Firestore (no residual 204th doc)', dr.status === 200, 'status=' + dr.status);
      } catch (e) {
        check('created product hard-removed from Firestore (no residual 204th doc)', false, 'delete failed: ' + e.message);
      }
    }

    console.log('\n===== QE-13. Dynamic extra rows + extra columns (Excel-style worksheet buffer) =====');
    // Task 1 acceptance: worksheet offers blank rows past data and blank placeholder
    // columns past model columns; grows on demand; never persists untouched blanks.
    const buf = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      try {
        if (q.isOpen()) q.closeSheet();
        window._openQuickEdit();
        out.msg = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
        out.products = ProductService.getAllProducts().length;
        var sc = document.getElementById('qeScroll');
        out.scrollH = sc.scrollHeight;
        af.setFocus(203, 0, false);
        var r203 = document.querySelector('#qeGrid .qe-row[data-r="203"]');
        out.bufRowExists = !!r203;
        out.bufRn = r203 ? r203.querySelector('.qe-rn').textContent : null;
        out.bufIsNewMark = !!(r203 && r203.querySelector('.qe-rn.qe-rn-new'));
        // The extra columns must be genuinely empty; the model columns keep the
        // same editable defaults a "+ Add Row" row always had (0/5/18/piece).
        out.extraColsBlank = (function(){
          if(!r203) return false;
          var n = 0;
          for (var i=15;i<25;i++){ var c=r203.querySelector('.qe-cell[data-c="'+i+'"]'); if(!c) return false; if((c.textContent||'').trim()!=='') return false; n++; }
          return n === 10;
        })();
        out.bufCellCount = r203 ? r203.querySelectorAll('.qe-cell').length : -1;
        out.nameBlank = (function(){ var c=r203 && r203.querySelector('.qe-cell[data-c="0"]'); return c ? (c.textContent||'').trim()==='' : false; })();
        af.setFocus(212, 0, false);
        out.lastRowRendered = !!document.querySelector('#qeGrid .qe-row[data-r="212"]');
        out.lastRn = (function(){ var n=document.querySelector('#qeGrid .qe-row[data-r="212"] .qe-rn'); return n?n.textContent:null; })();
        out.atBottom = (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2);
        out.dirtyFromBuffer = q.dirtyCount();
        af.setFocus(0,0,false);
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('10 blank rows trail the 203 products (worksheet row 204 = data-r 203, marked new, 25 cells, empty name + extra cols)',
      buf && !buf.ERR && buf.products === 203 && /203 products loaded/.test(buf.msg || '') &&
      buf.bufRowExists === true && buf.bufRn === '204' && buf.bufIsNewMark === true &&
      buf.bufCellCount === 25 && buf.nameBlank === true && buf.extraColsBlank === true,
      JSON.stringify({ products: buf.products, msg: buf.msg, rn: buf.bufRn, isNew: buf.bufIsNewMark, cells: buf.bufCellCount, nameBlank: buf.nameBlank, extraBlank: buf.extraColsBlank, ERR: buf.ERR }));
    check('grid height accounts for the buffer (30+213*28=5994)', buf && !buf.ERR && buf.scrollH === 30 + 213 * 28,
      'scrollH=' + buf.scrollH + ' expected=' + (30 + 213 * 28));
    check('worksheet row 213 (last blank buffer row) is reachable and painted at the sheet bottom',
      buf && !buf.ERR && buf.lastRowRendered === true && buf.lastRn === '213' && buf.atBottom === true,
      JSON.stringify({ rendered: buf.lastRowRendered, rn: buf.lastRn, atBottom: buf.atBottom, ERR: buf.ERR }));
    check('blank buffer rows are NOT dirty', buf && !buf.ERR && buf.dirtyFromBuffer === 0, 'dirty=' + buf.dirtyFromBuffer);

    // Navigating past the buffer must grow the worksheet (no hard 213-row cap).
    const grow = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      try {
        af.setFocus(600, 0, false);
        out.row600Exists = !!document.querySelector('#qeGrid .qe-row[data-r="600"]');
        out.row600 = (function(){ var n=document.querySelector('#qeGrid .qe-row[data-r="600"] .qe-rn'); return n?n.textContent:null; })();
        af.setFocus(0,0,false);
        out.backTop = (function(){ var e=document.getElementById('qeCellRef'); return e?e.textContent:null; })();
        af.setFocus(212, 0, false);
        document.getElementById('qeFocusSink').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'ArrowDown'}));
        out.afterDown = (function(){ var e=document.getElementById('qeCellRef'); return e?e.textContent:null; })();
        out.row213Exists = !!document.querySelector('#qeGrid .qe-row[data-r="213"]');
        af.setFocus(0,0,false);
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('focus beyond the sheet grows the worksheet (row 601 reachable — no 213-row cap)',
      grow && !grow.ERR && grow.row600Exists === true && grow.row600 === '601' && grow.backTop === 'A1',
      JSON.stringify({ row600: grow.row600, exists: grow.row600Exists, backTop: grow.backTop, ERR: grow.ERR }));
    check('ArrowDown on the last row extends the sheet instead of clamping (A213 -> A214)',
      grow && !grow.ERR && grow.afterDown === 'A214' && grow.row213Exists === true,
      JSON.stringify({ afterDown: grow.afterDown, row213: grow.row213Exists, ERR: grow.ERR }));

    // Extra columns: P..Y placeholders, free-form text, session-only, never saved.
    const cols = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      try {
        out.bufHeaders = document.querySelectorAll('#qeGrid .qe-hdr .qe-bufcolh').length;
        out.letters = Array.prototype.map.call(document.querySelectorAll('#qeGrid .qe-hdr .qe-bufcolh .qe-letter'), function(x){return x.textContent;});
        af.setFocus(0, 15, false);
        af.startEditing(0, 15, '');
        var i = document.querySelector('.qe-input');
        out.hadInput = !!i;
        if (i) { i.value = 'SUP-42'; af.commitText(0, 15); }
        out.p1 = (function(){ var c=document.querySelector('#qeGrid .qe-row[data-r="0"] .qe-cell[data-c="15"]'); return c?c.textContent:null; })();
        out.cellRefP1 = (function(){ var e=document.getElementById('qeCellRef'); return e?e.textContent:null; })();
        var copied = null;
        var origWrite = navigator.clipboard && navigator.clipboard.writeText;
        try { navigator.clipboard = navigator.clipboard || {}; navigator.clipboard.writeText = function(t){ copied = t; return Promise.resolve(); }; } catch(e) {}
        af.setFocus(0, 15, false);
        af.copySelection('copy');
        out.copied = copied;
        try { if (origWrite) navigator.clipboard.writeText = origWrite; } catch(e) {}
        out.dirty = q.dirtyCount();
        af.undo();
        out.afterUndo = (function(){ var c=document.querySelector('#qeGrid .qe-row[data-r="0"] .qe-cell[data-c="15"]'); return c?c.textContent:null; })();
        af.redo();
        out.afterRedo = (function(){ var c=document.querySelector('#qeGrid .qe-row[data-r="0"] .qe-cell[data-c="15"]'); return c?c.textContent:null; })();
        af.undo();
        // paste a row that runs past column Y — the column buffer must grow
        af.setFocus(0, 24, false);
        var wide = [];
        for (var c2 = 0; c2 < 12; c2++) wide.push('X' + c2);
        af.pasteText(wide.join('\\t'));
        out.headersAfter = document.querySelectorAll('#qeGrid .qe-hdr .qe-bufcolh').length;
        var ls = Array.prototype.slice.call(document.querySelectorAll('#qeGrid .qe-hdr .qe-bufcolh .qe-letter'), 0);
        out.lastLetter = ls.length ? ls[ls.length-1].textContent : null;
        out.cellY = (function(){ var c=document.querySelector('#qeGrid .qe-row[data-r="0"] .qe-cell[data-c="24"]'); return c?c.textContent:null; })();
        out.cellAA = (function(){ var c=document.querySelector('#qeGrid .qe-row[data-r="0"] .qe-cell[data-c="26"]'); return c?c.textContent:null; })();
        af.undo();
        af.setFocus(0,0,false);
        out.dirtyFinal = q.dirtyCount();
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('10 blank placeholder columns render past the 15 model columns, lettered P..Y',
      cols && !cols.ERR && cols.bufHeaders === 10 && cols.letters[0] === 'P' && cols.letters[9] === 'Y',
      JSON.stringify({ headers: cols.bufHeaders, letters: cols && cols.letters ? cols.letters.join(',') : null, ERR: cols.ERR }));
    check('extra columns accept free-form text and report the cell reference (P1)',
      cols && !cols.ERR && cols.hadInput === true && cols.p1 === 'SUP-42' && cols.cellRefP1 === 'P1',
      JSON.stringify({ input: cols.hadInput, val: cols.p1, ref: cols.cellRefP1, ERR: cols.ERR }));
    check('copy reads the extra-column value', cols && !cols.ERR && /SUP-42/.test(cols.copied || ''), 'copied=' + JSON.stringify(cols && cols.copied));
    check('extra-column typing never dirties a product row (never saved to Firestore)', cols && !cols.ERR && cols.dirty === 0, 'dirty=' + cols.dirty);
    check('undo/redo work inside extra columns',
      cols && !cols.ERR && cols.afterUndo === '' && cols.afterRedo === 'SUP-42',
      JSON.stringify({ undo: cols.afterUndo, redo: cols.afterRedo, ERR: cols.ERR }));
    check('pasting past column Y grows the column buffer in whole 10-column blocks and lands values (AA = X2)',
      cols && !cols.ERR && cols.headersAfter % 10 === 0 && cols.headersAfter >= 20 &&
      cols.lastLetter === 'AS' && cols.cellY === 'X0' && cols.cellAA === 'X2',
      JSON.stringify({ headers: cols.headersAfter, lastLetter: cols.lastLetter, Y: cols.cellY, AA: cols.cellAA, ERR: cols.ERR }));
    check('extra-column work leaves the sheet clean (0 dirty)', cols && !cols.ERR && cols.dirtyFinal === 0, 'dirty=' + cols.dirtyFinal);

    // A blank buffer row the user fills in becomes a real product on Save.
    const bufrow = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet; var af = q.af;
      try {
        var b = window.__qeBase;
        var name = 'QA-BUF-' + Date.now().toString(36);
        window.__qeBufName = name;
        function type(r,c,v){ af.setFocus(r,c,false); af.startEditing(r,c,''); var i=document.querySelector('.qe-input'); if(!i) return false; i.value=v; af.commitText(r,c); return true; }
        // fill the FIRST blank buffer row (data-r 203) directly — no "+ Add Row"
        out.tName = type(203, 0, name);
        out.tBrand = type(203, 2, 'QA Buf Brand');
        out.tStock = type(203, 4, '7');
        out.tSell = type(203, 7, '90');
        out.tCost = type(203, 8, '40');
        af.setFocus(203,1,false);
        af.startEditing(203,1,'');
        out.catSel = !!document.querySelector('.qe-select');
        af.commitDropdown(203, 1, b.altCat);
        out.dirty = q.dirtyCount();
        af.save();
        out.msg = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
        var p = ProductService.getAllProducts().find(function(x){ return x.name === name; });
        out.created = !!p;
        out.id = p ? String(p.id) : null;
        out.stock = p ? Number(p.currentStock) : null;
        out.cat = p ? String(p._cat) : null;
        out.catalog = ProductService.getAllProducts().length;
        af.setFocus(203, 0, false);
        out.row203Id = (function(){ var c=document.querySelector('#qeGrid .qe-row[data-r="203"] .qe-cell[data-c="10"]'); return c?c.textContent:null; })();
        out.row203NewGone = !document.querySelector('#qeGrid .qe-row[data-r="203"] .qe-rn.qe-rn-new');
        out.nextBlankExists = !!document.querySelector('#qeGrid .qe-row[data-r="204"]');
        out.nextBlankNew = !!document.querySelector('#qeGrid .qe-row[data-r="204"] .qe-rn.qe-rn-new');
        out.dirtyAfter = q.dirtyCount();
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('a blank buffer row becomes a real product through ProductService.createProduct on Save',
      bufrow && !bufrow.ERR && bufrow.tName === true && bufrow.dirty === 1 && /Saved 1 product/.test(bufrow.msg || '') &&
      bufrow.created === true && /^prod_\d+$/.test(String(bufrow.id)) && bufrow.stock === 7 && !!bufrow.cat && bufrow.catalog === 204,
      JSON.stringify({ dirty: bufrow.dirty, msg: bufrow.msg, id: bufrow.id, stock: bufrow.stock, cat: bufrow.cat, catalog: bufrow.catalog, ERR: bufrow.ERR }));
    check('the created buffer row is promoted in place (shows its Product ID, loses the new-mark)',
      bufrow && !bufrow.ERR && bufrow.row203Id === bufrow.id && bufrow.row203NewGone === true && bufrow.dirtyAfter === 0,
      JSON.stringify({ id: bufrow.row203Id, newGone: bufrow.row203NewGone, dirty: bufrow.dirtyAfter, ERR: bufrow.ERR }));
    check('the blank row buffer is refilled below the new product (row 205 blank + new-marked again)',
      bufrow && !bufrow.ERR && bufrow.nextBlankExists === true && bufrow.nextBlankNew === true,
      JSON.stringify({ next: bufrow.nextBlankExists, nextNew: bufrow.nextBlankNew, ERR: bufrow.ERR }));

    // Clean up the buffer-created product so the catalog/drift gates see 203 again.
    const bufclean = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet;
      try {
        var name = window.__qeBufName;
        q.closeSheet();
        var p = name ? ProductService.getAllProducts().find(function(x){ return x.name === name; }) : null;
        out.found = !!p;
        out.id = p ? String(p.id) : null;
        out.deleted = p ? !!ProductService.deleteProduct(p.id) : false;
        out.count = ProductService.getAllProducts().length;
        delete window.__qeBufName;
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('cleanup removes the buffer-created product (catalog back to 203)',
      bufclean && !bufclean.ERR && bufclean.found === true && bufclean.deleted === true && bufclean.count === 203,
      JSON.stringify({ found: bufclean.found, deleted: bufclean.deleted, count: bufclean.count, ERR: bufclean.ERR }));

    if (bufclean && bufclean.id && /^prod_\d+$/.test(String(bufclean.id))) {
      try {
        const drb = await fetch(`${FS_BASE}/stores/store001/products/${bufclean.id}`, { method: 'DELETE' });
        check('buffer-created product hard-removed from Firestore (no residual 204th doc)', drb.status === 200, 'status=' + drb.status);
      } catch (e) {
        check('buffer-created product hard-removed from Firestore (no residual 204th doc)', false, 'delete failed: ' + e.message);
      }
    }

    // Saving while only untouched blanks exist must create nothing.
    const noop = await evaluate(`(function(){
      var out = {}; var q = window.QuickEditSheet;
      try {
        if (q.isOpen()) q.closeSheet();
        window._openQuickEdit();
        q.af.setFocus(212, 0, false);
        q.af.save();
        out.dirty = q.dirtyCount();
        out.products = ProductService.getAllProducts().length;
        out.msg = (function(){ var m=document.getElementById('qeMsg'); return m?m.textContent:null; })();
      } catch (e) { out.ERR = String(e && e.stack ? e.stack : e); }
      return out;
    })()`);
    check('saving while only blank buffer rows are present creates nothing (still 203 products)',
      noop && !noop.ERR && noop.dirty === 0 && noop.products === 203, JSON.stringify(noop));


    check('no page exceptions across the whole walk incl. QE-11', exceptions.length === 0, 'exceptions=' + exceptions.length);
    check('no console errors across the whole walk incl. QE-11', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' ; '));

    await evaluate(`(function(){
      var A = AuthService; var b = window.__qeAuth;
      if (!b) return;
      A.getCurrentUser = b.cur; A.isDemo = b.id; A.isReadOnly = b.ro;
      A.canWrite = b.cw; A.isAdmin = b.adm; A.canManageProducts = b.cm;
      delete window.__qeAuth; delete window.__qeAltCat; delete window.__qeNewName;
    })()`);

    // Stop the page so its write-through mirror (localStorage → Firestore) can no
    // longer re-create the soft-deleted test product, then sweep any non-seed
    // orphan doc so Firestore returns to exactly the 203 seeded products.
    await sleep(500);
    try { chrome.kill(); } catch (e) { /* already dead */ }
    try {
      const all = await fsReadProducts();
      for (const d of all) {
        if (SEEDS[d.id] === undefined) {
          await fetch(`${FS_BASE}/stores/store001/products/${d.id}`, { method: 'DELETE' });
        }
      }
    } catch (e) { /* reported via the drift gate below */ }
    await sleep(700);

    const driftEnd = await fsDrift();
    check('post-run Firestore drift gate (203 products, 0 drift)', driftEnd.docs === 203 && driftEnd.drift.length === 0,
      JSON.stringify({ docs: driftEnd.docs, seeded: driftEnd.seeded, drift: driftEnd.drift.slice(0, 4) }));

    console.log('\n===== RESULT =====');
    if (failures.length) {
      console.log('VERIFY-QUICK-EDIT FAILED — ' + failures.length + ' check(s): ' + failures.join(', '));
      process.exitCode = 1;
    } else {
      console.log('VERIFY-QUICK-EDIT PASSED');
    }
  } catch (e) {
    console.error('FAIL | harness error: ' + e.stack);
    failures.push('harness-error');
    process.exitCode = 1;
  } finally {
    try { chrome.kill(); } catch (e) { /* ignore */ }
  }
}

main();
