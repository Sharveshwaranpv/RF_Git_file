#!/usr/bin/env node
// ============================================================
//  MIGRATE_PRODUCTS.JS  —  One-time migration: database.js → Firestore
//
//  Uploads every product from PRODUCT_DATABASE to:
//    stores/store001/products/{docId}
//
//  Uses Firebase Admin SDK (server-side, not the web client SDK).
//  Does NOT modify application code, UI, or database.js.
//
//  The Firestore documents include BOTH:
//    - Normalized schema fields (categoryId, brandId, allowedUnits, etc.)
//    - Backward-compat fields (_cat, _subCat, _rack, _row, _col, _rawId, _displayName)
//    These backward-compat fields are required by 30+ call sites in the app.
//
//  USAGE:
//    node migrate_products.js              # skip existing products
//    node migrate_products.js --overwrite  # overwrite existing products
//
//  PREREQUISITES:
//    1. npm install firebase-admin
//    2. Download serviceAccountKey.json from Firebase Console
//       (Project Settings → Service Accounts → Generate New Private Key)
//    3. Place serviceAccountKey.json in this directory
// ============================================================

const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const fs = require('fs');
const path = require('path');

// ── CONFIG ──────────────────────────────────────────────────

const COLLECTION_PATH = 'stores/store001/products';
const SERVICE_ACCOUNT_PATH = path.join(__dirname, 'serviceAccountKey.json');
const OVERWRITE = process.argv.includes('--overwrite');
const BATCH_SIZE = 500; // Firestore batch write limit

// ── LOAD PRODUCT DATABASE ──────────────────────────────────
// database.js exports `const PRODUCT_DATABASE = [...]` — not a module.
// We extract the array by evaluating the file in a sandboxed context.

function loadProductDatabase() {
  const dbPath = path.join(__dirname, 'database.js');
  const content = fs.readFileSync(dbPath, 'utf8');

  // Extract the array between `const PRODUCT_DATABASE = [` and `];`
  const match = content.match(/const\s+PRODUCT_DATABASE\s*=\s*(\[[\s\S]*?\]);/);
  if (!match) {
    throw new Error('Could not parse PRODUCT_DATABASE from database.js');
  }

  // Evaluate the array safely (no side effects — just a JSON-like literal)
  const fn = new Function('return ' + match[1]);
  return fn();
}

// ── NORMALIZE PRODUCT ──────────────────────────────────────
// Produces a Firestore document that includes BOTH normalized schema
// fields AND backward-compat fields so the web app can consume it
// directly without any lossy round-trip.

const UNIT_MAP = {
  'piece': 'piece', 'pc': 'piece',
  'gram': 'gram', 'gm': 'gram', 'g': 'gram',
  'kilogram': 'kilogram', 'kg': 'kilogram',
  'meter': 'meter', 'm': 'meter',
  'foot': 'feet', 'ft': 'feet',
  'coil': 'coil',
  'ml': 'ml', 'millilitre': 'ml',
  'liter': 'liter', 'litre': 'liter', 'l': 'liter',
  'can': 'can',
  'bottle': 'bottle', 'bot': 'bottle',
  'roll': 'roll',
  'sheet': 'sheet',
  'pack': 'pack',
  'box': 'box',
  'tube': 'tube',
  'set': 'set',
  'pair': 'pair',
  'bundle': 'bundle',
};

