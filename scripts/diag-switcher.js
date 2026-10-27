#!/usr/bin/env node
'use strict';
// DIAGNOSTIC ONLY — no code changes. Boots the real app in headless Chrome,
// simulates the Phase 21 login path (ensureSourceOfTruth -> reconcileIdentity
// -> _onAuthStateChanged) across realistic scenarios, and reports membership
// counts + routing for each. This file is temporary and not part of verify.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJson(url) { const resp = await fetch(url); return resp.json(); }
function findChrome() {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium'
  ];
  return candidates.find(c => fs.existsSync(c));
}
const INDEX_HTML = path.resolve(__dirname, '..', 'index.html');
const PORT = 9444;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-diag-'));

(async () => {
  const chromeBin = findChrome();
  if (!chromeBin) { console.log('SKIP: no chrome'); process.exit(2); }
  const chrome = spawn(chromeBin, [
    '--headless=new', '--remote-debugging-port=' + PORT, '--no-sandbox',
    '--disable-gpu', '--no-first-run', '--user-data-dir=' + profile, 'about:blank'
  ], { stdio: 'ignore' });
  try {
    let version;
    for (let i = 0; i < 50 && !version; i++) {
      try { version = await getJson('http://localhost:' + PORT + '/json/version'); } catch (e) { await sleep(200); }
    }
    if (!version) throw new Error('no devtools');
    const bws = new WebSocket(version.webSocketDebuggerUrl);
    let bid = 0; const bpending = new Map();
    const bsend = (m, p = {}) => new Promise(r => { const id = ++bid; bpending.set(id, r); bws.send(JSON.stringify({ id, method: m, params: p })); });
    bws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && bpending.has(m.id)) { bpending.get(m.id)(m); bpending.delete(m.id); } };
    await new Promise(r => bws.onopen = r);
    const { result } = await bsend('Target.createTarget', { url: 'about:blank' });
    let tab;
    for (let i = 0; i < 30 && !tab; i++) {
      const list = await getJson('http://localhost:' + PORT + '/json/list');
      tab = list.find(t => t.id === result.targetId);
      if (!tab) await sleep(200);
    }
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    let mid = 0; const pending = new Map();
    const send = (m, p = {}) => new Promise(r => { const id = ++mid; pending.set(id, r); ws.send(JSON.stringify({ id, method: m, params: p })); });
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise(r => ws.onopen = r);
    await send('Runtime.enable'); await send('Page.enable');
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.result && r.result.exceptionDetails) return 'EXC:' + (r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description || r.result.exceptionDetails.text);
      return r.result && r.result.result ? r.result.result.value : JSON.stringify(r).slice(0, 400);
    };
    await send('Page.navigate', { url: pathToFileURL(INDEX_HTML).href });
    await sleep(12000);
    for (let i = 0; i < 40; i++) {
      if (await evaluate(`typeof FirestoreSyncService === 'object' && typeof MembershipService === 'object'`)) break;
      await sleep(400);
    }
    await sleep(1000);

    const diag = await evaluate(`(async function(){
      const out = {};
      const FSS = FirestoreSyncService;
      function makeDriver() {
        const store = {};
        const ensure = function (name) { if (!store[name]) store[name] = {}; return store[name]; };
        return {
          _raw: store,
          rawPut: function (col, id, doc) { if (!store[col]) store[col] = {}; store[col][id] = doc; },
          collection: function (name) {
            return {
              doc: function (id) {
                return {
                  get: async function () { const col = ensure(name); return { exists: Object.prototype.hasOwnProperty.call(col, id), data: function () { return col[id] || {}; } }; },
                  set: async function (data) { const col = ensure(name); const prev = col[id] || {}; col[id] = Object.assign({}, prev, data); },
                  delete: async function () { const col = ensure(name); delete col[id]; }
                };
              },
              get: async function () {
                const col = ensure(name);
                return { forEach: function (cb) { Object.keys(col).forEach(function (k) { cb({ id: k, data: function () { return col[k]; } }); }); } };
              }
            };
          }
        };
      }
      const savedConnected = FSS.isConnected();
      const origProfiles = (AuthService.getAllProfiles && AuthService.getAllProfiles()) || {};

      function makeDriverWith(failWrites) {
        const store = {};
        const ensure = function (name) { if (!store[name]) store[name] = {}; return store[name]; };
        return {
          _raw: store,
          rawPut: function (col, id, doc) { if (!store[col]) store[col] = {}; store[col][id] = doc; },
          collection: function (name) {
            return {
              doc: function (id) {
                return {
                  get: async function () { const col = ensure(name); return { exists: Object.prototype.hasOwnProperty.call(col, id), data: function () { return col[id] || {}; } }; },
                  set: async function (data) { if (failWrites) throw new Error('WRITE_DENIED'); const col = ensure(name); const prev = col[id] || {}; col[id] = Object.assign({}, prev, data); },
                  delete: async function () { if (failWrites) throw new Error('WRITE_DENIED'); const col = ensure(name); delete col[id]; }
                };
              },
              get: async function () {
                const col = ensure(name);
                return { forEach: function (cb) { Object.keys(col).forEach(function (k) { cb({ id: k, data: function () { return col[k]; } }); }); } };
              }
            };
          }
        };
      }
      function scenario(label, setup, firebaseUid, email, drv) {
        const sc = { label: label };
        try {
          // reset identity local collections
          ['stores','store_codes','memberships','invitations','email_verifications','phone_verifications','account_recoveries'].forEach(function(c){
            DBAdapter.exportCollection(c).forEach(function(d){ if (d && d.id) DBAdapter.remove(c, d.id); });
          });
          localStorage.setItem('storepilot_user_profiles', JSON.stringify({}));
          const driver = drv ? drv() : makeDriver();
          setup(driver);
          FSS.connect(driver);
          FSS.ensureSourceOfTruth = FSS.ensureSourceOfTruth.bind(FSS);
          // Phase 21 login path, in order:
          return FSS.migrate(driver).then(function () {
            return FSS.hydrate(driver);
          }).then(function () {
            const srcOk = true;
            const rep = FSS.reconcileIdentity({ firebaseUid: firebaseUid, email: email });
            sc.sourceOfTruth = srcOk;
            sc.reconcile = rep;
            _onAuthStateChanged({ uid: firebaseUid, email: email, role: 'owner' });
            const memberships = MembershipService.getMembershipsForUser(firebaseUid);
            sc.membershipsAfter = memberships.map(function (m) { return m.id + ':' + m.role; });
            sc.countAfter = memberships.length;
            sc.routing = {
              mainContent: document.querySelector('.main-content').style.display,
              onboarding: document.getElementById('onboardingScreen').style.display,
              selector: document.getElementById('storeSelectorScreen').style.display,
              activeStore: (window._getActiveStoreId && window._getActiveStoreId()) || null
            };
            // what _resolveStoreRouting sees
            const r = _resolveStoreRouting({ uid: firebaseUid, email: email, role: 'owner' });
            sc.routingDecision = r;
            return sc;
          });
        } catch (e) {
          sc.error = String(e);
          return Promise.resolve(sc);
        }
      }

      const scenarios = [];

      // ── A: legacy multi-store, evidence present (profile email == firebase email) ──
      scenarios.push(await scenario('A-legacy-evidence-present', function (driver) {
        DBAdapter.seed('memberships', [
          { id: 'sA__u_a1', storeId: 'sA', uid: 'u_a1', role: 'owner', createdAt: '2024-01-01T00:00:00.000Z' },
          { id: 'sB__u_a1', storeId: 'sB', uid: 'u_a1', role: 'admin', createdAt: '2024-01-01T00:00:00.000Z' }
        ]);
        DBAdapter.seed('stores', [
          { id: 'sA', code: 'AAA-AAAA', name: 'Store A', primaryOwnerUid: 'u_a1' },
          { id: 'sB', code: 'BBB-BBBB', name: 'Store B', primaryOwnerUid: 'u_other' }
        ]);
        localStorage.setItem('storepilot_user_profiles', JSON.stringify({ 'u_a1': { role: 'owner', displayName: 'a@test.com' } }));
        // Firestore holds the Phase-17 legacy copies
        driver.rawPut('memberships', 'sA__u_a1', { id: 'sA__u_a1', storeId: 'sA', uid: 'u_a1', role: 'owner' });
        driver.rawPut('memberships', 'sB__u_a1', { id: 'sB__u_a1', storeId: 'sB', uid: 'u_a1', role: 'admin' });
      }, 'F_a', 'a@test.com'));

      // ── B: legacy multi-store, NO evidence (profile displayName is a person name) ──
      scenarios.push(await scenario('B-legacy-no-evidence', function (driver) {
        DBAdapter.seed('memberships', [
          { id: 'sA__u_b1', storeId: 'sA', uid: 'u_b1', role: 'owner', createdAt: '2024-01-01T00:00:00.000Z' },
          { id: 'sB__u_b1', storeId: 'sB', uid: 'u_b1', role: 'admin', createdAt: '2024-01-01T00:00:00.000Z' }
        ]);
        DBAdapter.seed('stores', [
          { id: 'sA', code: 'AAA-AAAA', name: 'Store A', primaryOwnerUid: 'u_b1' },
          { id: 'sB', code: 'BBB-BBBB', name: 'Store B', primaryOwnerUid: 'u_other' }
        ]);
        localStorage.setItem('storepilot_user_profiles', JSON.stringify({ 'u_b1': { role: 'owner', displayName: 'Bob Owner' } }));
        driver.rawPut('memberships', 'sA__u_b1', { id: 'sA__u_b1', storeId: 'sA', uid: 'u_b1', role: 'owner' });
        driver.rawPut('memberships', 'sB__u_b1', { id: 'sB__u_b1', storeId: 'sB', uid: 'u_b1', role: 'admin' });
      }, 'F_b', 'b@test.com'));

      // ── C: modern canonical memberships, Firestore is a partial/older snapshot
      //    (contains OTHER memberships but NOT this user's two) ──
      scenarios.push(await scenario('C-canonical-local-stale-firestore', function (driver) {
        DBAdapter.seed('memberships', [
          { id: 'sA__F_c', storeId: 'sA', uid: 'F_c', role: 'owner', createdAt: '2024-02-01T00:00:00.000Z' },
          { id: 'sB__F_c', storeId: 'sB', uid: 'F_c', role: 'staff', createdAt: '2024-02-01T00:00:00.000Z' }
        ]);
        DBAdapter.seed('stores', [
          { id: 'sA', code: 'AAA-AAAA', name: 'Store A', primaryOwnerUid: 'F_c' },
          { id: 'sB', code: 'BBB-BBBB', name: 'Store B', primaryOwnerUid: 'u_other' }
        ]);
        localStorage.setItem('storepilot_user_profiles', JSON.stringify({ 'F_c': { role: 'owner', membershipEra: true } }));
        // Firestore snapshot from an older session: only some OTHER user's memberships
        driver.rawPut('memberships', 'sX__someone', { id: 'sX__someone', storeId: 'sX', uid: 'someone', role: 'staff' });
        driver.rawPut('memberships', 'sY__someone', { id: 'sY__someone', storeId: 'sY', uid: 'someone', role: 'staff' });
      }, 'F_c', 'c@test.com'));

      // ── D: canonical memberships present locally, Firestore fully absent/empty
      //    (hydrate returns docs.length === 0 -> must NOT seed) ──
      scenarios.push(await scenario('D-canonical-local-empty-firestore', function (driver) {
        DBAdapter.seed('memberships', [
          { id: 'sA__F_d', storeId: 'sA', uid: 'F_d', role: 'owner', createdAt: '2024-02-01T00:00:00.000Z' },
          { id: 'sB__F_d', storeId: 'sB', uid: 'F_d', role: 'staff', createdAt: '2024-02-01T00:00:00.000Z' }
        ]);
        DBAdapter.seed('stores', [
          { id: 'sA', code: 'AAA-AAAA', name: 'Store A', primaryOwnerUid: 'F_d' },
          { id: 'sB', code: 'BBB-BBBB', name: 'Store B', primaryOwnerUid: 'u_other' }
        ]);
        localStorage.setItem('storepilot_user_profiles', JSON.stringify({ 'F_d': { role: 'owner', membershipEra: true } }));
        // no Firestore membership docs at all
      }, 'F_d', 'd@test.com'));

      // ── E: canonical memberships locally; Firestore has a stale non-empty
      //    snapshot WITHOUT this user's docs, and Firestore WRITES FAIL while
      //    reads succeed (asymmetric permissions). migrate() cannot push local
      //    docs, hydrate() then REPLACES local memberships with the stale set. ──
      scenarios.push(await scenario('E-canonical-local-write-denied', function (driver) {
        DBAdapter.seed('memberships', [
          { id: 'sA__F_e', storeId: 'sA', uid: 'F_e', role: 'owner', createdAt: '2024-02-01T00:00:00.000Z' },
          { id: 'sB__F_e', storeId: 'sB', uid: 'F_e', role: 'staff', createdAt: '2024-02-01T00:00:00.000Z' }
        ]);
        DBAdapter.seed('stores', [
          { id: 'sA', code: 'AAA-AAAA', name: 'Store A', primaryOwnerUid: 'F_e' },
          { id: 'sB', code: 'BBB-BBBB', name: 'Store B', primaryOwnerUid: 'u_other' }
        ]);
        localStorage.setItem('storepilot_user_profiles', JSON.stringify({ 'F_e': { role: 'owner', membershipEra: true } }));
        driver.rawPut('memberships', 'sX__someone', { id: 'sX__someone', storeId: 'sX', uid: 'someone', role: 'staff' });
        driver.rawPut('memberships', 'sY__someone', { id: 'sY__someone', storeId: 'sY', uid: 'someone', role: 'staff' });
      }, 'F_e', 'e@test.com', function () { return makeDriverWith(true); }));

      // ── F: legacy multi-store, evidence present, but Firestore holds a
      //    non-empty snapshot of the SAME legacy keys already (Phase 17 state). ──
      scenarios.push(await scenario('F-legacy-evidence-present-migrated-firestore', function (driver) {
        DBAdapter.seed('memberships', [
          { id: 'sA__u_f1', storeId: 'sA', uid: 'u_f1', role: 'owner', createdAt: '2024-01-01T00:00:00.000Z' },
          { id: 'sB__u_f1', storeId: 'sB', uid: 'u_f1', role: 'admin', createdAt: '2024-01-01T00:00:00.000Z' }
        ]);
        DBAdapter.seed('stores', [
          { id: 'sA', code: 'AAA-AAAA', name: 'Store A', primaryOwnerUid: 'u_f1' },
          { id: 'sB', code: 'BBB-BBBB', name: 'Store B', primaryOwnerUid: 'u_other' }
        ]);
        localStorage.setItem('storepilot_user_profiles', JSON.stringify({ 'u_f1': { role: 'owner', displayName: 'f@test.com' } }));
        driver.rawPut('memberships', 'sA__u_f1', { id: 'sA__u_f1', storeId: 'sA', uid: 'u_f1', role: 'owner' });
        driver.rawPut('memberships', 'sB__u_f1', { id: 'sB__u_f1', storeId: 'sB', uid: 'u_f1', role: 'admin' });
      }, 'F_f', 'f@test.com'));

      // ── G: partial — one membership canonical, one legacy, no evidence for
      //    the legacy one → getMembershipsForUser returns exactly 1 → enter
      //    that store (no switcher). ──
      scenarios.push(await scenario('G-partial-canonical-legacy-no-evidence', function (driver) {
        DBAdapter.seed('memberships', [
          { id: 'sA__F_g', storeId: 'sA', uid: 'F_g', role: 'owner', createdAt: '2024-02-01T00:00:00.000Z' },
          { id: 'sB__u_g1', storeId: 'sB', uid: 'u_g1', role: 'staff', createdAt: '2024-01-01T00:00:00.000Z' }
        ]);
        DBAdapter.seed('stores', [
          { id: 'sA', code: 'AAA-AAAA', name: 'Store A', primaryOwnerUid: 'F_g' },
          { id: 'sB', code: 'BBB-BBBB', name: 'Store B', primaryOwnerUid: 'u_other' }
        ]);
        localStorage.setItem('storepilot_user_profiles', JSON.stringify({ 'u_g1': { role: 'staff', displayName: 'Guy Staff' }, 'F_g': { role: 'owner', membershipEra: true } }));
        driver.rawPut('memberships', 'sB__u_g1', { id: 'sB__u_g1', storeId: 'sB', uid: 'u_g1', role: 'staff' });
      }, 'F_g', 'g@test.com'));

      FSS.connect(savedConnected);
      localStorage.setItem('storepilot_user_profiles', JSON.stringify(origProfiles));
      _onAuthStateChanged(null);
      return JSON.stringify(scenarios, null, 2);
    })()`);
    console.log(diag);
  } finally {
    chrome.kill();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  }
})().catch(e => { console.error('FATAL', e); process.exit(1); });
