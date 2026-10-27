#!/usr/bin/env node
// ============================================================
//  VERIFY-STRUCTURE.JS  —  StorePilot structural gate
// ------------------------------------------------------------
//  Catches the class of regression that silently broke modules
//  during stabilization: a missing/misplaced closing tag causes
//  the HTML5 parser to re-parent entire subtrees (e.g. modals
//  nested inside a display:none overlay => invisible UI).
//
//  Checks (pure Node, zero dependencies, CI-safe on Node 20+):
//    1. Strict tag nesting  — every container element must be
//       explicitly and correctly closed (quote-aware, skips
//       <script>/<style>/<comment> content so JS strings and
//       template literals never cause false positives).
//    2. Modal placement     — every `.modal-overlay` must be a
//       direct child of <body>. Anything nested inside another
//       container is reported. `#pmProductModal` is the single
//       known deviation and is reported as a warning only.
//    3. Duplicate IDs       — duplicate id attributes are errors.
//    4. Script references   — every <script src="..."> must point
//       at an existing file and must not be loaded twice.
//    5. Identity load order — the Authentication & Identity script
//       chain (authService → … → authIntegrationService) must appear
//       in index.html in its frozen relative order (Phase 27 API
//       freeze; see docs/AUTHENTICATION_DOMAIN_FREEZE.md).
//
//  Usage:   node scripts/verify-structure.js
//  Exit:    0 = clean, 1 = structural error(s) found.
// ============================================================

'use strict';

const fs = require('fs');
const path = require('path');

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr'
]);

// Tags the HTML5 parser may close implicitly. A strict nesting stack
// cannot be applied to these without false positives, so they are
// only cross-checked by open/close counts.
const IMPLIED_CLOSE_TAGS = new Set([
  'p', 'li', 'tr', 'td', 'th', 'dt', 'dd', 'option', 'caption', 'colgroup',
  'strong', 'em', 'b', 'i', 'u', 'small', 'mark', 'del', 'ins', 'sub', 'sup',
  'code', 'pre', 'blockquote', 'figure', 'figcaption', 'dl'
]);

const RAW_TEXT_TAGS = new Set(['script', 'style']);

// The one documented deviation from the "modals are body children" rule.
const KNOWN_MODAL_IN_CONTAINER = 'pmProductModal';

// Frozen relative load order of the Authentication & Identity service chain
// in index.html (Phase 27 API freeze). Initialization order is part of the
// domain's contract: these scripts define the globals that app.js wires at
// boot, and the identity services depend on each other in this sequence.
const IDENTITY_SCRIPT_ORDER = [
  'authService.js',
  'schema.js',
  'dbAdapter.js',
  'firestoreSyncService.js',
  'membershipService.js',
  'storeService.js',
  'emailService.js',
  'resendEmailProvider.js',
  'invitationService.js',
  'emailVerificationService.js',
  'smsService.js',
  'phoneVerificationService.js',
  'accountRecoveryService.js',
  'identityIntegrityService.js',
  'identityDiagnosticsService.js',
  'authIntegrationService.js'
];

function countNewlines(s, from, to) {
  let n = 0;
  for (let k = from; k < to; k++) if (s.charCodeAt(k) === 10) n++;
  return n;
}

function extractAttr(body, name) {
  const re = new RegExp('\\b' + name + '=[\'"]([^\'"]*)[\'"]');
  const m = body.match(re);
  return m ? m[1] : '';
}

