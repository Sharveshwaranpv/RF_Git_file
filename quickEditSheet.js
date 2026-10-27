// ============================================================
//  QUICKEDITSHEET.JS  —  Excel-like Inventory Quick Edit grid
// ------------------------------------------------------------
//  True-spreadsheet editing workspace for the Inventory page.
//  Behaviors mirror a desktop spreadsheet (Excel-style):
//    - column letters A..N, row numbers, frozen headers + rownums
//    - real horizontal scrolling across all columns
//    - click selects, double-click types (F2 / keystroke)
//    - Enter/Tab/arrows/Escape keyboard-first navigation
//    - range selection (drag / shift+click / shift+arrows)
//    - copy / cut / paste incl. tab-separated Excel data
//    - undo / redo, cell-level dirty tracking, column resizing
//    - "+ Add Row" creates blank rows that become real products
//      on Save via ProductService.createProduct (validated)
//    - "+ Column" hides/shows any supported model field
//    - dynamic extra rows: a 10-row blank worksheet buffer trails
//      the last used row and grows when the user navigates/types
//      past the end (Excel-style infinite sheet); blank buffer
//      rows never reach Firestore — only populated rows create
//      products on Save
//    - dynamic extra columns: 10 blank placeholder columns (P..Y,
//      past all model columns) accept free-form values in-memory;
//      the buffer grows past Y when used, and column letters keep
//      counting past Z (AA, AB, …). Values in extra columns are
//      spreadsheet-only (never saved to products)
//    - reads/writes ONLY through ProductService (updateProduct /
//      createProduct); no Firestore bypass
//
//  Constraints honored:
//    - no second inventory store; no Firestore bypass
//    - only changed products are written back
//    - no permanent inputs in cells; an overlay input appears
//      only while a cell is actively being edited
//    - read-only / derived columns (ID, Status, Last Updated) are
//      not editable
// ============================================================

