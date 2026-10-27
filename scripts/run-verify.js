#!/usr/bin/env node
// ============================================================
//  RUN-VERIFY.JS  —  StorePilot verification orchestrator
// ------------------------------------------------------------
//  Single entry point for the permanent regression suite.
//  Run after any code change:   npm run verify
//
//    Stage 1  Syntax      node --check on every root *.js and
//                         scripts/*.js (skips migrate_products.js).
//    Stage 2  Structure   scripts/verify-structure.js — tag
//                         balance, modal placement, duplicate
//                         IDs, script reference resolution.
//    Stage 3  Runtime     scripts/verify-e2e.js — headless
//                         Chrome walk of the core order flow.
//                         Skipped (warning) when Chrome or the
//                         global WebSocket API is unavailable.
//    Stage 4  Quick Edit  scripts/verify-quick-edit.js — inventory
//                         Quick Edit overlay acceptance (selection,
//                         editing, clipboard paste, undo/redo,
//                         validation, save-only-changed round trip
//                         against real Firestore, then exact seed
//                         restore). Skipped under the same guard.
//
//  Exit: 0 all green, 1 any failure.
// ============================================================

'use strict';

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SKIP_SYNTAX = new Set(['migrate_products.js']);

const results = [];

function record(stage, ok, note) {
  results.push({ stage, ok, note });
  console.log((ok ? 'PASS' : 'FAIL') + ' | [' + stage + '] ' + note);
}

function syntaxCheck() {
  const files = fs.readdirSync(ROOT).filter(f => f.endsWith('.js') && !SKIP_SYNTAX.has(f))
    .concat(fs.readdirSync(path.join(ROOT, 'scripts')).filter(f => f.endsWith('.js')).map(f => path.join('scripts', f)));
  let failed = 0;
  for (const f of files) {
    try {
      execFileSync(process.execPath, ['--check', path.join(ROOT, f)], { stdio: 'pipe' });
    } catch (e) {
      failed++;
      console.log('FAIL | [syntax] ' + f);
      const msg = String(e.stderr || '').trim();
      if (msg) console.log(msg.split('\n').map(l => '       ' + l).join('\n'));
    }
  }
  record('syntax', failed === 0, files.length + ' files checked, ' + failed + ' failed');
}

function structureCheck() {
  const { analyze } = require('./verify-structure.js');
  const r = analyze(path.join(ROOT, 'index.html'));
  for (const w of r.warnings) console.log('WARN | [structure] ' + w);
  for (const e of r.errors) console.log('FAIL | [structure] ' + e);
  record('structure', r.errors.length === 0,
    r.stats.containers + ' containers / ' + r.stats.overlays + ' modals / ' + r.stats.scripts + ' scripts, ' +
    r.errors.length + ' error(s), ' + r.warnings.length + ' warning(s)');
  return r.errors.length === 0;
}

function e2eCheck() {
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'verify-e2e.js')], { stdio: 'inherit' });
  if (res.status === 2) {
    record('e2e', true, 'SKIPPED (no Chrome / no global WebSocket on this Node)');
  } else if (res.status === 0) {
    record('e2e', true, 'full order-flow regression walk passed');
  } else {
    record('e2e', false, 'runtime regression walk FAILED (exit ' + res.status + ')');
  }
}

function quickEditCheck() {
  const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'verify-quick-edit.js')], { stdio: 'inherit' });
  if (res.status === 2) {
    record('quick-edit', true, 'SKIPPED (no Chrome / no global WebSocket on this Node)');
  } else if (res.status === 0) {
    record('quick-edit', true, 'Quick Edit acceptance walk passed');
  } else {
    record('quick-edit', false, 'Quick Edit acceptance walk FAILED (exit ' + res.status + ')');
  }
}

console.log('StorePilot verification suite\n' + '='.repeat(36));
syntaxCheck();
structureCheck();
e2eCheck();
quickEditCheck();

const failed = results.filter(r => !r.ok);
console.log('\n' + '='.repeat(36));
if (failed.length) {
  console.log('VERIFY FAILED — ' + failed.length + ' stage(s): ' + failed.map(f => f.stage).join(', '));
  process.exit(1);
}
console.log('VERIFY PASSED — ' + results.length + '/' + results.length + ' stages green');
process.exit(0);