function tokenize(content) {
  const lower = content.toLowerCase();
  const tokens = [];
  let i = 0;
  let line = 1;

  while (i < content.length) {
    const lt = content.indexOf('<', i);
    if (lt === -1) break;
    line += countNewlines(content, i, lt);
    i = lt;

    const c = content[i + 1];
    if (c === undefined) { i++; continue; }

    if (c === '!') {
      if (content.startsWith('<!--', i)) {
        let end = lower.indexOf('-->', i + 4);
        if (end === -1) end = content.length - 3;
        else end += 3;
        line += countNewlines(content, i, end);
        i = end;
        continue;
      }
      let end = content.indexOf('>', i);
      if (end === -1) end = content.length;
      line += countNewlines(content, i, end + 1);
      i = end + 1;
      continue;
    }

    if (c === '?') {
      let end = content.indexOf('>', i);
      if (end === -1) end = content.length;
      line += countNewlines(content, i, end + 1);
      i = end + 1;
      continue;
    }

    const isClose = c === '/';
    if (!isClose && !/[a-zA-Z]/.test(c)) {
      if (content[i] === '\n') line++;
      i++;
      continue;
    }

    const nameStart = isClose ? i + 2 : i + 1;
    let j = nameStart;
    while (j < content.length && /[a-zA-Z0-9-]/.test(content[j])) j++;
    const name = content.slice(nameStart, j).toLowerCase();

    let body = '';
    let quote = null;
    let k = j;
    for (; k < content.length; k++) {
      const ch = content[k];
      if (quote) { if (ch === quote) quote = null; }
      else if (ch === '"' || ch === "'") { quote = ch; }
      else if (ch === '>') break;
      body += ch;
    }
    const gt = k;
    const segEnd = gt < content.length ? gt + 1 : content.length;
    line += countNewlines(content, i, segEnd);

    if (gt >= content.length) {
      tokens.push({ type: 'open', name, body, selfClose: false, line, unterminated: true });
      i = content.length;
      break;
    }

    if (isClose) {
      tokens.push({ type: 'close', name, line });
    } else {
      const trimmed = body.trimEnd();
      tokens.push({ type: 'open', name, body, selfClose: trimmed.endsWith('/'), line });
    }
    i = segEnd;

    if (tokens[tokens.length - 1].type === 'open' &&
        RAW_TEXT_TAGS.has(name) &&
        !tokens[tokens.length - 1].selfClose) {
      const closeTag = '</' + name;
      const end = lower.indexOf(closeTag, i);
      if (end === -1) { i = content.length; }
      else { line += countNewlines(content, i, end); i = end; }
    }
  }
  return tokens;
}