(function () {
  'use strict';

  // ── Tuning ────────────────────────────────────────────────
  var ROW_H = 28;
  var HEADER_H = 30;
  var ROWNUM_W = 54;

  // All supported product fields as spreadsheet columns. `visible:false`
  // columns are hidden by the "+ Column" manager (persisted per user).
  // Read-only/derived columns carry type 'ro' and are never editable.
  var COLS = [
    { key: 'name',     label: 'Product',      width: 220, min: 140, max: 480, align: 'left',  type: 'text'                                  },
    { key: 'cat',      label: 'Category',     width: 130, min: 100, max: 320, align: 'left',  type: 'dropdown', dd: 'category'               },
    { key: 'brand',    label: 'Brand',        width: 150, min: 100, max: 320, align: 'left',  type: 'text'                                  },
    { key: 'sub',      label: 'Sub Category', width: 130, min: 100, max: 320, align: 'left',  type: 'text'                                  },
    { key: 'stock',    label: 'Current Stock',width: 90,  min: 70,  max: 220, align: 'right', type: 'int'                                   },
    { key: 'min',      label: 'Min Stock',    width: 90,  min: 70,  max: 220, align: 'right', type: 'int'                                   },
    { key: 'unit',     label: 'Sell Unit',    width: 110, min: 90,  max: 260, align: 'left',  type: 'dropdown', dd: 'unit'                  },
    { key: 'sell',     label: 'Sell ₹',       width: 110, min: 90,  max: 260, align: 'right', type: 'num'                                   },
    { key: 'cost',     label: 'Cost ₹',       width: 110, min: 90,  max: 260, align: 'right', type: 'num'                                   },
    { key: 'gst',      label: 'GST %',        width: 90,  min: 70,  max: 220, align: 'right', type: 'num'                                   },
    { key: 'id',       label: 'Product ID',   width: 90,  min: 80,  max: 240, align: 'left',  type: 'ro'                                    },
    { key: 'rack',     label: 'Location',     width: 110, min: 90,  max: 260, align: 'left',  type: 'text'                                  },
    { key: 'supplier', label: 'Supplier',     width: 130, min: 100, max: 320, align: 'left',  type: 'text'                                  },
    { key: 'status',   label: 'Status',       width: 120, min: 90,  max: 240, align: 'left',  type: 'ro'                                    },
    { key: 'upd',      label: 'Last Updated', width: 150, min: 110, max: 320, align: 'left',  type: 'ro'                                    }
  ];
  var EDITABLE_KEYS = COLS.filter(function (c) { return c.type !== 'ro'; }).map(function (c) { return c.key; });

  // Visible-column layout. Everywhere in this module a column index `c` is
  // the ordinal among *visible* columns, resolved via activeCols()/colAt().
  function activeCols() {
    return COLS.filter(function (c) { return c.visible !== false; });
  }
  function activeCount() { return activeCols().length; }
  function colAt(di) {
    var a = activeCols();
    return a[di] || null;
  }
  function colDiOfKey(key) {
    var a = activeCols();
    for (var i = 0; i < a.length; i++) if (a[i].key === key) return i;
    return -1;
  }
  function colByKey(key) {
    for (var i = 0; i < COLS.length; i++) if (COLS[i].key === key) return COLS[i];
    return null;
  }

  var HIDDEN_KEY = 'storepilot.qe.hiddencols.v1';
  function loadHidden() {
    try {
      var raw = localStorage.getItem(HIDDEN_KEY);
      if (!raw) return;
      var set = JSON.parse(raw) || {};
      COLS.forEach(function (c) { if (set[c.key] === true && c.key !== 'name') c.visible = false; });
    } catch (e) { /* ignore */ }
  }
  function persistHidden() {
    var set = {};
    COLS.forEach(function (c) { if (c.visible === false) set[c.key] = true; });
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(set)); } catch (e) { /* ignore */ }
  }

  // ── State ─────────────────────────────────────────────────
  var rows = [];                 // working model:  {id, rawId, isNew, name, cat, brand, sub, stock, min, unit, sell, cost, gst, rack, supplier, au, active, upd, orig:{…}}
  var origDirty;                 // whether working model diverges
  var errMap = {};               // "r.c" -> message
  var undoStack = [];
  var redoStack = [];
  var cellStatDirty = {};        // "r.c" -> true when that cell differs from its original value

  var sel = { anchorR: -1, anchorC: -1, focusR: -1, focusC: -1 };
  var editing = null;            // {r,c, mode:'text'|'dropdown'}
  var isEditingInputBuilt = false;

  var colWidths = {};            // key -> px
  var catOptionsCache = null;

  var state = {
    open: false,
    windowStart: 0,              // first rendered product row (virtualization)
    windowRows: 40,
    dirtyCount: 0,
    savedCount: 0
  };

  var el = {};
  var SHEET_ID = 'qeSheetRoot';
  var STYLE_ID = 'qeSheetStyles';

  var UNDO_LIMIT = 120;
  var WIDTH_KEY = 'storepilot.qe.colwidths.v1';

  // ── Dynamic worksheet buffer ──────────────────────────────
  // Excel-style blank-space allowance: the sheet always shows blank
  // ROWS / blank placeholder COLUMNS beyond the real data so typing
  // past the edges keeps working instead of clamping to the data.
  // Rows are phantom product rows (never saved while blank); columns
  // hold session-only free-form text in extraCells{} (never saved).
  var BUFFER_ROWS = 10;          // blank rows kept after the last used row
  var BUFFER_COLS = 10;          // default blank placeholder columns past the model columns
  var BUF_DEF_W = 120;           // default width of a blank placeholder column
  var BUF_MIN_W = 60;            // clamp range for resizing placeholder columns
  var BUF_MAX_W = 400;
  var columnBufferCount = BUFFER_COLS;  // current placeholder-column allowance (grows)
  var extraCells = {};                  // "r.c" -> text  (values typed into extra columns)

  // ── CSS (injected once; uses StorePilot theme variables) ──
  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = '' +
      '#' + SHEET_ID + '{position:absolute; inset:0; z-index:40; display:flex; flex-direction:column;' +
      ' background:var(--surface, #ffffff);}'
      + '#qeToolbar{display:flex; align-items:center; gap:6px; padding:8px 12px; border-bottom:1px solid var(--border-md, #e2e8f0);' +
      ' font-size:12px; flex-shrink:0;}'
      + '#qeToolbar .qe-title{font-size:13px; font-weight:700; color:var(--text, #0f172a); margin-right:6px;}'
      + '#qeToolbar .qe-spacer{flex:1;}'
      + '.qe-btn{display:inline-flex; align-items:center; gap:5px; height:26px; padding:0 10px; border-radius:5px; border:1px solid var(--border-md,#cbd5e1);' +
      ' background:var(--surface,#fff); color:var(--text-2,#334155); font-size:12px; font-weight:600; cursor:pointer; transition:background .12s,color .12s; white-space:nowrap;}'
      + '.qe-btn:hover{background:var(--surface-alt,#f1f5f9);}'
      + '.qe-btn:active{transform:translateY(1px);}'
      + '.qe-btn:disabled{opacity:.4; cursor:not-allowed; transform:none;}'
      + '.qe-btn.primary{background:var(--blue,#2563eb); color:#fff; border-color:var(--blue,#2563eb);}'
      + '.qe-btn.primary:hover{background:var(--blue-dark,#1d4ed8);}'
      + '.qe-btn.danger-ghost{color:var(--text-3,#64748b); border-color:transparent; background:transparent;}'
      + '#qeStatusBar{display:flex; align-items:center; gap:14px; padding:4px 12px; font-size:11px; color:var(--text-3,#64748b);' +
      ' border-bottom:1px solid var(--border-light,#eef2f7); flex-shrink:0; min-height:22px;}'
      + '#qeStatusBar .qe-cs{font-weight:700; color:var(--text-2,#334155); min-width:70px;}'
      + '#qeStatusBar .qe-msg{overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1;}'
      + '#qeStatusBar .qe-dirty{color:#b45309; font-weight:600; display:none;}'
      + '#qeScroll{flex:1; min-height:0; overflow:auto; position:relative; background:var(--surface,#fff); font-size:12px; color:var(--text,#0f172a);}'
      + '.qe-grid{position:relative; overflow:hidden;}'
      // column header row (sticky top)
      + '.qe-hdr{position:sticky; top:0; z-index:60; display:flex; height:' + HEADER_H + 'px; background:var(--surface,#fff);' +
      ' border-bottom:1px solid var(--border-md,#cbd5e1);}'
      + '.qe-corner{position:sticky; left:0; z-index:70; width:' + ROWNUM_W + 'px; flex:0 0 ' + ROWNUM_W + 'px;' +
      ' background:var(--surface-alt,#f8fafc); border-right:1px solid var(--border-md,#cbd5e1);}'
      + '.qe-colh{display:flex; align-items:center; padding:0 7px; font-size:11px; font-weight:700; color:var(--text-2,#334155);' +
      ' background:var(--surface-alt,#f8fafc); border-right:1px solid var(--border-light,#eef2f7);' +
      ' letter-spacing:.02em; position:relative; box-sizing:border-box; overflow:hidden; white-space:nowrap; user-select:none;}'
      + '.qe-colh .qe-letter{color:var(--text-3,#64748b); font-weight:700; margin-left:3px; font-size:10px;}'
      + '.qe-resize{position:absolute; top:0; right:-3px; width:7px; height:100%; cursor:col-resize; z-index:5; touch-action:none;}'
      + '.qe-resize:hover{background:rgba(37,99,235,.25);}'
      // rows
      + '.qe-row{position:absolute; left:0; display:flex; align-items:stretch; border-bottom:1px solid var(--border-light,#f1f5f9);}'
      + '.qe-rn{position:sticky; left:0; z-index:20; flex:0 0 ' + ROWNUM_W + 'px; width:' + ROWNUM_W + 'px;' +
      ' display:flex; align-items:center; justify-content:center; font-size:11px; color:var(--text-3,#64748b);' +
      ' background:var(--surface,#fff); border-right:1px solid var(--border-md,#cbd5e1); box-sizing:border-box; user-select:none;}'
      + '.qe-cell{display:flex; align-items:center; padding:0 7px; box-sizing:border-box; overflow:hidden; white-space:nowrap;' +
      ' font-family:var(--font,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif); font-size:12px; color:var(--text,#0f172a);' +
      ' border-right:1px solid var(--border-light,#f1f5f9); position:relative; user-select:none; cursor:cell;}'
      + '.qe-cell.num{justify-content:flex-end; font-family:var(--mono,ui-monospace,SFMono-Regular,Menlo,monospace); font-size:12px;}'
      + '.qe-cell.ro{color:var(--text-3,#64748b); font-size:11.5px; cursor:default;}'
      + '.qe-cell.ro.status{font-weight:600; font-size:10.5px; letter-spacing:.04em;}'
      + '.qe-cell.dirty::after{content:""; position:absolute; left:2px; top:2px; width:6px; height:6px; border-radius:50%; background:#f59e0b;}'
      + '.qe-cell.dirty{background:rgba(245,158,11,.06);}'
      + '.qe-cell.error{background:rgba(239,68,68,.10); box-shadow:inset 3px 0 0 #ef4444;}'
      + '.qe-cell.locked{background:var(--surface-alt,#f8fafc); cursor:not-allowed;}'
      + '.qe-cell.sel{background:rgba(59,130,246,.10);}'
      + '.qe-cell.anchor{box-shadow:inset 0 0 0 2px #2563eb; z-index:3;}'
      + '.qe-hdr .qe-colh.hl{background:#e8f0fe;}'
      + '.qe-row .qe-rn.rn-anchor{color:#2563eb; font-weight:700;}'
      // edit overlay
      + '.qe-input{position:absolute; left:0; top:0; width:100%; height:100%; box-sizing:border-box; margin:0; padding:0 6px;' +
      ' font:inherit; color:inherit; background:#fff; border:2px solid #2563eb; outline:none; z-index:80; border-radius:0;}'
      + '.qe-select{position:absolute; left:0; top:0; width:100%; height:100%; box-sizing:border-box; margin:0; padding:0 4px;' +
      ' font:inherit; color:inherit; background:#fff; border:2px solid #2563eb; outline:none; z-index:80; border-radius:0; cursor:pointer;}'
      // highlight active row/column number when a column is selected
      + '.qe-rn.hl{background:#e8f0fe; color:#2563eb;}'
      + '.qe-row.dirty-row .qe-rn{color:#b45309;}'
      + '.qe-rn.qe-rn-new{background:#fef9c3; border-left:3px solid var(--blue,#2563eb); color:#92400e;}'
      // blank placeholder columns (P..Y +) — visually distinct from model columns
      + '.qe-bufcolh{display:flex; align-items:center; padding:0 7px; font-size:11px; font-weight:700; color:var(--text-3,#94a3b8);' +
      ' background:var(--surface-alt,#f8fafc); border-right:1px dashed var(--border-light,#cbd5e1);' +
      ' letter-spacing:.02em; position:relative; box-sizing:border-box; overflow:hidden; white-space:nowrap; user-select:none;}'
      + '.qe-bufcolh .qe-letter{color:var(--text-3,#64748b); font-weight:700; margin-left:3px; font-size:10px;}'
      + '.qe-cell.buf{color:var(--text-3,#64748b);}'
      // focus sink (offscreen) so keystrokes are captured after clicking a cell
      + '#qeFocusSink{position:fixed; left:-9999px; top:-9999px; width:1px; height:1px; opacity:0; border:0; padding:0;}'
      + '.qe-hint{color:var(--text-3,#64748b); font-size:11px; display:inline-flex; gap:4px; align-items:center; margin-left:4px;}'
      + '.qe-hint kbd{background:var(--surface-alt,#f1f5f9); border:1px solid var(--border-md,#cbd5e1); border-radius:3px;' +
      ' padding:0 4px; font-size:10px; font-family:var(--mono,ui-monospace,Menlo,monospace);}'
      + '#qeColMenu{position:absolute; top:34px; right:150px; z-index:90; flex-direction:column; gap:2px; padding:8px;' +
      ' background:var(--surface,#fff); border:1px solid var(--border-md,#cbd5e1); border-radius:8px;' +
      ' box-shadow:0 8px 24px rgba(15,23,42,.14); min-width:220px; max-height:74vh; overflow:auto;}'
      + '#qeColMenu .qe-colmenu-title{font-size:11px; font-weight:700; color:var(--text-2,#334155); padding:2px 4px 6px; border-bottom:1px solid var(--border-light,#eef2f7); margin-bottom:4px;}'
      + '#qeColMenu .qe-colmenu-item{display:flex; align-items:center; gap:7px; padding:4px 6px; font-size:12px; color:var(--text,#0f172a); cursor:pointer; border-radius:5px;}'
      + '#qeColMenu .qe-colmenu-item:hover{background:var(--surface-alt,#f1f5f9);}'
      + '#qeColMenu .qe-colmenu-item input{accent-color:var(--blue,#2563eb); cursor:pointer;}'
      + '#qeColMenu .qe-colmenu-item input:disabled{cursor:not-allowed;}'
      + '#qeColMenu > .qe-btn{align-self:flex-end; margin-top:4px;}';
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }

  // ── Helpers ───────────────────────────────────────────────
  function elById(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function toast(msg, type) {
    if (typeof UIRenderer !== 'undefined' && UIRenderer.showToast) UIRenderer.showToast(msg, type || 'default');
  }

  function columnLetter(c) {
    var letters = '';
    c = c + 1;
    while (c > 0) { var rem = (c - 1) % 26; letters = String.fromCharCode(65 + rem) + letters; c = Math.floor((c - 1) / 26); }
    return letters;
  }

  function cellRef(r, c) { return columnLetter(c) + (r + 1); }

  function normalizeCellCompareValue(val) {
    if (typeof val === 'number') return String(val);
    return String(val == null ? '' : val).trim();
  }

  function colBounds(key) {
    for (var i = 0; i < COLS.length; i++) {
      if (COLS[i].key === key) return { min: COLS[i].min || 60, max: COLS[i].max || 400, def: COLS[i].width || 100 };
    }
    return { min: 60, max: 400, def: 100 };
  }

  function colWidth(key) {
    var b = colBounds(key);
    var w = (typeof colWidths[key] === 'number' && colWidths[key] >= b.min) ? colWidths[key] : b.def;
    w = Math.max(b.min, Math.min(b.max, w));
    return w;
  }

  function persistWidths() {
    try { localStorage.setItem(WIDTH_KEY, JSON.stringify(colWidths)); } catch (e) { /* ignore */ }
  }

  function loadWidths() {
    try {
      var raw = localStorage.getItem(WIDTH_KEY);
      if (raw) colWidths = JSON.parse(raw) || {};
    } catch (e) { colWidths = {}; }
  }

  function unitLabel(unitId) {
    if (typeof Schema !== 'undefined' && Schema.UNITS && Schema.UNITS[unitId]) return Schema.UNITS[unitId].label;
    return unitId || 'Piece';
  }

  function formatUpd(iso) {
    if (!iso) return '-';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    try {
      return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ' ' +
        d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
    } catch (e) { return '-'; }
  }

  function statusLabel(row) {
    if (!row.active) return { label: 'Inactive', color: '#6b7280' };
    var stock = parseInt(row.stock, 10) || 0;
    var min = parseInt(row.min, 10);
    if (isNaN(min) || min === null || min === undefined) min = 5;
    if (stock === 0) return { label: 'Out of Stock', color: '#ef4444' };
    if (stock <= min) return { label: 'Low Stock', color: '#f59e0b' };
    return { label: 'In Stock', color: '#10b981' };
  }

  function categoryOptions() {
    if (catOptionsCache) return catOptionsCache;
    var cats = {};
    // Canonical StorePilot category registry first — every valid category
    // must be selectable, not just the ones already used by products.
    if (typeof CategoryService !== 'undefined' && CategoryService.getAllCategories) {
      (CategoryService.getAllCategories(false) || []).forEach(function (cat) { if (cat && cat.name) cats[cat.name] = true; });
    } else if (typeof ProductService !== 'undefined' && ProductService.getCategories) {
      (ProductService.getCategories() || []).forEach(function (cat) { if (cat && cat.name) cats[cat.name] = true; });
    }
    // Always union with the categories actually present on products so no
    // existing product's category is ever orphaned out of the dropdown.
    if (typeof ProductService !== 'undefined' && ProductService.getCategoryNames) {
      (ProductService.getCategoryNames() || []).forEach(function (n) { if (n) cats[n] = true; });
    }
    var list = Object.keys(cats).sort(function (a, b) { return a.localeCompare(b); });
    if (list.length === 0) list = ['Hardware', 'Electrical', 'Plumbing', 'Paint', 'Fasteners', 'Welding'];
    catOptionsCache = list;
    return list;
  }

  function unitOptions(row) {
    var ids = (row.au && row.au.length ? row.au : [row.unit || 'piece']);
    return ids.map(function (id) { return { id: id, label: unitLabel(id) }; });
  }

  // ── Product snapshot into working rows ────────────────────
  function loadProducts() {
    rows = [];
    errMap = {};
    undoStack = [];
    redoStack = [];
    cellStatDirty = {};
    catOptionsCache = null;
    columnBufferCount = BUFFER_COLS;
    extraCells = {};

    var products = (typeof ProductService !== 'undefined' && ProductService.getAllProducts) ? ProductService.getAllProducts() : [];
    products.sort(function (a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' });
    });

    products.forEach(function (p) {
      var au = (p.allowedUnits || [])
        .map(function (u) { return u.unitId || u.unit; })
        .filter(Boolean);
      var unit = p.defaultSellingUnit || 'piece';
      if (au.indexOf(unit) === -1 && au.length) unit = au[0];

      var row = {
        id: p.id,
        rawId: p._rawId,
        isNew: false,
        name: String(p.name || '').trim(),
        cat: String(p._cat || p.categoryId || '').trim(),
        brand: String(p.brand || 'Generic').trim(),
        sub: String(p._subCat || p.subCat || p.subCategory || '').trim(),
        stock: String(p.currentStock === null || p.currentStock === undefined ? 0 : parseFloat(p.currentStock) || 0),
        min: String(p.minStock === null || p.minStock === undefined ? 5 : parseFloat(p.minStock) || 0),
        sell: String(p.sellingPrice === null || p.sellingPrice === undefined ? 0 : parseFloat(p.sellingPrice) || 0),
        cost: String(p.purchasePrice === null || p.purchasePrice === undefined ? 0 : parseFloat(p.purchasePrice) || 0),
        gst: String(p.gst === null || p.gst === undefined ? 18 : parseFloat(p.gst) || 0),
        unit: unit,
        au: au,
        rack: String(p._rack || p.rack || '').trim(),
        supplier: String(p.supplier || '').trim(),
        active: p.isActive !== false,
        upd: p.updatedAt || null
      };
      row.orig = {
        name: row.name, cat: row.cat, brand: row.brand, sub: row.sub,
        stock: row.stock, min: row.min, sell: row.sell, cost: row.cost, gst: row.gst, unit: row.unit,
        rack: row.rack, supplier: row.supplier
      };
      rows.push(row);
    });

    // Always keep a blank worksheet buffer below the last used row so the
    // grid extends past the data (Excel-style typing area). Blank trailing
    // rows are isNew=true with unchanged defaults, so rowHasChanges() stays
    // false and Save skips them entirely — they can never reach Firestore.
    ensureRowBuffer();

    state.dirtyCount = 0;
    state.savedCount = 0;
    likelyClean();
    if (el.msg) {
      el.msg.textContent = actualProductCount() + ' products loaded · worksheet ' + rows.length + ' rows · edit cells and click Save Changes';
      el.msg.style.color = '';
    }
  }

  // ── Dynamic worksheet helpers ─────────────────────────────
  // A blank (isNew, unchanged) worksheet row. Never saved because
  // rowHasChanges() compares every normalized field against its own
  // orig snapshot, and a pristine blank matches exactly.
  function makeBlankRow() {
    var row = {
      id: '',
      rawId: null,
      isNew: true,
      name: '', cat: '', brand: '', sub: '',
      stock: '0', min: '5', sell: '0', cost: '0', gst: '18',
      unit: 'piece', au: ['piece'],
      rack: '', supplier: '',
      active: true,
      upd: null
    };
    row.orig = {
      name: row.name, cat: row.cat, brand: row.brand, sub: row.sub,
      stock: row.stock, min: row.min, sell: row.sell, cost: row.cost, gst: row.gst, unit: row.unit,
      rack: row.rack, supplier: row.supplier
    };
    return row;
  }

  // Highest row the user actually uses: a real product (isNew=false)
  // or any row whose cells were edited. Everything above it is a blank
  // buffer row.
  function lastUsedRow() {
    for (var r = rows.length - 1; r >= 0; r--) {
      if (rowHasChanges(r)) return r;
      if (!rows[r].isNew) return r;
    }
    return -1;
  }

  // Products count = rows that were ever persisted (buffer blanks and
  // not-yet-saved "+ Add Row" rows are isNew=true).
  function actualProductCount() {
    var n = 0;
    for (var i = 0; i < rows.length; i++) if (!rows[i].isNew) n++;
    return n;
  }

  // Grow-only maintenance: guarantees at least BUFFER_ROWS blank rows
  // trail the last used row (never shrinks mid-session).
  function ensureRowBuffer() {
    var last = lastUsedRow();
    var have = last < 0 ? rows.length : (rows.length - 1 - last);
    var need = Math.max(0, BUFFER_ROWS - have);
    for (var i = 0; i < need; i++) rows.push(makeBlankRow());
  }

  function growRowsTo(n) {
    while (rows.length < n) rows.push(makeBlankRow());
  }

  // Visible model columns + the blank placeholder allowance. A column
  // index >= activeCount() is an extra worksheet column.
  function worksheetColumnCount() { return activeCount() + columnBufferCount; }

  function bufferColKey(idxIntoBuffer) {
    return '_buf_' + columnLetter(activeCount() + idxIntoBuffer);
  }

  function bufferColWidth(idxIntoBuffer) {
    var key = bufferColKey(idxIntoBuffer);
    var w = (typeof colWidths[key] === 'number' && colWidths[key] >= BUF_MIN_W) ? colWidths[key] : BUF_DEF_W;
    return Math.max(BUF_MIN_W, Math.min(BUF_MAX_W, w));
  }

  // Uniform width lookup across model columns and buffer columns.
  function colWidthAt(ci) {
    var a = activeCols();
    if (ci < a.length) return colWidth(a[ci].key);
    return bufferColWidth(ci - a.length);
  }

  // Extend the placeholder allowance so worksheet column `n` exists.
  function growColumnsTo(n) {
    if (n > worksheetColumnCount()) {
      // Grow in whole BUFFER_COLS chunks so the user always gets a full block
      // of blank placeholder columns at once, never a single ragged column.
      var need = n - activeCount();
      columnBufferCount = Math.max(columnBufferCount, Math.ceil(need / BUFFER_COLS) * BUFFER_COLS);
    }
  }

  // Highest extra (placeholder) column holding a value, or -1. Used by the
  // End key so it behaves like Excel (last used column).
  function lastUsedColumn() {
    var last = -1;
    Object.keys(extraCells).forEach(function (k) {
      var p = k.split('.');
      var c = parseInt(p[1], 10);
      if (!isNaN(c) && c > last) last = c;
    });
    return last >= 0 ? last : (activeCount() - 1);
  }

  // Session-only storage for values typed into extra worksheet columns.
  function getExtra(r, c) {
    var v = extraCells[r + '.' + c];
    return (v === undefined || v === null) ? '' : String(v);
  }

  function setExtra(r, c, value) {
    var key = r + '.' + c;
    var v = (value == null ? '' : String(value));
    if (v === '') { if (key in extraCells) delete extraCells[key]; }
    else extraCells[key] = v;
  }

  function totalHeight() { return HEADER_H + rows.length * ROW_H; }
  function totalWidth() {
    var w = ROWNUM_W;
    activeCols().forEach(function (c) { w += colWidth(c.key); });
    for (var b = 0; b < columnBufferCount; b++) w += bufferColWidth(b);
    return w;
  }

  // ── DOM scaffold ──────────────────────────────────────────
  function buildScaffold() {
    loadWidths();
    loadHidden();
    var inv = elById('inventoryView');
    if (!inv) return;
    if (elById(SHEET_ID)) return;

    var root = document.createElement('div');
    root.id = SHEET_ID;
    root.style.display = 'none';
    root.innerHTML =
      '<div id="qeToolbar">' +
        '<button type="button" class="qe-btn danger-ghost" id="qeExitBtn" title="Exit Quick Edit"><i class="ti ti-arrow-bar-left"></i> Exit</button>' +
        '<span class="qe-title">Quick Edit</span>' +
        '<span class="qe-hint"><kbd>Ctrl/Cmd+Z</kbd> undo &nbsp; <kbd>C</kbd>/<kbd>V</kbd> copy/paste &nbsp; double-click or <kbd>F2</kbd> to edit</span>' +
        '<span class="qe-spacer"></span>' +
        '<button type="button" class="qe-btn" id="qeAddRowBtn" title="Append a new blank product row"><i class="ti ti-plus"></i> Add Row</button>' +
        '<button type="button" class="qe-btn" id="qeColBtn" title="Show / hide columns"><i class="ti ti-columns-3"></i> Columns</button>' +
        '<div id="qeColMenu" style="display:none;">' +
        '</div>' +
        '<button type="button" class="qe-btn" id="qeUndoBtn" title="Undo (Ctrl/Cmd+Z)"><i class="ti ti-arrow-back-up"></i> Undo</button>' +
        '<button type="button" class="qe-btn" id="qeRedoBtn" title="Redo (Ctrl/Cmd+Y / Ctrl/Cmd+Shift+Z)"><i class="ti ti-arrow-forward-up"></i> Redo</button>' +
        '<button type="button" class="qe-btn" id="qeCancelBtn">Cancel</button>' +
        '<button type="button" class="qe-btn primary" id="qeSaveBtn" disabled>Save Changes</button>' +
      '</div>' +
      '<div id="qeStatusBar">' +
        '<span class="qe-cs" id="qeCellRef">Ready</span>' +
        '<span class="qe-msg" id="qeMsg">Loading products&#8230;</span>' +
        '<span class="qe-dirty" id="qeDirtyIndicator"></span>' +
      '</div>' +
      '<div id="qeScroll">' +
        '<div class="qe-grid" id="qeGrid"></div>' +
      '</div>' +
      '<input id="qeFocusSink" type="text" autocomplete="off" spellcheck="false" />';

    inv.appendChild(root);

    el.root = root;
    el.toolbar = elById('qeToolbar');
    el.statusBar = elById('qeStatusBar');
    el.cellRef = elById('qeCellRef');
    el.msg = elById('qeMsg');
    el.dirty = elById('qeDirtyIndicator');
    el.scroll = elById('qeScroll');
    el.grid = elById('qeGrid');
    el.focusSink = elById('qeFocusSink');

    elById('qeExitBtn').addEventListener('click', exitPressed);
    elById('qeCancelBtn').addEventListener('click', exitPressed);
    elById('qeSaveBtn').addEventListener('click', function () { save(); });
    elById('qeAddRowBtn').addEventListener('click', function () { addRow(); });
    el.worksheetInfo = document.createElement('span');
    el.worksheetInfo.className = 'qe-hint';
    el.worksheetInfo.id = 'qeWorksheetInfo';
    el.worksheetInfo.style.marginLeft = 'auto';
    el.worksheetInfo.title = 'Blank rows/columns past the data are part of the worksheet — they are never saved unless you fill them in.';
    elById('qeStatusBar').insertBefore(el.worksheetInfo, el.dirty);
    elById('qeColBtn').addEventListener('click', toggleColumnMenu);
    el.undoBtn = elById('qeUndoBtn');
    el.redoBtn = elById('qeRedoBtn');
    el.undoBtn.addEventListener('click', function () { undo(); });
    el.redoBtn.addEventListener('click', function () { redo(); });

    el.scroll.addEventListener('scroll', onScroll);
    el.scroll.addEventListener('wheel', onWheel);
    el.grid.addEventListener('mousedown', onGridMouseDown);
    el.grid.addEventListener('dblclick', onGridDblClick);
  }

  // ── Column manager ("+ Columns") ──────────────────────────
  function toggleColumnMenu() {
    if (!el.root) return;
    var menu = elById('qeColMenu');
    if (!menu) return;
    if (menu.style.display !== 'none') { menu.style.display = 'none'; return; }
    menu.innerHTML = '';
    var heading = document.createElement('div');
    heading.className = 'qe-colmenu-title';
    heading.textContent = 'Columns — tick to show';
    menu.appendChild(heading);
    COLS.forEach(function (c) {
      var disabled = c.key === 'name';
      var label = document.createElement('label');
      label.className = 'qe-colmenu-item';
      var chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = c.visible !== false;
      chk.disabled = disabled;
      chk.dataset.col = c.key;
      chk.addEventListener('change', function () { applyColumnVisibility(c.key, chk.checked); });
      label.appendChild(chk);
      var span = document.createElement('span');
      span.textContent = c.label + (c.type === 'ro' ? ' (read-only)' : '');
      label.appendChild(span);
      menu.appendChild(label);
    });
    var done = document.createElement('button');
    done.type = 'button';
    done.className = 'qe-btn';
    done.textContent = 'Done';
    done.addEventListener('click', function () { menu.style.display = 'none'; });
    menu.appendChild(done);
    menu.style.display = 'flex';
  }

  function applyColumnVisibility(key, show) {
    var col = colByKey(key);
    if (!col || col.key === 'name') return;
    col.visible = show !== false;
    persistHidden();
    // Column layout changed → delta indices are no longer trustworthy.
    undoStack = [];
    redoStack = [];
    state.dirtyCount = countDirty();
    renderHeader();
    renderRows();
    hideEdit();
    if (sel.focusC >= activeCount()) setFocus(sel.focusR, activeCount() - 1, false);
    el.msg.textContent = show ? 'Column "' + col.label + '" shown' : 'Column "' + col.label + '" hidden';
    el.msg.style.color = '';
  }

  // ── Add Row ───────────────────────────────────────────────
  function addRow() {
    if (!state.open) return;
    // Insert directly under the last used row (Excel behaviour) so the button
    // lands in the blank buffer area, not after rows the user cannot see yet.
    var r = lastUsedRow() + 1;
    rows.splice(r, 0, makeBlankRow());
    // Keep the blank allowance at BUFFER_ROWS past the used range.
    ensureRowBuffer();
    state.dirtyCount = countDirty();
    renderRows();
    updateStatus();
    var c = colDiOfKey('name');
    setFocus(r, c >= 0 ? c : 0, false);
    el.msg.textContent = 'Added row ' + (r + 1) + ' — fill it in, then Save Changes to create the product';
    el.msg.style.color = '';
  }

  // ── Header ────────────────────────────────────────────────
  // Grid size must always track the CURRENT dataset. renderHeader() (column
  // layout changes) and renderRows() (every dataset/window change) both call
  // this so the scroll area physically covers every row. Without this, any
  // row-count change after the initial header build (products loaded later,
  // "+ Add Row") left the scrollable area sized for the OLD count — the sheet
  // could report N products loaded while the scrollbar only covered fewer.
  function syncGridSize() {
    if (!el.grid) return;
    el.grid.style.width = totalWidth() + 'px';
    el.grid.style.height = totalHeight() + 'px';
  }

  function renderHeader() {
    state.lastRenderedFirst = -1;
    state.lastRenderedLast = -1;
    var html = '<div class="qe-hdr" style="width:' + totalWidth() + 'px;">' +
      '<div class="qe-corner"></div>';
    activeCols().forEach(function (c, ci) {
      html += '<div class="qe-colh" data-ci="' + ci + '" style="width:' + colWidth(c.key) + 'px; flex:0 0 ' + colWidth(c.key) + 'px;">' +
        esc(c.label) + '<span class="qe-letter">' + columnLetter(ci) + '</span>' +
        '<div class="qe-resize" data-resize="' + ci + '"></div></div>';
    });
    // Blank placeholder columns (P..Y and beyond on growth). Deliberately NOT
    // `.qe-colh` so the "+ Column" manager and its header-count assertions keep
    // counting the 15 real model columns.
    for (var b = 0; b < columnBufferCount; b++) {
      var bci = activeCount() + b;
      var bw = bufferColWidth(b);
      html += '<div class="qe-bufcolh" data-ci="' + bci + '" style="width:' + bw + 'px; flex:0 0 ' + bw + 'px;">' +
        '<span class="qe-letter">' + columnLetter(bci) + '</span>' +
        '<div class="qe-resize" data-resize="' + bci + '"></div></div>';
    }
    html += '</div>';
    el.grid.innerHTML = html;
    syncGridSize();

    el.grid.querySelectorAll('.qe-resize').forEach(function (rz) {
      rz.addEventListener('mousedown', onResizeStart);
    });
  }

  // ── Virtual rows ──────────────────────────────────────────
  function visibleWindow() {
    var st = el.scroll ? el.scroll.scrollTop : 0;
    var client = (el.scroll && el.scroll.clientHeight) || 12 * ROW_H;
    var first = Math.max(0, Math.floor((st - HEADER_H) / ROW_H));
    var last = Math.min(rows.length, Math.ceil((st + client - HEADER_H) / ROW_H));
    if (last <= first) last = Math.min(rows.length, first + 1); // guard: at least one row
    // NOTE: no focus-driven re-centering here. setFocus() always scrolls first
    // via ensureVisible(), so the scroll-driven window below always contains the
    // focused row. Re-centering on the focused cell here was the real-browser
    // bug: scrolling away from the focused row snapped the rendered window back
    // to the focus band, so rows beyond it were never reachable ("sheet stops
    // at row ~69" even though 203 were loaded).
    state.windowStart = first;
    state.windowRows = Math.max(20, last - first);
    return { first: first, last: last, over: Math.max(0, last - first) };
  }

  function renderRows(force) {
    syncGridSize();
    var v = visibleWindow();
    var over = 12;
    var first = Math.max(0, v.first - over);
    var last = Math.min(rows.length, v.last + over);
    if (!force && state.lastRenderedFirst === first && state.lastRenderedLast === last) {
      refreshAll();
      return;
    }
    state.lastRenderedFirst = first;
    state.lastRenderedLast = last;

    // Remove old virtual rows, keep header (index 0 child)
    var grid = el.grid;
    var hdr = grid.children[0];
    while (grid.children.length > 1) grid.removeChild(grid.lastChild);

    for (var i = first; i < last; i++) {
      grid.appendChild(buildRowEl(i));
    }

    refreshAll();
  }

  function buildRowEl(i) {
    var row = rows[i];
    var rowEl = document.createElement('div');
    rowEl.className = 'qe-row';
    rowEl.dataset.r = i;
    rowEl.style.top = (HEADER_H + i * ROW_H) + 'px';
    rowEl.style.height = ROW_H + 'px';
    rowEl.style.width = totalWidth() + 'px';

    var rn = document.createElement('div');
    rn.className = 'qe-rn' + (row.isNew ? ' qe-rn-new' : '');
    rn.textContent = i + 1;
    rowEl.appendChild(rn);

    activeCols().forEach(function (c, ci) {
      var cell = document.createElement('div');
      cell.className = 'qe-cell' + (c.align === 'right' ? ' num' : '') + (c.type === 'ro' ? ' ro' : '');
      cell.dataset.r = i;
      cell.dataset.c = ci;
      cell.style.width = colWidth(c.key) + 'px';
      cell.style.flex = '0 0 ' + colWidth(c.key) + 'px';
      cell.textContent = displayValue(i, ci);
      rowEl.appendChild(cell);
    });

    // Blank placeholder cells for the extra worksheet columns (P..Y +).
    for (var b = 0; b < columnBufferCount; b++) {
      var bci = activeCount() + b;
      var bw = bufferColWidth(b);
      var bcell = document.createElement('div');
      bcell.className = 'qe-cell buf';
      bcell.dataset.r = i;
      bcell.dataset.c = bci;
      bcell.style.width = bw + 'px';
      bcell.style.flex = '0 0 ' + bw + 'px';
      bcell.textContent = displayValue(i, bci);
      rowEl.appendChild(bcell);
    }

    return rowEl;
  }

  function displayValue(r, c) {
    var row = rows[r];
    if (!row) return '';
    if (c >= activeCount()) return getExtra(r, c);
    var col = colAt(c);
    if (!col) return '';
    switch (col.key) {
      case 'name': return row.name;
      case 'cat': return row.cat;
      case 'brand': return row.brand;
      case 'sub': return row.sub;
      case 'stock': return row.stock;
      case 'min': return row.min;
      case 'sell': return row.sell;
      case 'cost': return row.cost;
      case 'gst': return row.gst;
      case 'unit': return unitLabel(row.unit);
      case 'id':
        if (row.isNew) return '—';
        return row.rawId !== null && row.rawId !== undefined && row.rawId !== '' ? 'prod_' + row.rawId : (row.id || '—');
      case 'rack': return row.rack;
      case 'supplier': return row.supplier;
      case 'status': return statusLabel(row).label;
      case 'upd': return formatUpd(row.upd);
      default: return '';
    }
  }

  function isCellEditable(r, c) {
    if (!rows[r]) return false;
    if (c >= activeCount()) return true; // extra worksheet columns accept free-form text
    var col = colAt(c);
    return !!col && col.type !== 'ro';
  }

  function cellDiffers(row, key) {
    var orig = row.orig;
    if (!orig) return false;
    if (key === 'id' || key === 'status' || key === 'upd') return false;
    return normalizeCellCompareValue(row[key]) !== normalizeCellCompareValue(orig[key]);
  }

  function refreshCellText(r, c) {
    var rowEl = el.grid.querySelector('.qe-row[data-r="' + r + '"]');
    if (!rowEl) return;
    var cell = rowEl.querySelector('.qe-cell[data-c="' + c + '"]');
    if (cell) {
      cell.textContent = displayValue(r, c);
      var col = colAt(c);
      if (col) cell.classList.toggle('dirty', cellDiffers(rows[r], col.key));
    }
    if (c === colDiOfKey('upd') || c === colDiOfKey('cat')) {
      var rn = rowEl.querySelector('.qe-rn');
      if (rn) rn.classList.toggle('dirty-row', rowHasChanges(r));
    }
  }

  function cellEl(r, c) {
    var rowEl = el.grid.querySelector('.qe-row[data-r="' + r + '"]');
    if (!rowEl) return null;
    return rowEl.querySelector('.qe-cell[data-c="' + c + '"]');
  }

  function refreshAll() {
    var grid = el.grid;
    Array.prototype.forEach.call(grid.querySelectorAll('.qe-row'), function (rowEl) {
      var r = parseInt(rowEl.dataset.r, 10);
      var rn = rowEl.querySelector('.qe-rn');
      if (rn) {
        rn.classList.remove('sel', 'hl', 'rn-anchor');
        if (rowHasChanges(r)) rn.classList.add('dirty-row');
        if (r === sel.focusR) rn.classList.add('rn-anchor');
        if (r === sel.focusR) rn.classList.add('hl');
      }
      Array.prototype.forEach.call(rowEl.querySelectorAll('.qe-cell'), function (cell) {
        var c = parseInt(cell.dataset.c, 10);
        cell.classList.remove('sel', 'anchor', 'error');
        var ck = colAt(c);
        cell.classList.toggle('dirty', ck ? cellDiffers(rows[r], ck.key) : false);
        if (inSelection(r, c)) cell.classList.add('sel');
        if (r === sel.focusR && c === sel.focusC) cell.classList.add('anchor');
        var key = r + '.' + c;
        if (errMap[key]) cell.classList.add('error');
        cell.title = errMap[key] || '';
      });
    });
    updateStatus();
    updateButtons();
  }

  function inSelection(r, c) {
    var a = sel.anchorR, b = sel.focusR, x = sel.anchorC, y = sel.focusC;
    if (a < 0 || b < 0) return false;
    var rMin = Math.min(a, b), rMax = Math.max(a, b);
    var cMin = Math.min(x, y), cMax = Math.max(x, y);
    return r >= rMin && r <= rMax && c >= cMin && c <= cMax;
  }

  function rowHasChanges(r) {
    var row = rows[r];
    if (!row) return false;
    return normalizeCellCompareValue(row.name) !== row.orig.name ||
      normalizeCellCompareValue(row.cat) !== row.orig.cat ||
      normalizeCellCompareValue(row.brand) !== row.orig.brand ||
      normalizeCellCompareValue(row.sub) !== row.orig.sub ||
      normalizeCellCompareValue(row.stock) !== row.orig.stock ||
      normalizeCellCompareValue(row.min) !== row.orig.min ||
      normalizeCellCompareValue(row.sell) !== row.orig.sell ||
      normalizeCellCompareValue(row.cost) !== row.orig.cost ||
      normalizeCellCompareValue(row.gst) !== row.orig.gst ||
      normalizeCellCompareValue(row.unit) !== row.orig.unit ||
      normalizeCellCompareValue(row.rack) !== row.orig.rack ||
      normalizeCellCompareValue(row.supplier) !== row.orig.supplier;
  }

  // ── Selection ─────────────────────────────────────────────
  function setFocus(r, c, extend) {
    // Navigating/typing past the current grid edge grows the worksheet
    // (dynamic extra rows / extra columns), Excel-style.
    r = Math.max(0, r);
    var rowsGrew = false;
    if (r >= rows.length) { growRowsTo(r + 1); rowsGrew = true; }
    r = Math.min(rows.length - 1, r);
    c = Math.max(0, c);
    var colCountBefore = worksheetColumnCount();
    if (c >= worksheetColumnCount()) growColumnsTo(c + 1);
    c = Math.min(worksheetColumnCount() - 1, c);
    if (worksheetColumnCount() !== colCountBefore) renderHeader();
    if (extend && sel.anchorR >= 0) {
      sel.focusR = r; sel.focusC = c;
    } else {
      sel.anchorR = sel.focusR = r;
      sel.anchorC = sel.focusC = c;
    }
    // The grid element must be resized BEFORE scrolling, otherwise scrollTop is
    // clamped against the pre-growth scrollHeight and the focus lands on the old
    // bottom edge instead of the newly grown row.
    if (rowsGrew || colCountBefore !== worksheetColumnCount()) syncGridSize();
    ensureVisible(r, c);
    renderRows();
    updateStatus();
    hideEdit();
  }

function ensureVisible(r, c) {
    if (!el.scroll) return;
    var st = el.scroll.scrollTop;
    var client = el.scroll.clientHeight || 12 * ROW_H;
    var top = HEADER_H + r * ROW_H;
    var bottom = top + ROW_H;
    if (top < st + HEADER_H) el.scroll.scrollTop = top - HEADER_H - 2;
    else if (bottom > st + client) el.scroll.scrollTop = bottom - client + 2;
    ensureHorizontal(c);
  }

  function ensureHorizontal(c) {
    if (!el.scroll || c < 0) return;
    var left = ROWNUM_W;
    for (var i = 0; i < c; i++) left += colWidthAt(i);
    var right = left + colWidthAt(c);
    var sl = el.scroll.scrollLeft;
    var cw = el.scroll.clientWidth;
    if (left < sl + ROWNUM_W) el.scroll.scrollLeft = Math.max(0, left - ROWNUM_W - 2);
    else if (right > sl + cw) el.scroll.scrollLeft = right - cw + 2;
  }

  // ── Editing ───────────────────────────────────────────────
  function hideEdit() {
    if (isEditingInputBuilt) {
      if (el.editInput) el.editInput.remove();
      if (el.editSelect) el.editSelect.remove();
      el.editInput = null;
      el.editSelect = null;
      isEditingInputBuilt = false;
      editing = null;
    }
  }

  function startEditing(r, c, replaceWith) {
    if (!rows[r] || !isCellEditable(r, c)) return;
    var col = colAt(c);
    // Extra worksheet columns (past the last model column) have no column
    // definition — they are free-form text cells, so they fall through to the
    // text-input path below.
    if (c >= activeCount()) col = null;
    setFocus(r, c, false);
    if (editing) hideEdit();
    editing = { r: r, c: c };

    var cell = cellEl(r, c);
    if (!cell) { ensureVisible(r, c); cell = cellEl(r, c); }
    if (!cell) return;

    if (col && col.type === 'dropdown') {
      var select = document.createElement('select');
      select.className = 'qe-select';
      var options = col.dd === 'unit' ? unitOptions(rows[r]) : categoryOptions().map(function (n) { return { id: n, label: n }; });
      options.forEach(function (o) {
        var opt = document.createElement('option');
        opt.value = o.id;
        opt.textContent = o.label;
        select.appendChild(opt);
      });
      var cur = col.dd === 'unit' ? rows[r].unit : rows[r].cat;
      if (cur && Array.prototype.indexOf.call(select.options, null) === -1) {
        var found = false;
        Array.prototype.forEach.call(select.options, function (o, idx) { if (o.value === cur) { select.selectedIndex = idx; found = true; } });
        if (!found && cur) {
          var opt = document.createElement('option');
          opt.value = cur; opt.textContent = cur;
          select.appendChild(opt);
          select.selectedIndex = select.options.length - 1;
        }
      }
      cell.appendChild(select);
      el.editSelect = select;
      isEditingInputBuilt = true;
      select.focus();
      select.addEventListener('change', function () {
        commitDropdown(r, c, select.value);
        hideEdit();
      });
      select.addEventListener('keydown', function (ev) {
        var k = ev.key;
        if (k === 'Enter') { ev.preventDefault(); ev.stopPropagation(); commitDropdown(r, c, select.value); hideEdit(); moveFocus(1, 0); }
        else if (k === 'Tab') { ev.preventDefault(); ev.stopPropagation(); commitDropdown(r, c, select.value); hideEdit(); moveFocus(0, ev.shiftKey ? -1 : 1); }
        else if (k === 'Escape') { ev.preventDefault(); ev.stopPropagation(); hideEdit(); }
      });
      select.addEventListener('blur', function () {
        setTimeout(function () {
          if (editing && editing.r === r && editing.c === c && document.activeElement !== select) {
            hideEdit();
          }
        }, 120);
      });
      return;
    }

    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'qe-input';
    input.value = (replaceWith !== undefined && replaceWith !== null) ? replaceWith : displayValue(r, c);
    cell.appendChild(input);
    el.editInput = input;
    isEditingInputBuilt = true;

    input.addEventListener('keydown', function (ev) {
      var k = ev.key;
      if (k === 'Enter') { ev.preventDefault(); ev.stopPropagation(); commitText(r, c); moveFocus(1, 0); }
      else if (k === 'Tab') { ev.preventDefault(); ev.stopPropagation(); commitText(r, c); moveFocus(0, ev.shiftKey ? -1 : 1); }
      else if (k === 'Escape') { ev.preventDefault(); ev.stopPropagation(); hideEdit(); }
      else if (k === 'ArrowUp') { ev.preventDefault(); ev.stopPropagation(); commitText(r, c); moveFocus(-1, 0); }
      else if (k === 'ArrowDown') { ev.preventDefault(); ev.stopPropagation(); commitText(r, c); moveFocus(1, 0); }
      else if (k === 'ArrowLeft' && !ev.shiftKey) {
        if (input.selectionStart === 0 && input.selectionEnd === 0) { ev.preventDefault(); ev.stopPropagation(); commitText(r, c); moveFocus(0, -1); }
      }
      else if (k === 'ArrowRight' && !ev.shiftKey) {
        if (input.selectionStart === input.value.length && input.selectionEnd === input.value.length) { ev.preventDefault(); ev.stopPropagation(); commitText(r, c); moveFocus(0, 1); }
      }
    });
    input.addEventListener('blur', function () {
      if (editing && editing.r === r && editing.c === c && document.activeElement !== input) {
        commitText(r, c);
        hideEdit();
      }
    });

    if (replaceWith !== undefined) input.setSelectionRange(input.value.length, input.value.length);
    else input.setSelectionRange(0, input.value.length);
    input.focus();
  }

  function commitDropdown(r, c, value) {
    var col = colAt(c);
    if (!col) return;
    var old = col.dd === 'unit' ? rows[r].unit : rows[r].cat;
    var next = String(value == null ? '' : value);
    if (EDITABLE_KEYS.indexOf(col.key) === -1) return;
    // Choosing a selling unit keeps it in the product's allowed-unit set so
    // it persists (and remains selectable) after save.
    if (col.dd === 'unit' && next && rows[r].au.indexOf(next) === -1) rows[r].au.push(next);
    pushUndo(r, c, old, next);
    if (col.dd === 'unit') rows[r].unit = next;
    else rows[r].cat = next;
    refreshCellText(r, c);
    likelyDirty();
    refreshAll();
  }

  function commitText(r, c) {
    if (editing === null || editing.r !== r || editing.c !== c) return;
    var input = el.editInput;
    if (!input) { hideEdit(); return; }
    var raw = input.value;
    if (c >= activeCount()) {
      // Extra worksheet columns: free-form text, never saved.
      var nextBuf = String(raw == null ? '' : raw);
      var oldBuf = displayValue(r, c);
      if (nextBuf !== oldBuf) {
        pushUndo(r, c, oldBuf, nextBuf);
        setExtra(r, c, nextBuf);
        refreshCellText(r, c);
        likelyDirty();
        refreshAll();
      }
      hideEdit();
      el.msg.style.color = '';
      el.msg.textContent = 'Cell ' + cellRef(r, c) + ' updated';
      return;
    }
    var col = colAt(c);
    var validated = validateCellValue(r, c, raw);
    var key = r + '.' + c;
    if (!validated.ok) {
      errMap[key] = validated.message;
      var cell = cellEl(r, c);
      if (cell) cell.classList.add('error');
      el.msg.textContent = validated.message;
      el.msg.style.color = '#ef4444';
      return; // do NOT commit invalid value; keep editing
    }
    delete errMap[key];
    var nextv = validated.value;
    var oldv = displayValue(r, c);
    pushUndo(r, c, oldv, nextv);
    assignValue(r, c, nextv);
    refreshCellText(r, c);
    likelyDirty();
    refreshAll();
    el.msg.style.color = '';
    el.msg.textContent = 'Cell ' + cellRef(r, c) + ' updated';
    hideEdit();
  }

  function assignValue(r, c, value) {
    if (c >= activeCount()) { setExtra(r, c, value); return; }
    var row = rows[r];
    var col = colAt(c);
    if (!col) return;
    switch (col.key) {
      case 'name': row.name = value; break;
      case 'cat': row.cat = value; break;
      case 'brand': row.brand = value; break;
      case 'sub': row.sub = value; break;
      case 'stock': row.stock = value; break;
      case 'min': row.min = value; break;
      case 'sell': row.sell = value; break;
      case 'cost': row.cost = value; break;
      case 'gst': row.gst = value; break;
      case 'unit': row.unit = value; break;
      case 'rack': row.rack = value; break;
      case 'supplier': row.supplier = value; break;
    }
    if (col.key === 'stock' || col.key === 'min') {
      var si = colDiOfKey('status');
      if (si >= 0) refreshCellText(r, si);
    }
  }

  function clearCell(r, c) {
    if (!rows[r] || !isCellEditable(r, c)) return;
    if (c >= activeCount()) {
      var oldBuf = displayValue(r, c);
      if (oldBuf !== '') {
        pushUndo(r, c, oldBuf, '');
        setExtra(r, c, '');
        refreshCellText(r, c);
        likelyDirty();
        refreshAll();
      }
      return;
    }
    var col = colAt(c);
    if (!col) return;
    if (col.type === 'dropdown') {
      commitDropdown(r, c, '');
      return;
    }
    var row = rows[r];
    var next = '';
    if (col.type === 'int' || col.type === 'num') next = '0';
    var old = displayValue(r, c);
    pushUndo(r, c, old, next);
    assignValue(r, c, next);
    refreshCellText(r, c);
    likelyDirty();
    refreshAll();
  }

  // ── Validation (cell level) ───────────────────────────────
  function validateCellValue(r, c, raw) {
    var row = rows[r];
    var col = colAt(c);
    if (!row) return { ok: false, message: 'No product row.' };
    if (!col) return { ok: true, value: String(raw == null ? '' : raw).trim() };
    var text = String(raw == null ? '' : raw).trim();

    switch (col.type) {
      case 'text':
        if (col.key === 'name') {
          if (!text) return { ok: false, message: 'Product name cannot be blank' };
          if (text.length < 2) return { ok: false, message: 'Product name must be at least 2 characters' };
          if (text.length > 100) return { ok: false, message: 'Product name must be at most 100 characters' };
        }
        if (col.key === 'brand') {
          if (!text) return { ok: false, message: 'Brand cannot be blank' };
          if (text.length > 100) return { ok: false, message: 'Brand must be at most 100 characters' };
        }
        return { ok: true, value: text };
      case 'dropdown':
        if (col.dd === 'unit') {
          var allowed = unitOptions(row).map(function (o) { return o.id; });
          if (!text) return { ok: false, message: 'Unit cannot be blank' };
          if (allowed.indexOf(text) === -1) return { ok: false, message: text + ' is not an allowed unit for this product' };
        } else {
          var cats = categoryOptions();
          if (!text) return { ok: false, message: 'Category cannot be blank' };
          if (cats.indexOf(text) === -1) return { ok: false, message: text + ' is not an allowed category' };
        }
        return { ok: true, value: text };
      case 'int':
      case 'num':
        if (!text) return { ok: false, message: (col.key === 'stock' || col.key === 'min' ? 'Stock values cannot be blank' : 'Value cannot be blank') };
        if (!/^-?\d*\.?\d+$/.test(text)) return { ok: false, message: col.label + ' must be a number' };
        var n = parseFloat(text);
        if (isNaN(n)) return { ok: false, message: col.label + ' must be a number' };
        if (col.type === 'int' && !Number.isInteger(n) && !/^\d+\.0+$/.test(text)) {
          return { ok: false, message: col.label + ' must be a whole number' };
        }
        n = col.type === 'int' ? Math.trunc(n) : n;
        if (n < 0) return { ok: false, message: col.label + ' cannot be negative' };
        if (col.key === 'gst' && (n < 0 || n > 28)) return { ok: false, message: 'GST must be between 0% and 28%' };
        return { ok: true, value: String(n) };
    }
    return { ok: true, value: String(raw == null ? '' : raw).trim() };
  }

  // ── Undo / Redo ───────────────────────────────────────────
  function pushUndo(r, c, before, after) {
    if (String(before) === String(after)) return;
    undoStack.push([{ r: r, c: c, before: before, after: after }]);
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    redoStack = [];
    updateButtons();
  }

  function applyDelta(delta, isUndo) {
    delta.forEach(function (d) {
      if (d.c >= activeCount()) {
        assignValue(d.r, d.c, isUndo ? d.before : d.after);
        refreshCellText(d.r, d.c);
        return;
      }
      var col = colAt(d.c);
      if (!col) return;
if (col && col.type === 'dropdown') {
        if (col.dd === 'unit') {
          var ns = isUndo ? d.before : d.after;
          rows[d.r].unit = ns;
          if (ns && rows[d.r].au.indexOf(ns) === -1 && isUndo === false) rows[d.r].au.push(ns);
        } else rows[d.r].cat = isUndo ? d.before : d.after;
      } else {
        assignValue(d.r, d.c, isUndo ? d.before : d.after);
      }
      refreshCellText(d.r, d.c);
    });
    likelyDirty();
    refreshAll();
  }

  function undo() {
    hideEdit();
    if (!undoStack.length) return;
    var d = undoStack.pop();
    redoStack.push(d);
    applyDelta(d, true);
    if (d.length) setFocus(d[0].r, d[0].c, false);
  }

  function redo() {
    hideEdit();
    if (!redoStack.length) return;
    var d = redoStack.pop();
    undoStack.push(d);
    applyDelta(d, false);
    if (d.length) setFocus(d[0].r, d[0].c, false);
  }

  function likelyDirty() { state.dirtyCount = countDirty(); updateButtons(); }
  function likelyClean() { state.dirtyCount = 0; updateButtons(); }

  function countDirty() {
    var n = 0;
    for (var i = 0; i < rows.length; i++) if (rowHasChanges(i)) n++;
    return n;
  }

  // ── Clipboard ─────────────────────────────────────────────
  function selectionRect() {
    var r1 = Math.min(sel.anchorR, sel.focusR), r2 = Math.max(sel.anchorR, sel.focusR);
    var c1 = Math.min(sel.anchorC, sel.focusC), c2 = Math.max(sel.anchorC, sel.focusC);
    return r1 >= 0 ? { r1: r1, r2: r2, c1: c1, c2: c2 } : null;
  }

  function copySelection(mode) {
    if (sel.anchorR < 0) return false;
    var rect = selectionRect();
    if (!rect) return false;
    var lines = [];
    for (var r = rect.r1; r <= rect.r2; r++) {
      var cells = [];
      for (var c = rect.c1; c <= rect.c2; c++) { cells.push(displayValue(r, c) || ''); }
      lines.push(cells.join('\t'));
    }
    var text = lines.join('\n');
    writeClipboard(text);
if (mode === 'cut') {
        // Cut only clears editable cells.
        var deltas = [];
        for (var r2 = rect.r1; r2 <= rect.r2; r2++) {
          for (var c2 = rect.c1; c2 <= rect.c2; c2++) {
            if (!isCellEditable(r2, c2)) continue;
            var row = rows[r2];
            var old = displayValue(r2, c2);
            var col = colAt(c2);
            var next = (col && (col.type === 'int' || col.type === 'num')) ? '0' : '';
            deltas.push({ r: r2, c: c2, before: old, after: next });
          }
        }
      if (deltas.length) { undoStack.push(deltas); redoStack = []; }
      deltas.forEach(function (d) {
        assignValue(d.r, d.c, d.after);
        refreshCellText(d.r, d.c);
      });
      if (deltas.length) likelyDirty();
      refreshAll();
    }
    el.msg.textContent = 'Copied ' + (rect.r2 - rect.r1 + 1) + ' × ' + (rect.c2 - rect.c1 + 1) + ' range';
    el.msg.style.color = '';
    return true;
  }

  function writeClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () { legacyClipboard(text); });
    } else {
      legacyClipboard(text);
    }
  }

  function legacyClipboard(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }

  function readClipboard() {
    if (navigator.clipboard && navigator.clipboard.readText) {
      return navigator.clipboard.readText().catch(function () { return ''; });
    }
    return Promise.resolve('');
  }

  function pasteText(text) {
    if (!text) return;
    // Parse tab/newline-separated data (Excel clipboard format).
    var rowsIn = text.split(/\r\n|\n|\r/);
    var grid = [];
    rowsIn.forEach(function (line) {
      var cells = line.split('\t');
      if (!(cells.length === 1 && cells[0] === '')) grid.push(cells);
    });
    if (!grid.length) return;

    if (sel.anchorR < 0) setFocus(0, 0, false);
    var rect = selectionRect();
    var t = { r: rect.r1, c: rect.c1 };

    // Single-cell clipboard pasted into a multi-cell selection repeats the value.
    var repeatSingle = (grid.length === 1 && grid[0].length === 1) &&
      (rect.r2 > rect.r1 || rect.c2 > rect.c1);

    var deltas = [];
    var errors = [];
    var targetRows = repeatSingle ? (rect.r2 - rect.r1 + 1) : grid.length;
    for (var r = 0; r < targetRows; r++) {
      var srcRow = grid[r % grid.length];
      var targetCols = repeatSingle ? (rect.c2 - rect.c1 + 1) : Math.max(1, srcRow.length);
      for (var cc = 0; cc < targetCols; cc++) {
        var tr = t.r + r, tc = t.c + cc;
        // Grow the worksheet rather than clipping the paste at the old edge.
        if (tr >= rows.length) growRowsTo(tr + 1);
        if (tc >= worksheetColumnCount()) growColumnsTo(tc + 1);
        if (!isCellEditable(tr, tc)) continue;
        var rawVal = String(srcRow[cc % Math.max(1, srcRow.length)]);
        var vr = validateCellValue(tr, tc, rawVal.trim());
        if (!vr.ok) {
          errors.push(cellRef(tr, tc) + ' (' + vr.message + ')');
          errMap[tr + '.' + tc] = vr.message;
          var erCell = cellEl(tr, tc);
          if (erCell) erCell.classList.add('error');
          continue;
        }
        delete errMap[tr + '.' + tc];
        var before = displayValue(tr, tc);
        deltas.push({ r: tr, c: tc, before: before, after: vr.value });
      }
    }

    if (deltas.length) {
      undoStack.push(deltas);
      redoStack = [];
      deltas.forEach(function (d) { assignValue(d.r, d.c, d.after); refreshCellText(d.r, d.c); });
      ensureRowBuffer();
      likelyDirty();
      // The paste may have run past the old worksheet edge, so the header has
      // to pick up the newly added placeholder columns.
      renderHeader();
      renderRows();
      refreshAll();
    }

    if (errors.length) {
      el.msg.textContent = 'Paste: ' + errors.length + ' invalid cell(s): ' + errors.slice(0, 4).join('; ');
      el.msg.style.color = '#ef4444';
    } else {
      el.msg.textContent = 'Pasted ' + deltas.length + ' value(s)';
      el.msg.style.color = '';
    }
  }

  // ── File → move / Save / Cancel / Close ───────────────────
  function moveFocus(dr, dc) {
    setFocus(sel.focusR + dr, sel.focusC + dc, false);
  }

  function exitPressed() {
    if (state.dirtyCount > 0) {
      if (typeof NavigationManager !== 'undefined' && NavigationManager.confirmNavigation) {
        NavigationManager.confirmNavigation(function () { closeSheet(); });
      } else if (window.confirm) {
        if (window.confirm('Discard unsaved Quick Edit changes?')) closeSheet();
      }
    } else {
      closeSheet();
    }
  }

  function attachGlobalListeners() {
    if (state.listeners) return;
    state.listeners = true;
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mouseup', onGridMouseUp);
    window.addEventListener('resize', onResize);
  }

  function detachGlobalListeners() {
    if (!state.listeners) return;
    state.listeners = false;
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('mouseup', onGridMouseUp);
    window.removeEventListener('resize', onResize);
  }

  function closeSheet() {
    if (!state.open) return;
    state.open = false;
    hideEdit();
    undoStack = [];
    redoStack = [];
    cellStatDirty = {};
    sel.anchorR = sel.anchorC = sel.focusR = sel.focusC = -1;
    if (el.root && el.root.style) el.root.style.display = 'none';
    var bar = elById('globalActionBar');
    if (bar) bar.style.display = '';
    detachGlobalListeners();
  }

  // Navigation guard integration (called from app.js switchTo)
  function onViewChange(viewName) {
    if (!state.open) return;
    if (viewName === 'inventoryView') {
      reveal();
    } else {
      hardClose();
    }
  }

  function hardClose() {
    state.open = false;
    hideEdit();
    undoStack = [];
    redoStack = [];
    sel.anchorR = sel.anchorC = sel.focusR = sel.focusC = -1;
    if (el.root && el.root.style) el.root.style.display = 'none';
    var bar = elById('globalActionBar');
    if (bar) bar.style.display = '';
    detachGlobalListeners();
  }

  function reveal() {
    if (!state.open) return;
    if (el.root) el.root.style.display = 'flex';
    var bar = elById('globalActionBar');
    if (bar) bar.style.display = 'none';
    renderRows();
  }

  // ── Keyboard / mouse ──────────────────────────────────────
  function onKeyDown(ev) {
    if (!state.open) return;
    // While editing, the input/select handles its own keys except shortcuts.
    var k = ev.key;
    if (editing) {
      if ((ev.ctrlKey || ev.metaKey) && k.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) redo(); else undo();
        return;
      }
      if (k === 'F2') { ev.preventDefault(); return; }
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      var kl = k.toLowerCase();
      if (kl === 'c') { ev.preventDefault(); copySelection('copy'); return; }
      if (kl === 'x') { ev.preventDefault(); copySelection('cut'); return; }
      if (kl === 'v') {
        ev.preventDefault();
        readClipboard().then(function (t) { pasteText(t); });
        return;
      }
      if (kl === 'z') { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); return; }
      if (kl === 'y') { ev.preventDefault(); redo(); return; }
      return;
    }

    if (sel.anchorR < 0) { setFocus(0, 0, false); }

    if (k === 'ArrowUp') { ev.preventDefault(); moveFocus(-1, 0); return; }
    if (k === 'ArrowDown') { ev.preventDefault(); moveFocus(1, 0); return; }
    if (k === 'ArrowLeft') { ev.preventDefault(); moveFocus(0, -1); return; }
    if (k === 'ArrowRight') { ev.preventDefault(); moveFocus(0, 1); return; }
    if (k === 'Tab') { ev.preventDefault(); moveFocus(0, ev.shiftKey ? -1 : 1); return; }
    if (k === 'Enter') {
      ev.preventDefault();
      if (ev.shiftKey) moveFocus(-1, 0); else moveFocus(1, 0);
      return;
    }
    if (k === 'Escape') { ev.preventDefault(); return; }
    if (k === 'F2') { ev.preventDefault(); if (isCellEditable(sel.focusR, sel.focusC)) startEditing(sel.focusR, sel.focusC); return; }
    if (k === 'Home') { ev.preventDefault(); setFocus(sel.focusR, 0, ev.shiftKey); return; }
    if (k === 'End') {
      // Excel: End lands on the last *used* column; if nothing in the extra
      // worksheet columns has content yet, that is still column O.
      ev.preventDefault();
      setFocus(sel.focusR, lastUsedColumn(), ev.shiftKey);
      return;
    }

    // Delete / Backspace clear the focused cell (Excel-like).
    if (k === 'Delete' || k === 'Backspace') {
      ev.preventDefault();
      if (isCellEditable(sel.focusR, sel.focusC)) clearCell(sel.focusR, sel.focusC);
      return;
    }

    // Printable characters start a fresh (replace-value) edit.
    if (k && k.length === 1 && !ev.altKey) {
      ev.preventDefault();
      if (isCellEditable(sel.focusR, sel.focusC)) startEditing(sel.focusR, sel.focusC, k);
      return;
    }
  }

  function onGridMouseDown(ev) {
    if (!state.open) return;
    var t = ev.target;
    var cell = t.closest ? t.closest('.qe-cell') : null;
    var rn = t.closest ? t.closest('.qe-rn') : null;
    if (rn) {
      var rr = parseInt(rn.parentNode.dataset.r, 10);
      sel.anchorR = rr; sel.anchorC = 0;
      sel.focusR = rr; sel.focusC = activeCount() - 1;
      ensureVisible(rr, 0);
      hideEdit();
      refreshAll();
      ev.preventDefault();
      return;
    }
    if (!cell) return;
    var r = parseInt(cell.dataset.r, 10), c = parseInt(cell.dataset.c, 10);
    if (ev.shiftKey) setFocus(r, c, true);
    else setFocus(r, c, false);
    ev.preventDefault();
    el.dragSelect = { started: true, anchorR: sel.anchorR, anchorC: sel.anchorC, focusR: r, focusC: c };
  }

  function onGridDblClick(ev) {
    if (!state.open) return;
    var t = ev.target;
    var cell = t.closest ? t.closest('.qe-cell') : null;
    if (!cell) return;
    var r = parseInt(cell.dataset.r, 10), c = parseInt(cell.dataset.c, 10);
    if (isCellEditable(r, c)) startEditing(r, c);
    ev.preventDefault();
  }

  function onGridMouseUp(ev) {
    if (!state.open) return;
    if (!el.dragSelect) return;
    el.dragSelect = null;
  }

  function onScroll() {
    if (!state.open) return;
    if (el._scrollRaf) return;
    el._scrollRaf = requestAnimationFrame(function () {
      el._scrollRaf = null;
      // Always re-render on scroll. renderRows() no-ops via its internal
      // lastRenderedFirst/Last guard when the visible window is unchanged, so
      // a refresh of an unchanged window costs nothing. Gating renderRows()
      // behind a >N-row diff here was the real-browser bug: the diff was
      // computed against state.windowStart, which visibleWindow() already
      // updated, so it read ~0 on soft wheel scrolling — onScroll() took
      // refreshAll() (which never rebuilds rows) and the rendered window
      // stayed frozen at the open-time rows while scrollTop scrolled freely.
      renderRows();
    });
  }

  function onWheel(ev) {
    if (!state.open) return;
    // Default wheel behavior scrolls the container — nothing to do.
  }

  function onResize() {
    if (!state.open) return;
    if (el._resizeRaf) return;
    el._resizeRaf = requestAnimationFrame(function () {
      el._resizeRaf = null;
      renderRows();
    });
  }

  // ── Column resize ─────────────────────────────────────────
  function onResizeStart(ev) {
    ev.preventDefault();
    ev.stopPropagation();
var rz = ev.target;
    var ci = parseInt(rz.dataset.resize, 10);
    var aLen = activeCount();
    var isBuf = ci >= aLen;
    var col = isBuf ? null : colAt(ci);
    if (!isBuf && !col) return;
    var wkey = isBuf ? bufferColKey(ci - aLen) : col.key;
    var bounds = isBuf ? { min: BUF_MIN_W, max: BUF_MAX_W } : colBounds(col.key);
    var startX = ev.clientX;
    var startW = isBuf ? bufferColWidth(ci - aLen) : colWidth(col.key);
    function onMove(e2) {
      var w = Math.max(bounds.min, Math.min(bounds.max, startW + (e2.clientX - startX)));
      colWidths[wkey] = w;
      persistWidths();
      // Placeholder columns use .qe-bufcolh, model columns use .qe-colh.
      var hdr = el.grid.querySelector('.qe-colh[data-ci="' + ci + '"],.qe-bufcolh[data-ci="' + ci + '"]');
      if (hdr) { hdr.style.width = w + 'px'; hdr.style.flex = '0 0 ' + w + 'px'; }
      el.grid.style.width = totalWidth() + 'px';
      Array.prototype.forEach.call(el.grid.querySelectorAll('.qe-row'), function (rowEl) {
        rowEl.style.width = totalWidth() + 'px';
        var cell = rowEl.querySelector('.qe-cell[data-c="' + ci + '"]');
        if (cell) { cell.style.width = w + 'px'; cell.style.flex = '0 0 ' + w + 'px'; }
      });
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  // ── Buttons & status ──────────────────────────────────────
  function updateButtons() {
    if (el.undoBtn) el.undoBtn.disabled = undoStack.length === 0;
    if (el.redoBtn) el.redoBtn.disabled = redoStack.length === 0;
    var saveBtn = elById('qeSaveBtn');
    if (saveBtn) {
      saveBtn.disabled = state.dirtyCount === 0;
    }
  }

  function updateStatus() {
    if (el.cellRef && sel.focusR >= 0) {
      el.cellRef.textContent = cellRef(sel.focusR, sel.focusC);
      el.cellRef.title = 'Row ' + (sel.focusR + 1) + ', column ' + columnLetter(sel.focusC) + ' · worksheet has ' + rows.length + ' rows';
    } else if (el.cellRef) {
      el.cellRef.textContent = actualProductCount() + ' products';
    }
    if (el.dirty) {
      el.dirty.style.display = state.dirtyCount > 0 ? '' : 'none';
      el.dirty.textContent = state.dirtyCount + ' product(s) changed';
    }
    if (el.worksheetInfo) {
      var blankRows = Math.max(0, rows.length - 1 - lastUsedRow());
      var bufCols = Math.max(0, worksheetColumnCount() - activeCount());
      el.worksheetInfo.textContent = rows.length + ' rows · ' + worksheetColumnCount() + ' columns (' +
        blankRows + ' blank row' + (blankRows === 1 ? '' : 's') + ' · ' + bufCols + ' extra col' + (bufCols === 1 ? '' : 's') + ')';
    }
  }

  // ── Save ──────────────────────────────────────────────────
  function validationsForRow(row) {
    var errors = [];
    if (!row.name || row.name.trim().length < 2) errors.push(cellLabel('name') + ' name must be at least 2 characters');
    if (!row.brand.trim()) errors.push('Brand cannot be blank');
    if (!row.cat.trim()) errors.push('Category cannot be blank');
    var cats = categoryOptions();
    if (cats.indexOf(row.cat) === -1) errors.push(row.cat + ' is not an allowed category');

    var stock = parseFloat(row.stock), min = parseFloat(row.min),
        sell = parseFloat(row.sell), cost = parseFloat(row.cost), gst = parseFloat(row.gst);
    if (isNaN(stock) || stock < 0) errors.push('Stock must be a non-negative number');
    if (isNaN(min) || min < 0) errors.push('Min Stock must be a non-negative number');
    if (isNaN(sell) || sell < 0) errors.push('Selling price must be a non-negative number');
    if (isNaN(cost) || cost < 0) errors.push('Cost price must be a non-negative number');
    if (isNaN(gst) || gst < 0 || gst > 28) errors.push('GST must be between 0% and 28%');
    if (sell >= 0 && cost >= 0 && sell < cost) errors.push('Selling price must be >= Cost price');
    var allowed = unitOptions(row).map(function (o) { return o.id; });
    if (allowed.indexOf(row.unit) === -1) errors.push(row.unit + ' is not an allowed unit');
    return errors;
  }

  function buildPayload(row) {
    var p = {};
    if (normalizeCellCompareValue(row.name) !== row.orig.name) p.name = row.name;
    if (normalizeCellCompareValue(row.cat) !== row.orig.cat) p.cat = row.cat;
    if (normalizeCellCompareValue(row.brand) !== row.orig.brand) p.brand = row.brand;
    if (normalizeCellCompareValue(row.sub) !== row.orig.sub) p.sub = row.sub;
    if (normalizeCellCompareValue(row.stock) !== row.orig.stock) p.currentStock = parseInt(parseFloat(row.stock), 10) || 0;
    if (normalizeCellCompareValue(row.min) !== row.orig.min) p.minStock = parseInt(parseFloat(row.min), 10) || 0;
    if (normalizeCellCompareValue(row.sell) !== row.orig.sell) p.sellingPrice = parseFloat(row.sell);
    if (normalizeCellCompareValue(row.cost) !== row.orig.cost) p.purchasePrice = parseFloat(row.cost);
    if (normalizeCellCompareValue(row.gst) !== row.orig.gst) p.gst = parseFloat(row.gst);
    if (normalizeCellCompareValue(row.rack) !== row.orig.rack) p.rack = row.rack;
    if (normalizeCellCompareValue(row.supplier) !== row.orig.supplier) p.supplier = row.supplier;
    if (normalizeCellCompareValue(row.unit) !== row.orig.unit) {
      p.defaultSellingUnit = row.unit;
      p.allowedUnits = (row.au && row.au.length ? row.au : [row.unit]);
    }
    return p;
  }

  // Full createProduct payload for rows created from "+ Add Row". Mirrors the
  // import engine's mapToProductPayload shape so validation contracts hold.
  function buildCreatePayload(row) {
    return {
      name: row.name || '',
      cat: row.cat || '',
      sub: row.sub || '',
      brand: row.brand || '',
      description: '',
      barcode: null,
      purchasePrice: parseFloat(row.cost) || 0,
      sellingPrice: parseFloat(row.sell) || 0,
      gst: parseFloat(row.gst) || 18,
      currentStock: parseInt(parseFloat(row.stock), 10) || 0,
      minStock: parseInt(parseFloat(row.min), 10) || 5,
      defaultSellingUnit: row.unit || 'piece',
      allowedUnits: (row.au && row.au.length ? row.au : [row.unit || 'piece']),
      rack: row.rack || '',
      row: null,
      col: '',
      status: row.isActive === false ? 'inactive' : 'active',
      supplier: row.supplier || ''
    };
  }

  // After a successful create/update, promote the working row: the saved
  // values become the new originals and derived/read-only display fields
  // (id, updatedAt, allowed units, active) refresh to the persisted truth.
  function promoteRow(rww, result) {
    rww.orig = {
      name: rww.name, cat: rww.cat, brand: rww.brand, sub: rww.sub,
      stock: rww.stock, min: rww.min, sell: rww.sell, cost: rww.cost, gst: rww.gst, unit: rww.unit,
      rack: rww.rack, supplier: rww.supplier
    };
    rww.upd = result.updatedAt || new Date().toISOString();
    rww.au = ((result.allowedUnits || []).map(function (u) { return u.unitId || u.unit; })).filter(Boolean);
    rww.active = result.isActive !== false;
    rww.id = result.id;
    rww.rawId = result._rawId !== undefined ? result._rawId : rww.rawId;
    rww.isNew = false;
  }

  function save() {
    hideEdit();
    if (state.dirtyCount === 0) return;
    if (typeof AuthService !== 'undefined' && AuthService.canWrite && !AuthService.canWrite()) {
      _showDemoBlockedMessageFn();
      return;
    }

    // 1. Re-validate all changed rows up front (cell-level + cross-field).
    var invalid = [];
    for (var i = 0; i < rows.length; i++) {
      if (!rowHasChanges(i)) continue;
      var errs = validationsForRow(rows[i]);
      if (errs.length) invalid.push({ r: i, errs: errs });
    }

    if (invalid.length) {
      var first = invalid[0];
      setFocus(first.r, 0, false);
      el.msg.textContent = 'Fix errors before saving: ' + first.errs[0];
      el.msg.style.color = '#ef4444';
      return;
    }

    // 2. Duplicate name semantics (same as Product Management modal).
    var all = (ProductService.getAllProducts) ? ProductService.getAllProducts() : [];
    var dupError = null;
    for (var j = 0; j < rows.length; j++) {
      if (!rowHasChanges(j)) continue;
      var rw = rows[j];
      var hit = all.some(function (p) {
        if (String(p.id) === String(rw.id)) return false;
        return String(p.name || '').toLowerCase() === String(rw.name || '').toLowerCase() &&
          String(p.brand || '').toLowerCase() === String(rw.brand || '').toLowerCase() &&
          String(p._cat || '').toLowerCase() === String(rw.cat || '').toLowerCase();
      });
      if (hit) { dupError = { r: j, name: rw.name }; break; }
    }
    if (dupError) {
      setFocus(dupError.r, 0, false);
      el.msg.textContent = 'A product with name "' + dupError.name + '" and this brand/category already exists';
      el.msg.style.color = '#ef4444';
      return;
    }

    // 3. Persist only changed products through ProductService (updateProduct
    //    for existing products, createProduct for rows added via "+ Add Row").
    var saved = 0;
    var failed = [];
    for (var k = 0; k < rows.length; k++) {
      if (!rowHasChanges(k)) continue;
      var rww = rows[k];
      var result;
      if (rww.isNew) {
        result = ProductService.createProduct(buildCreatePayload(rww));
      } else {
        result = ProductService.updateProduct(rww.id, buildPayload(rww));
      }
      if (!result) {
        failed.push({ r: k, id: rww.id || '(new)', name: rww.name || '(untitled)' });
        continue;
      }
      // Success — promote working values to authentic originals.
      promoteRow(rww, result);
      saved++;
    }

    // Each created product is now a used row, so refill the blank allowance.
    ensureRowBuffer();

    if (failed.length) {
      el.msg.textContent = saved + ' saved; ' + failed.length + ' failed to save (e.g. ' + failed[0].name + ')';
      el.msg.style.color = '#ef4444';
      refreshAll();
      toast('Some products could not be saved', 'error');
      state.dirtyCount = countDirty();
      updateButtons();
      return;
    }

    state.dirtyCount = 0;
    undoStack = [];
    redoStack = [];
    errMap = {};
    updateButtons();
    updateStatus();
    renderRows(true);
    el.msg.textContent = saved === 1 ? 'Saved 1 product' : 'Saved ' + saved + ' products';
    el.msg.style.color = '#10b981';
    state.savedCount += saved;
    toast(saved === 1 ? 'Quick Edit: 1 product saved' : 'Quick Edit: ' + saved + ' products saved', 'success');
    if (typeof renderInventoryTable === 'function') { try { renderInventoryTable(); } catch (e) { /* not fatal */ } }
  }

  function _showDemoBlockedMessageFn() {
    if (typeof window._showDemoBlockedMessage === 'function') window._showDemoBlockedMessage();
    else toast('This feature is unavailable in Demo Mode.', 'error');
  }

  function cellLabel(key) {
    for (var i = 0; i < COLS.length; i++) if (COLS[i].key === key) return COLS[i].label;
    return key;
  }

  // ── Public API ────────────────────────────────────────────
  function open() {
    buildScaffold();
    if (!el.root) return;
    if (typeof AuthService !== 'undefined' && AuthService.canWrite && !AuthService.canWrite()) {
      _showDemoBlockedMessageFn();
      return;
    }
    if (state.open) return;
    state.open = true;
    // buildScaffold() only wires document-level listeners on its very first
    // run (it early-returns once the sheet DOM exists), so re-attach them here
    // on every open — otherwise the keyboard goes dead after the first close.
    attachGlobalListeners();
    loadProducts();
    el.root.style.display = 'flex';
    var bar = elById('globalActionBar');
    if (bar) bar.style.display = 'none';
    renderHeader();
    renderRows();
    el.msg.textContent = actualProductCount() + ' products loaded · worksheet ' + rows.length + ' rows · edit cells and click Save Changes';
    el.msg.style.color = '';
    setFocus(0, 0, false);
    el.focusSink.focus();
  }

  function isOpen() { return state.open; }

  function hasUnsavedChanges() { return state.open && state.dirtyCount > 0; }

  function confirmDiscard() {
    if (!state.open) return;
    closeSheet();
  }

  function dirtyCount() { return state.dirtyCount; }

  window.QuickEditSheet = {
    open: open,
    closeSheet: closeSheet,
    isOpen: isOpen,
    hasUnsavedChanges: hasUnsavedChanges,
    confirmDiscard: confirmDiscard,
    onViewChange: onViewChange,
    reveal: reveal,
    dirtyCount: dirtyCount,
    af: {
      loadProducts: loadProducts,
      renderRows: renderRows,
      refreshAll: refreshAll,
      setFocus: setFocus,
      startEditing: startEditing,
      commitText: commitText,
      commitDropdown: commitDropdown,
      save: save,
      undo: undo,
      redo: redo,
      pasteText: pasteText,
      copySelection: copySelection,
      closeSheet: closeSheet
    }
  };

  // Public shorthands used by the toolbar / help / tests.
  window._openQuickEdit = function () {
    injectStyles();
    if (window.QuickEditSheet && window.QuickEditSheet.open) window.QuickEditSheet.open();
  };
  window._closeQuickEdit = function () {
    if (window.QuickEditSheet && window.QuickEditSheet.closeSheet) window.QuickEditSheet.closeSheet();
  };

  // Let Inventory render re-show the sheet if it is still open.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { injectStyles(); });
  } else {
    injectStyles();
  }
})();