const UNIT_DEFAULTS = {
  piece:   { minQty: 1,  step: 1,  precision: 0 },
  box:     { minQty: 1,  step: 1,  precision: 0 },
  packet:  { minQty: 1,  step: 1,  precision: 0 },
  bundle:  { minQty: 1,  step: 1,  precision: 0 },
  roll:    { minQty: 1,  step: 1,  precision: 0 },
  coil:    { minQty: 1,  step: 1,  precision: 0 },
  can:     { minQty: 1,  step: 1,  precision: 0 },
  sheet:   { minQty: 1,  step: 1,  precision: 0 },
  bottle:  { minQty: 1,  step: 1,  precision: 0 },
  pack:    { minQty: 1,  step: 1,  precision: 0 },
  tube:    { minQty: 1,  step: 1,  precision: 0 },
  set:     { minQty: 1,  step: 1,  precision: 0 },
  pair:    { minQty: 1,  step: 1,  precision: 0 },
  liter:   { minQty: 0.1, step: 0.1, precision: 1 },
  ml:      { minQty: 1,  step: 1,  precision: 0 },
  gram:    { minQty: 1,  step: 1,  precision: 0 },
  kilogram:{ minQty: 0.1, step: 0.1, precision: 2 },
  meter:   { minQty: 0.1, step: 0.1, precision: 1 },
  feet:    { minQty: 0.1, step: 0.1, precision: 1 },
  inch:    { minQty: 1,  step: 1,  precision: 0 },
  mm:      { minQty: 1,  step: 1,  precision: 0 },
  cm:      { minQty: 1,  step: 1,  precision: 0 },
};

function slugify(str) {
  return str.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function normalizeProduct(raw) {
  const rawUnit = (raw.unit || 'Piece').trim().toLowerCase();
  const unitId = UNIT_MAP[rawUnit] || 'piece';
  const defaults = UNIT_DEFAULTS[unitId] || UNIT_DEFAULTS.piece;

  // Parse rack: "B-1" → "B" (strip row suffix, matching app.js behavior)
  let rack = raw.rack || null;
  if (rack && rack.includes('-')) {
    rack = rack.split('-')[0];
  }

  const numId = raw.id;
  const displayName = raw.name || '';

  return {
    // ── Normalized schema fields ─────────────────────────
    id: 'prod_' + numId,
    name: displayName,
    slug: slugify(displayName + '_' + numId),
    description: '',
    brandId: raw.brand ? slugify(raw.brand) : null,
    categoryId: raw.cat ? slugify(raw.cat) : null,
    subCategoryId: raw.sub ? slugify(raw.sub) : null,
    keywords: raw.kw || [],
    sellingMethod: 'piece',
    allowedUnits: [{
      unitId: unitId,
      price: parseFloat(raw.sellingPrice) || 0,
      minQty: defaults.minQty,
      step: defaults.step,
      precision: defaults.precision,
      isDefault: true,
    }],
    defaultSellingUnit: unitId,
    variantDimensions: [],
    currentVariant: null,
    isActive: true,
    purchasePrice: parseFloat(raw.purchasePrice) || null,
    sellingPrice: parseFloat(raw.sellingPrice) || 0,
    gst: parseFloat(raw.gst) || null,
    minStock: parseInt(raw.minStock, 10) || null,
    currentStock: parseInt(raw.currentStock, 10) || null,
    supplier: raw.supplier || null,
    rack: rack,
    row: raw.row || null,
    col: raw.col || null,
    variantType: raw.type || null,
    brand: raw.brand || null,
    subCat: raw.sub || null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),

    // ── Backward-compat fields (required by app) ────────
    // These are used by 30+ call sites in productService, app.js,
    // orderManager.js, and searchManager.js. Without them, search,
    // categories, location display, and order creation break.
    _rawId: numId,
    _cat: raw.cat || '',
    _subCat: raw.sub || '',
    _rack: rack || '',
    _row: raw.row || null,
    _col: raw.col || '',
    _displayName: displayName,
  };
}

// ── FIRESTORE MIGRATION ───────────────────────────────────