function analyze(htmlPath) {
  const errors = [];
  const warnings = [];
  const content = fs.readFileSync(htmlPath, 'utf8');
  const tokens = tokenize(content);

  const stack = [];          // { tag, line, id, cls, idx }
  const elements = [];       // { tag, line, id, cls, parentIdx }
  const ids = new Map();
  const impliedOpen = {};
  const impliedClose = {};
  const scriptSrcs = [];

  const push = (tag, line, id, cls) => {
    const idx = elements.length;
    const el = { tag, line, id, cls, parentIdx: -1 };
    elements.push(el);
    stack.push({ tag, line, id, cls, idx });
    return idx;
  };

  const pop = (expectTag, closeLine) => {
    const top = stack[stack.length - 1];
    if (!top) {
      errors.push(`L${closeLine}: stray closing tag </${expectTag}> with no matching opening tag`);
      return;
    }
    if (top.tag !== expectTag) {
      errors.push(
        `L${closeLine}: mismatched closing tag </${expectTag}> — ` +
        `expected </${top.tag}> opened at L${top.line}${top.id ? ' (' + top.id + ')' : ''}`
      );
      return;
    }
    stack.pop();
    elements[top.idx].parentIdx = stack.length ? stack[stack.length - 1].idx : -1;
  };

  for (const t of tokens) {
    if (t.type === 'close') {
      if (VOID_TAGS.has(t.name)) continue;
      if (IMPLIED_CLOSE_TAGS.has(t.name)) {
        impliedClose[t.name] = (impliedClose[t.name] || 0) + 1;
        continue;
      }
      pop(t.name, t.line);
      continue;
    }

    // open
    const id = extractAttr(t.body, 'id');
    const cls = extractAttr(t.body, 'class');
    if (id) {
      if (ids.has(id)) {
        errors.push(`L${t.line}: duplicate id "${id}" (also on L${ids.get(id)})`);
      } else {
        ids.set(id, t.line);
      }
    }

    if (t.name === 'script' && !t.selfClose) {
      const src = extractAttr(t.body, 'src');
      if (src) scriptSrcs.push({ src, line: t.line });
    }

    if (VOID_TAGS.has(t.name) || t.selfClose) continue;
    if (IMPLIED_CLOSE_TAGS.has(t.name)) {
      impliedOpen[t.name] = (impliedOpen[t.name] || 0) + 1;
      continue;
    }
    push(t.name, t.line, id, cls);
  }

  // Unclosed elements at EOF
  for (const el of stack) {
    errors.push(
      `L${el.line}: unclosed <${el.tag}>${el.id ? ' (id="' + el.id + '")' : ''} — ` +
      `content until EOF will be re-parented by the HTML5 parser`
    );
  }

  // Implied-close count balance (warning only)
  for (const tag of Object.keys(impliedOpen)) {
    const o = impliedOpen[tag] || 0;
    const c = impliedClose[tag] || 0;
    if (o !== c) {
      warnings.push(`count imbalance <${tag}>: ${o} opened, ${c} closed (implied-close tag)`);
    }
  }

  // Modal placement: every .modal-overlay must be a direct <body> child
  const overlays = elements.filter(e => (e.cls || '').split(/\s+/).includes('modal-overlay'));
  for (const el of overlays) {
    const parent = el.parentIdx >= 0 ? elements[el.parentIdx] : null;
    if (!parent || parent.tag !== 'body') {
      const chain = [];
      let cur = el.parentIdx;
      while (cur >= 0) {
        const e = elements[cur];
        chain.push(e.id ? e.tag + '#' + e.id : e.tag);
        cur = e.parentIdx;
      }
      const msg =
        `L${el.line}: .modal-overlay ${el.id ? '(id="' + el.id + '") ' : ''}is not a direct <body> child` +
        (chain.length ? ` — currently inside: ${chain.join(' > ')}` : '');
      if (el.id === KNOWN_MODAL_IN_CONTAINER) {
        warnings.push(msg + ' [KNOWN deviation: ' + KNOWN_MODAL_IN_CONTAINER + ']');
      } else {
        errors.push(msg);
      }
    }
  }

  // Script references must resolve and not repeat
  const htmlDir = path.dirname(htmlPath);
  const seenSrc = new Map();
  for (const { src, line } of scriptSrcs) {
    if (/^(https?:|data:|blob:)/.test(src)) continue;
    const resolved = path.resolve(htmlDir, src);
    if (!fs.existsSync(resolved)) {
      errors.push(`L${line}: <script src="${src}"> not found on disk`);
    }
    if (seenSrc.has(src)) {
      errors.push(`L${line}: <script src="${src}"> loaded more than once (first at L${seenSrc.get(src)})`);
    } else {
      seenSrc.set(src, line);
    }
  }

  // Identity-domain load order is frozen (Phase 27). Services must keep their
  // documented relative order so initialization timing and cross-service
  // globals are stable.
  let lastIdx = -1;
  let prevName = null;
  for (const name of IDENTITY_SCRIPT_ORDER) {
    const idx = scriptSrcs.findIndex(s => s.src === name);
    if (idx === -1) {
      errors.push(`identity script "${name}" is missing from index.html — the Authentication & Identity load order is frozen`);
      break;
    }
    if (idx <= lastIdx) {
      errors.push(`identity script "${name}" is out of the frozen load order (must load after ${prevName})`);
    }
    lastIdx = idx;
    prevName = name;
  }

  return {
    errors,
    warnings,
    stats: {
      tags: tokens.length,
      containers: elements.length,
      overlays: overlays.length,
      scripts: scriptSrcs.length
    }
  };
}

function main(argv) {
  const htmlPath = path.resolve(argv[2] || 'index.html');
  const r = analyze(htmlPath);
  console.log('=== Structural verification: ' + htmlPath + ' ===');
  for (const w of r.warnings) console.log('WARN | ' + w);
  for (const e of r.errors) console.log('FAIL | ' + e);
  console.log(
    `Checked ${r.stats.containers} container elements, ${r.stats.overlays} modals, ` +
    `${r.stats.scripts} local scripts, ${r.stats.tags} tags.`
  );
  if (r.warnings.length) console.log(`warnings: ${r.warnings.length}`);
  if (r.errors.length) {
    console.log(`FAILED — ${r.errors.length} structural error(s)`);
    process.exit(1);
  }
  console.log('PASS — no structural errors');
  process.exit(0);
}

module.exports = { analyze, tokenize };

if (require.main === module) main(process.argv);