async function migrate() {
  console.log('='.repeat(60));
  console.log('  StorePilot Product Migration');
  console.log('  Target: ' + COLLECTION_PATH);
  console.log('  Mode:   ' + (OVERWRITE ? 'OVERWRITE' : 'SKIP EXISTING'));
  console.log('='.repeat(60));
  console.log('');

  // 1. Load service account
  if (!fs.existsSync(SERVICE_ACCOUNT_PATH)) {
    console.error('ERROR: serviceAccountKey.json not found at:');
    console.error('  ' + SERVICE_ACCOUNT_PATH);
    console.error('');
    console.error('Download it from Firebase Console:');
    console.error('  Project Settings → Service Accounts → Generate New Private Key');
    process.exit(1);
  }

  const serviceAccount = JSON.parse(fs.readFileSync(SERVICE_ACCOUNT_PATH, 'utf8'));

  // 2. Initialize Firebase Admin
  initializeApp({
    credential: cert(serviceAccount),
  });

  const db = getFirestore();
  console.log('[1/4] Firebase Admin SDK initialized');
  console.log('       Project: ' + serviceAccount.project_id);
  console.log('');

  // 3. Load products from database.js
  const rawProducts = loadProductDatabase();
  console.log('[2/4] Loaded ' + rawProducts.length + ' products from database.js');
  console.log('');

  // 4. Normalize all products
  const normalized = rawProducts.map(normalizeProduct);
  console.log('[3/4] Normalized ' + normalized.length + ' products');
  console.log('       Fields per doc: ' + Object.keys(normalized[0]).length);
  console.log('');

  // 5. Upload in batches
  console.log('[4/4] Uploading to Firestore...');
  console.log('');

  let uploaded = 0;
  let skipped = 0;
  let failed = 0;
  const errors = [];

  // Process in batches of BATCH_SIZE
  for (let i = 0; i < normalized.length; i += BATCH_SIZE) {
    const batch = normalized.slice(i, i + BATCH_SIZE);
    const batchNum = Math.floor(i / BATCH_SIZE) + 1;
    const totalBatches = Math.ceil(normalized.length / BATCH_SIZE);

    // Check which docs already exist (unless overwriting)
    let docsToWrite = batch;
    if (!OVERWRITE) {
      const existingChecks = await Promise.all(
        batch.map(doc => db.collection(COLLECTION_PATH).doc(doc.id).get())
      );
      docsToWrite = batch.filter((doc, idx) => !existingChecks[idx].exists);
      skipped += batch.length - docsToWrite.length;
    }

    if (docsToWrite.length === 0) {
      process.stdout.write(`  Batch ${batchNum}/${totalBatches}: 0 writes (all skipped)\n`);
      continue;
    }

    // Firestore batch write
    const firestoreBatch = db.batch();
    for (const doc of docsToWrite) {
      const ref = db.collection(COLLECTION_PATH).doc(doc.id);
      firestoreBatch.set(ref, doc);
    }

    try {
      await firestoreBatch.commit();
      uploaded += docsToWrite.length;
      process.stdout.write(
        `  Batch ${batchNum}/${totalBatches}: ${docsToWrite.length} written` +
        (batch.length - docsToWrite.length > 0 ? ` (${batch.length - docsToWrite.length} skipped)` : '') + '\n'
      );
    } catch (e) {
      failed += docsToWrite.length;
      errors.push({ batch: batchNum, error: e.message });
      process.stdout.write(
        `  Batch ${batchNum}/${totalBatches}: FAILED — ${e.message}\n`
      );
    }
  }

  // 6. Summary
  console.log('');
  console.log('='.repeat(60));
  console.log('  MIGRATION COMPLETE');
  console.log('='.repeat(60));
  console.log('');
  console.log('  Total products:  ' + rawProducts.length);
  console.log('  Uploaded:        ' + uploaded);
  console.log('  Skipped:         ' + skipped);
  console.log('  Failed:          ' + failed);
  console.log('');

  if (errors.length > 0) {
    console.log('  Errors:');
    errors.forEach(e => {
      console.log('    Batch ' + e.batch + ': ' + e.error);
    });
    console.log('');
  }

  if (uploaded > 0) {
    console.log('  Firestore path: ' + COLLECTION_PATH);
    console.log('  Document count: ' + (uploaded + skipped) + ' (uploaded + existing)');
    console.log('');
  }

  if (failed === 0) {
    console.log('  All products migrated successfully');
  } else {
    console.log('  ' + failed + ' products failed — re-run to retry');
  }

  console.log('');
  process.exit(failed > 0 ? 1 : 0);
}

// ── RUN ─────────────────────────────────────────────────────

migrate().catch(e => {
  console.error('Migration failed:', e);
  process.exit(1);
});
