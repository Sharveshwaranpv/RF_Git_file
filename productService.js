// ============================================================
//  PRODUCTSERVICE.JS  —  Product Domain Service (Phase 1)
//  Handles products, brands, categories, variants, selling units.
//  All product data currently reads from database.js (temporary).
//  Future: swap to DBAdapter + Firebase without changing consumers.
// ============================================================

const ProductService = (function () {
  let _productCache = null;
  let _categoryCache = null;
  let _brandCache = null;
  let _locationCache = null;

  // Converts flat database.js records into schema-compliant shapes.
  // This is a bridge — when we migrate to Firebase, this goes away.

  function _normalizeCategory(name) {
    return Schema.Category({
      id: _slugify(name),
      name: name,
      slug: _slugify(name),
      displayOrder: 0,
      icon: null,
      parentId: null,
      keywords: []
    });
  }

  function _normalizeSubCategory(name, parentId) {
    return {
      id: _slugify(name),
      name: name,
      slug: _slugify(name),
      parentId: parentId
    };
  }

  function _normalizeBrand(name) {
    return Schema.Brand({
      id: _slugify(name),
      name: name,
      slug: _slugify(name),
      country: null,
      website: null,
      contactEmail: null,
      contactPhone: null
    });
  }

  function _normalizeLocation(name, hasRow) {
    return Schema.Location({
      id: _slugify(name),
      name: name,
      type: hasRow ? 'rack' : 'floor_zone',
      zone: null,
      metadata: hasRow ? { rows: 5, columns: 5 } : {}
    });
  }


  // Each product category has structured variant dimensions.
  // Instead of a flat "variantType" string, products have multiple
  // dimensions with selectable options.

  function _buildVariantDimensions(category, subCategory) {
    const dims = {
      'Hardware': [
        { key: 'material', label: 'Material', options: ['Mild Steel', 'Stainless Steel', 'Carbon Steel'] },
        { key: 'type', label: 'Type', options: ['Cut-Off Wheel', 'Abrasive', 'Sand Paper', 'Flap Disc'] },
      ],
      'Paint': [
        { key: 'finish', label: 'Finish', options: ['Interior', 'Exterior', 'Primer', 'Wood Stain', 'Metallic'] },
        { key: 'packSize', label: 'Pack Size', options: ['50ml', '100ml', '250ml', '500ml', '1L', '4L', '10L', '20L'] },
      ],
      'Primer': [
        { key: 'finish', label: 'Finish', options: ['Wood Primer', 'Anti Rust', 'Red Oxide', 'Multi Surface'] },
        { key: 'packSize', label: 'Pack Size', options: ['250ml', '500ml', '1L', '4L'] },
      ],
      'Plumbing': [
        { key: 'material', label: 'Material', options: ['PVC', 'CPVC', 'UPVC', 'GI', 'PPR'] },
        { key: 'diameter', label: 'Diameter', options: ['1/2"', '3/4"', '1"', '1.25"', '1.5"', '2"'] },
        { key: 'rating', label: 'Rating', options: ['Light', 'Heavy', 'Class A', 'Class B'] },
      ],
      'Electrical': [
        { key: 'type', label: 'Type', options: ['Modular', 'LED', 'Conduit', 'Wire', 'MCB'] },
        { key: 'rating', label: 'Rating', options: ['6A', '16A', '20A', '32A', '63A'] },
      ],
      'Fasteners': [
        { key: 'type', label: 'Type', options: ['Nails', 'Hex Bolt', 'Coach Bolt', 'Expansion', 'Pop Rivet', 'Screw'] },
        { key: 'size', label: 'Size', options: ['1"', '1.5"', '2"', '2.5"', '3"', '4"', '6"'] },
      ],
      'Tools': [
        { key: 'type', label: 'Type', options: ['Hand Tool', 'Power Tool', 'Spirit Level', 'Measuring'] },
      ],
      'Chemicals': [
        { key: 'type', label: 'Type', options: ['Waterproofing', 'Bonding Agent', 'Adhesive', 'Lubricant', 'Sealant', 'Thinner'] },
        { key: 'packSize', label: 'Pack Size', options: ['100ml', '500ml', '1L', '5L', '20L'] },
      ],
      'Materials': [
        { key: 'type', label: 'Type', options: ['Plaster of Paris', 'Wall Putty', 'White Cement', 'Powder'] },
      ],
      'Accessories': [
        { key: 'type', label: 'Type', options: ['Paint Brush', 'Roller', 'Cotton', 'Sponge', 'Foam', 'Tape'] },
        { key: 'size', label: 'Size', options: ['1"', '2"', '3"', '4"', '6"'] },
      ],
    };

    // Return structured dimensions, falling back to a generic "type" dimension
    return dims[category] || [
      { key: 'type', label: 'Type', options: [] }
    ];
  }

  // Legacy alias — returns the old flat format for backward compat
  function _buildVariantSchema(category, subCategory) {
    return _buildVariantDimensions(category, subCategory).map(d => ({
      key: d.key,
      label: d.label,
      type: 'select',
      options: d.options
    }));
  }

  function _slugify(str) {
    return str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  // Pure 1:1 mapper. Each legacy record → one normalized product.
  // No merging, no deduplication, no data transformation.
  // The original PRODUCT_DATABASE is never modified.

  // Maps legacy unit strings to central UNITS registry IDs
  const _UNIT_MAP = {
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

  // Derives sellingMethod from the unit type
  function _deriveSellingMethod(unitId) {
    const unit = Schema.UNITS[unitId];
    if (!unit) return 'piece';
    switch (unit.type) {
      case Schema.MEASUREMENT_TYPES.WEIGHT: return 'weight';
      case Schema.MEASUREMENT_TYPES.LENGTH: return 'length';
      case Schema.MEASUREMENT_TYPES.VOLUME: return 'volume';
      case Schema.MEASUREMENT_TYPES.AREA:   return 'area';
      default: return 'piece';
    }
  }

  function _getAllowedUnitsForProduct(raw, unitId, price) {
    if (raw.allowedUnits && Array.isArray(raw.allowedUnits) && raw.allowedUnits.length > 0) {
      // Map existing to ensure both unit/unitId are set
      return raw.allowedUnits.map(u => {
        const uid = u.unitId || u.unit;
        const uDef = Schema.UNITS[uid] || Schema.UNITS.piece;
        const uDefaults = Schema.UNIT_DEFAULTS[uid] || Schema.UNIT_DEFAULTS.piece;
        return {
          unit: uid,
          unitId: uid,
          label: u.label || uDef.label,
          price: u.price !== undefined ? u.price : price,
          conversionFactor: u.conversionFactor !== undefined ? u.conversionFactor : (u.isDefault ? 1 : null),
          minQty: u.minQty !== undefined ? u.minQty : uDefaults.minQty,
          step: u.step !== undefined ? u.step : uDefaults.step,
          precision: u.precision !== undefined ? u.precision : uDefaults.precision,
          isDefault: !!u.isDefault
        };
      });
    }

    const name = (raw.name || '').toLowerCase();
    const cat = (raw.cat || '').toLowerCase();
    const sub = (raw.sub || '').toLowerCase();

    let unitIds = [unitId];

    if (name.includes('pvc pipe') || name.includes('pvc conduit') || (sub.includes('pipe') && name.includes('pvc'))) {
      unitIds = ['piece', 'meter', 'feet', 'inch'];
    } else if (cat.includes('paint') || sub.includes('paint')) {
      unitIds = ['can', 'liter', 'ml'];
    } else if (name.includes('chalk') || name.includes('powder') || name.includes('putty')) {
      unitIds = ['kilogram', 'gram', 'packet'];
    } else if (name.includes('nail') || name.includes('screw') || name.includes('bolt') || sub.includes('nail') || sub.includes('screw')) {
      unitIds = [unitId, 'kilogram', 'gram', 'piece'].filter((v, i, a) => a.indexOf(v) === i);
    } else if (name.includes('wire') || name.includes('rope') || name.includes('conduit') || name.includes('cable')) {
      unitIds = [unitId, 'roll', 'coil', 'meter', 'feet'].filter((v, i, a) => a.indexOf(v) === i);
    } else {
      unitIds = [unitId, 'piece', 'box', 'packet'].filter((v, i, a) => a.indexOf(v) === i);
    }

    return unitIds.map(uid => {
      const uDef = Schema.UNITS[uid] || Schema.UNITS.piece;
      const uDefaults = Schema.UNIT_DEFAULTS[uid] || Schema.UNIT_DEFAULTS.piece;
      return {
        unit: uid,
        unitId: uid,
        label: uDef.label,
        price: price,
        conversionFactor: uid === unitId ? 1 : null,
        minQty: uDefaults.minQty,
        step: uDefaults.step,
        precision: uDefaults.precision,
        isDefault: uid === unitId
      };
    });
  }

  function migrateProduct(raw) {
    // Map legacy unit string to central unit ID
    const rawUnit = (raw.unit || 'Piece').trim().toLowerCase();
    const unitId = _UNIT_MAP[rawUnit] || 'piece';
    const unitDef = Schema.UNITS[unitId] || Schema.UNITS.piece;
    const defaults = Schema.UNIT_DEFAULTS[unitId] || Schema.UNIT_DEFAULTS.piece;

    const price = parseFloat(raw.sellingPrice) || 0;
    const allowedUnits = _getAllowedUnitsForProduct(raw, unitId, price);

    const sellingMethod = _deriveSellingMethod(unitId);

    // Preserve lifecycle timestamps carried in the legacy local mirror
    // (written by saveProductsToDB). Missing → Schema default (now).
    const rawCreatedAt = _normalizeDateValue(raw.createdAt);
    const rawUpdatedAt = _normalizeDateValue(raw.updatedAt);

    // Schema.Product returns a fixed shape — spread it, then attach
    // backward-compat fields that downstream code depends on.
    const base = Schema.Product({
      id: 'prod_' + raw.id,
      name: raw.name,
      slug: _slugify(raw.name + '_' + raw.id),
      brandId: raw.brand ? _slugify(raw.brand) : null,
      categoryId: raw.cat ? _slugify(raw.cat) : null,
      subCategoryId: raw.sub ? _slugify(raw.sub) : null,
      keywords: raw.kw || [],
      sellingMethod: sellingMethod,
      allowedUnits: allowedUnits,
      defaultSellingUnit: unitId,
      variantDimensions: _buildVariantDimensions(raw.cat, raw.sub),
      isActive: raw.isActive !== false,
      purchasePrice: parseFloat(raw.purchasePrice) || null,
      sellingPrice: price,
      gst: parseFloat(raw.gst) || null,
      minStock: parseInt(raw.minStock, 10) || null,
      currentStock: parseInt(raw.currentStock, 10) || null,
      supplier: raw.supplier || null,
      rack: raw.rack || null,
      row: raw.row || null,
      col: raw.col || null,
      variantType: raw.type || null,
      brand: raw.brand || null,
      subCat: raw.sub || null,
      createdAt: rawCreatedAt,
      updatedAt: rawUpdatedAt,
    });

    return {
      ...base,
      // Backward-compat fields used by searchProducts, toLegacyProduct,
      // formatLocationShort, renderSearchResults, _ensureCache, etc.
      _rawId: raw.id,
      _cat: raw.cat,
      _subCat: raw.sub || null,
      _rack: raw.rack || null,
      _row: raw.row || null,
      _col: raw.col || null,
      _displayName: raw.name,
      isActive: raw.isActive !== false,
      isDeleted: !!raw.isDeleted
    };
  }

  function migrateLegacyProducts(rawDb) {
    if (!rawDb || !Array.isArray(rawDb)) return [];
    return rawDb.map(migrateProduct);
  }


  function _ensureCache() {
    if (_productCache) return;

    _productCache = new Map();
    _categoryCache = new Map();
    _brandCache = new Map();
    _locationCache = new Map();

    // Priority 1: Firestore cache (from previous loadProductsFromFirestore call)
    let firestoreCache = null;
    try {
      const rawFirestore = localStorage.getItem('rackfinder_product_database_firestore');
      if (rawFirestore) {
        firestoreCache = JSON.parse(rawFirestore);
      }
    } catch (e) { /* ignore parse errors */ }

    if (firestoreCache && firestoreCache.length > 0) {
      _rebuildCacheFromFirestoreDocs(firestoreCache);
      return;
    }

    // Priority 2: Local product database (from localStorage or database.js)
    let rawDb = localStorage.getItem('rackfinder_product_database');
    let dbToUse = null;
    if (rawDb) {
      try {
        dbToUse = JSON.parse(rawDb);
      } catch (e) {
        ErrorLogger.error('Failed to parse saved product database', { module: 'ProductService', fn: '_ensureCache', stack: e.stack });
      }
    }
    if (!dbToUse && typeof PRODUCT_DATABASE !== 'undefined' && Array.isArray(PRODUCT_DATABASE)) {
      dbToUse = PRODUCT_DATABASE;
    }

    if (dbToUse) {
      dbToUse.forEach(item => {
        if (item.rack && item.rack.includes('-')) {
          item.rack = item.rack.split('-')[0];
        }
      });
      if (typeof AuthService === 'undefined' || AuthService.canWrite()) {
        localStorage.setItem('rackfinder_product_database', JSON.stringify(dbToUse));
      }
    }

    if (dbToUse) {
      const migrated = migrateLegacyProducts(dbToUse);
      for (const normalized of migrated) {
        _productCache.set(normalized.id, normalized);

        if (!_categoryCache.has(normalized.categoryId)) {
          _categoryCache.set(normalized.categoryId, _normalizeCategory(normalized._cat));
        }

        const brandName = normalized.brand;
        if (brandName && normalized.brandId && !_brandCache.has(normalized.brandId)) {
          _brandCache.set(normalized.brandId, _normalizeBrand(brandName));
        }

        const locId = normalized.rack ? _slugify(normalized.rack) : null;
        if (locId && !_locationCache.has(locId)) {
          _locationCache.set(locId, _normalizeLocation(normalized.rack, !!normalized.row));
        }
      }
    }
  }

  // Async: tries Firestore first, falls back silently to local cache.
  // Call this once on boot after _ensureCache() has run.
  // The sync cache is already populated from localStorage/database.js,
  // so the UI works immediately. When Firestore data arrives, it
  // seamlessly replaces the cache.

  const FIRESTORE_COLLECTION = 'stores/store001/products';

  async function loadProductsFromFirestore() {
    if (typeof DBAdapter === 'undefined' || !DBAdapter.isFirestoreAvailable()) {
      return false;
    }

    try {
      const result = await DBAdapter.readCollectionFromFirestore(FIRESTORE_COLLECTION);
      if (!result || !result.docs || result.docs.length === 0) {
        console.log('[ProductService] Firestore "' + FIRESTORE_COLLECTION + '" empty or unavailable — using local database');
        return false;
      }

      console.log('[ProductService] Loaded ' + result.docs.length + ' products from Firestore');

      // Firestore docs are already normalized (written by migrate_products.js).
      // They contain BOTH schema fields AND backward-compat fields (_cat, _subCat, etc.).
      // Populate the cache directly — no round-trip through legacy format.
      _rebuildCacheFromFirestoreDocs(result.docs);

      // Persist to localStorage as cache (so next load is instant)
      // Store the raw Firestore docs so _ensureCache can re-populate from them
      if (typeof AuthService === 'undefined' || AuthService.canWrite()) {
        localStorage.setItem('rackfinder_product_database_firestore', JSON.stringify(result.docs));
      }

      return true;
    } catch (e) {
      ErrorLogger.warn('Firestore load failed: ' + e.message, { module: 'ProductService', fn: 'loadProductsFromFirestore' });
      return false;
    }
  }

  // Normalize any date-like value (Firestore Timestamp, Date, ISO string,
  // epoch number, or Date-stamped string) to a single ISO-8601 string.
  // Returns null for missing/unparseable values so the UI can fall back to '—'.
  // This is the single boundary where date normalization happens — UI code
  // always receives a valid ISO string (or null) and never needs to convert.
  function _normalizeDateValue(value) {
    if (value instanceof Date) {
      return !isNaN(value.getTime()) ? value.toISOString() : null;
    }
    if (value && typeof value === 'object' && typeof value.toDate === 'function') {
      try {
        const d = value.toDate();
        return !isNaN(d.getTime()) ? d.toISOString() : null;
      } catch (e) {
        return null;
      }
    }
    if (typeof value === 'string' && String(value).trim()) {
      const d = new Date(String(value));
      return !isNaN(d.getTime()) ? d.toISOString() : null;
    }
    if (typeof value === 'number' && isFinite(value)) {
      const d = new Date(value);
      return !isNaN(d.getTime()) ? d.toISOString() : null;
    }
    return null;
  }

  // Rebuild cache directly from Firestore documents (already normalized).
  // This bypasses the legacy → normalize round-trip entirely.
  function _rebuildCacheFromFirestoreDocs(docs) {
    _productCache = new Map();
    _categoryCache = new Map();
    _brandCache = new Map();
    _locationCache = new Map();

    for (const doc of docs) {
      // Each doc is a full normalized product with backward-compat fields.
      // Ensure it has all required fields with defaults.
      const product = {
        // Schema fields (from migration)
        id: doc.id || ('prod_' + doc._rawId),
        name: doc.name || '',
        slug: doc.slug || '',
        description: doc.description || '',
        brandId: doc.brandId || null,
        categoryId: doc.categoryId || null,
        subCategoryId: doc.subCategoryId || null,
        keywords: doc.keywords || [],
        barcode: doc.barcode || null,
        sellingMethod: doc.sellingMethod || 'piece',
        allowedUnits: doc.allowedUnits || [],
        defaultSellingUnit: doc.defaultSellingUnit || 'piece',
        // Build variantDimensions from category if not in Firestore doc
        variantDimensions: (doc.variantDimensions && doc.variantDimensions.length > 0)
          ? doc.variantDimensions
          : _buildVariantDimensions(doc._cat || '', doc._subCat || ''),
        currentVariant: doc.currentVariant || null,
        isActive: doc.isActive !== false,
        isDeleted: !!doc.isDeleted,
        purchasePrice: doc.purchasePrice || null,
        sellingPrice: doc.sellingPrice || 0,
        gst: doc.gst || null,
        minStock: doc.minStock || null,
        currentStock: doc.currentStock || null,
        supplier: doc.supplier || null,
        rack: doc.rack || null,
        row: doc.row || null,
        col: doc.col || null,
        variantType: doc.variantType || null,
        brand: doc.brand || null,
        subCat: doc.subCat || null,
        createdAt: _normalizeDateValue(doc.createdAt) || new Date().toISOString(),
        updatedAt: _normalizeDateValue(doc.updatedAt) || new Date().toISOString(),

        // Backward-compat fields (from migration, required by app)
        _rawId: _legacyNumericId(doc),
        _cat: doc._cat || doc.categoryId || '',
        _subCat: doc._subCat || doc.subCategoryId || '',
        _rack: doc._rack || doc.rack || '',
        _row: doc._row !== undefined ? doc._row : (doc.row || null),
        _col: doc._col || doc.col || '',
        _displayName: doc._displayName || doc.name || '',
      };

      _productCache.set(product.id, product);

      if (product.categoryId && !_categoryCache.has(product.categoryId)) {
        _categoryCache.set(product.categoryId, _normalizeCategory(product._cat || product.categoryId));
      }

      const brandName = product.brand;
      if (brandName && product.brandId && !_brandCache.has(product.brandId)) {
        _brandCache.set(product.brandId, _normalizeBrand(brandName));
      }

      const locId = product.rack ? _slugify(product.rack) : null;
      if (locId && !_locationCache.has(locId)) {
        _locationCache.set(locId, _normalizeLocation(product.rack, !!product.row));
      }
    }
  }

  // Single source of truth for resolving any product reference to the
  // canonical cache key (product.id). Accepts:
  //   - canonical schema ids          ('prod_1')
  //   - legacy numeric ids            (1, '1')   -> 'prod_1'
  //   - prod_-prefixed ids            ('prod_5') -> 'prod_5'
  //   - bare Firestore document ids   ('xyz123') -> 'xyz123'
  //   - legacy _rawId                 (_rawId: 7) -> whichever key owns it
  function _resolveProductId(id) {
    if (id === null || id === undefined) return null;
    _ensureCache();

    if (typeof id === 'string' && _productCache.has(id)) return id;

    const str = String(id);
    if (_productCache.has(str)) return str;

    if (str.indexOf('prod_') === 0) {
      const stripped = str.substring(5);
      if (_productCache.has(stripped)) return stripped;
    }

    const prefixed = 'prod_' + str;
    if (_productCache.has(prefixed)) return prefixed;

    // Legacy _rawId fallback (e.g. Firestore docs whose document id is
    // a hash but whose _rawId still holds the original numeric legacy id).
    const rawCandidates = str.indexOf('prod_') === 0 ? [str, str.substring(5)] : [str];
    for (const key of _productCache.keys()) {
      const product = _productCache.get(key);
      if (product && product._rawId !== undefined && product._rawId !== null &&
          (String(product._rawId) === rawCandidates[0] || String(product._rawId) === rawCandidates[1])) {
        return key;
      }
    }

    return null;
  }

  // Best legacy numeric id for a product: _rawId when present, otherwise the
  // numeric suffix of a prod_-prefixed id, otherwise the id as-is.
  function _legacyNumericId(p) {
    if (p && p._rawId !== undefined && p._rawId !== null && p._rawId !== '') return p._rawId;
    if (typeof p.id === 'string' && p.id.indexOf('prod_') === 0) {
      const n = parseInt(p.id.substring(5), 10);
      if (!isNaN(n)) return n;
    }
    return p.id;
  }

  function saveProductsToDB() {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return;
    const list = Array.from(_productCache.values());
    const rawList = list.map(p => {
      const numId = _legacyNumericId(p);
      return {
        id: numId,
        name: p.name,
        cat: p._cat || p.categoryId || 'Hardware',
        sub: p._subCat || p.subCategory || p.subcategory || '',
        brand: p.brandName || p.brand || 'Generic',
        type: p.type || '',
        unit: p.unit || 'Piece',
        purchasePrice: Number(p.purchasePrice) || 0,
        sellingPrice: Number(p.sellingPrice) || 0,
        gst: Number(p.gst) || 18,
        minStock: Number(p.minStock) || 0,
        currentStock: Number(p.currentStock) || 0,
        supplier: p.supplier || '',
        rack: p.rack || '',
        row: p.row !== undefined ? p.row : null,
        col: p.col || '',
        grade: p.grade || null,
        allowedUnits: p.allowedUnits,
        // Preserve lifecycle timestamps through the legacy local mirror so
        // updatedAt survives reload/restart (normalization stays in the
        // service layer; UI never converts dates).
        createdAt: _normalizeDateValue(p.createdAt) || null,
        updatedAt: _normalizeDateValue(p.updatedAt) || null
      };
    });
    localStorage.setItem('rackfinder_product_database', JSON.stringify(rawList));
    
    // Also update Firestore cache so local edits persist across reloads
    if (localStorage.getItem('rackfinder_product_database_firestore')) {
      localStorage.setItem('rackfinder_product_database_firestore', JSON.stringify(list));
    }
    
    if (typeof PRODUCT_DATABASE !== 'undefined') {
      PRODUCT_DATABASE.length = 0;
      PRODUCT_DATABASE.push(...rawList);
    }
    
    _productCache = null;
    _ensureCache();
  }


  function getProduct(id) {
    const canonicalId = _resolveProductId(id);
    return canonicalId ? _productCache.get(canonicalId) : null;
  }

  function getAllProducts(includeDeleted = false) {
    _ensureCache();
    const list = Array.from(_productCache.values());
    if (includeDeleted) return list;
    return list.filter(p => !p.isDeleted);
  }

  function searchProducts(query, categoryId, subcategoryId) {
    _ensureCache();
    const q = (query || '').trim().toLowerCase();

    let results = getAllProducts();

    // Only filter by category/subcategory if search query is empty
    if (!q) {
      if (categoryId && categoryId !== 'All') {
        results = results.filter(p => p.categoryId === _slugify(categoryId) || p._cat === categoryId);
      }

      if (categoryId === 'Paint' && subcategoryId && subcategoryId !== 'All') {
        const sub = subcategoryId.toLowerCase();
        results = results.filter(p => {
          const nameLower = p.name.toLowerCase();
          const variantLower = (p.variantType || '').toLowerCase();
          const subCatLower = (p._subCat || '').toLowerCase();
          const keywords = (p.keywords || []).map(k => k.toLowerCase());
          
          return nameLower.includes(sub) || 
                 variantLower.includes(sub) || 
                 subCatLower.includes(sub) || 
                 keywords.some(k => k.includes(sub));
        });
      }
    }

    if (q && q.length >= 2) {
      const scored = results.map(p => {
        const nameLower = p.name.toLowerCase();
        const displayNameLower = (p._displayName || '').toLowerCase();
        const variantLower = (p.variantType || '').toLowerCase();
        let score = 0;

        // 1. Exact Match (100)
        if (nameLower === q || displayNameLower === q || variantLower === q) {
          score = 100;
        } 
        // 2. Starts With (80 — name, 70 — variant, 60 — word-level)
        else if (nameLower.startsWith(q) || displayNameLower.startsWith(q)) {
          score = 80;
        } 
        else if (variantLower.startsWith(q)) {
          score = 70;
        }
        else {
          const words = nameLower.split(/[\s\-()]+/);
          const displayWords = displayNameLower.split(/[\s\-()]+/);
          const variantWords = variantLower.split(/[\s\-()]+/);
          if (words.some(w => w.startsWith(q)) || displayWords.some(w => w.startsWith(q)) || variantWords.some(w => w.startsWith(q))) {
            score = 60;
          } 
          // 3. Contains (40)
          else if (nameLower.includes(q) || displayNameLower.includes(q) || variantLower.includes(q)) {
            score = 40;
          }
        }

        // 4. Keyword Match (30 — exact, 25 — starts-with, 15 — contains)
        if (score === 0) {
          const keywords = p.keywords || [];
          if (keywords.some(k => k.toLowerCase() === q)) {
            score = 30;
          } else if (keywords.some(k => k.toLowerCase().startsWith(q))) {
            score = 25;
          } else if (keywords.some(k => k.toLowerCase().includes(q))) {
            score = 15;
          }
        }

        // 5. Brand / Category Match (10 — starts-with, 5 — contains)
        if (score === 0) {
          const brand = (p.brand || '').toLowerCase();
          const cat = (p._cat || '').toLowerCase();
          const subCat = (p._subCat || '').toLowerCase();
          if (brand.startsWith(q) || cat.startsWith(q) || subCat.startsWith(q)) {
            score = 10;
          } else if (brand.includes(q) || cat.includes(q) || subCat.includes(q)) {
            score = 5;
          }
        }

        return { product: p, score };
      }).filter(item => item.score > 0);

      // Sort by score desc, then by name using natural sorting (ascending size/value)
      scored.sort((a, b) => {
        if (b.score !== a.score) {
          return b.score - a.score;
        }
        return a.product.name.localeCompare(b.product.name, undefined, { numeric: true, sensitivity: 'base' });
      });

      results = scored.map(item => item.product);
    } else {
      results.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    }

    return results;
  }


  function getCategories() {
    _ensureCache();
    return Array.from(_categoryCache.values());
  }

  function getCategoryNames() {
    _ensureCache();
    return Array.from(_categoryCache.values()).map(c => c.name).sort();
  }

  function getCategoryById(id) {
    _ensureCache();
    return _categoryCache.get(id) || null;
  }


  function getBrands() {
    _ensureCache();
    return Array.from(_brandCache.values());
  }

  function getBrandById(id) {
    _ensureCache();
    return _brandCache.get(id) || null;
  }


  function getVariantDimensions(productId) {
    const product = getProduct(productId);
    return product ? product.variantDimensions || [] : [];
  }

  function setProductVariant(productId, variant) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return false;
    const product = getProduct(productId);
    if (!product) return false;
    product.currentVariant = variant || null;
    product.updatedAt = new Date().toISOString();
    return true;
  }

  function getVariantLabel(variant) {
    if (!variant || typeof variant !== 'object') return '';
    return Object.values(variant).filter(Boolean).join(' / ');
  }

  function getVariantSchema(productId) {
    // Legacy compat — returns flat format for existing UI
    const product = getProduct(productId);
    return product ? _buildVariantSchema(product._cat, product._subCat) : [];
  }

  function getProductVariants(productId) {
    const product = getProduct(productId);
    if (!product) return [];
    return [Schema.ProductVariant({
      id: product.id + '_default',
      productId: product.id,
      attributes: {},
      sku: null,
      barcode: product.barcode,
      sellingPrice: null,
      costPrice: null,
      isActive: true
    })];
  }


  function getSellingUnits(productId) {
    const product = getProduct(productId);
    if (!product) return [];
    const unit = product.defaultSellingUnit || 'piece';
    return [Schema.SellingUnit({
      id: product.id + '_unit_' + unit,
      productId: product.id,
      unit: unit,
      label: unit,
      factor: 1,
      isDefault: true,
      isActive: true
    })];
  }


  function getLocation(id) {
    _ensureCache();
    return _locationCache.get(id) || null;
  }

  function getAllLocations() {
    _ensureCache();
    return Array.from(_locationCache.values());
  }

  function getProductLocations(productId) {
    const product = getProduct(productId);
    if (!product) return [];
    return [Schema.ProductLocation({
      id: 'pl_' + product._rawId,
      productId: product.id,
      variantId: null,
      locationId: _slugify(product._rack),
      position: { row: product._row, col: product._col, bin: null },
      isPrimary: true,
      notes: product._row ? null : 'Special zone — check floor area'
    })];
  }

  function getPrimaryLocation(productId) {
    const locs = getProductLocations(productId);
    return locs.find(pl => pl.isPrimary) || locs[0] || null;
  }

  // ── LOCATION FORMATTERS (moved from searchManager) ─────────

  function formatLocationShort(productOrItem) {
    const p = productOrItem;
    if (!p.rack) return null;
    const rackLetter = p.rack.split('-')[0];
    if (!p.row) return rackLetter;
    const colStr = String(p.col == null ? '' : p.col).toLowerCase();
    return `${rackLetter}-(${p.row},${colStr})`;
  }

  function formatLocationFull(productOrItem) {
    const p = productOrItem;
    if (!p.rack) {
      return { rack: 'Location not assigned', detail: 'Rack location will be added during store setup' };
    }
    const rackLetter = p.rack.split('-')[0];
    if (!p.row) {
      return { rack: rackLetter, detail: 'Special zone — check floor area' };
    }
    const colStr = String(p.col == null ? '' : p.col).toLowerCase();
    return { rack: 'Rack — ' + rackLetter, detail: 'Row ' + p.row + ', Column ' + colStr };
  }


  function getProductWithUnits(productId) {
    return getProduct(productId);
  }

  function getUnitsForProduct(productId) {
    const product = getProduct(productId);
    return product ? product.allowedUnits || [] : [];
  }

  function getAllUnits() {
    return Object.values(Schema.UNITS);
  }

  // ═══════════════════════════════════════════════════════════
  //  PRICE ENGINE  —  Single source of truth for all pricing.
  //  UI never calculates prices. Every screen calls this.
  //  Input:  {product, unitId, qty}
  //  Output: {unitPrice, totalPrice, displayText}
  // ═══════════════════════════════════════════════════════════

  function calculateLineItem(productId, qty, unitId) {
    const product = getProduct(productId);
    if (!product) return null;

    const units = product.allowedUnits || [];
    let unitConf = units.find(u => u.unitId === unitId);
    if (!unitConf) {
      unitConf = units.find(u => u.isDefault) || units[0];
    }
    if (!unitConf) return null;

    const actualQty = parseFloat(qty) || 0;
    const unitPrice = unitConf.price;  // Price per this unit — set by user
    const totalPrice = actualQty * unitPrice;

    const registryUnit = Schema.UNITS[unitConf.unitId] || { symbol: unitConf.unitId };
    const sym = registryUnit.symbol;
    const label = unitConf.label || registryUnit.label;

    // Display format depends on whether unit is a "count" type or a "measured" type
    const unitType = registryUnit.type || Schema.MEASUREMENT_TYPES.COUNT;
    const isCount = unitType === Schema.MEASUREMENT_TYPES.COUNT;

    let displayText;
    if (isCount) {
      displayText = `${actualQty} ${label} × ₹${unitPrice.toFixed(2)} = ₹${totalPrice.toFixed(2)}`;
    } else {
      displayText = `${actualQty} ${label} × ₹${unitPrice.toFixed(2)}/${label} = ₹${totalPrice.toFixed(2)}`;
    }

    return {
      productId: product.id,
      name: product.name,
      qty: actualQty,
      unitId: unitConf.unitId,
      unitLabel: label,
      unitPrice: unitPrice,
      totalPrice: totalPrice,
      displayText: displayText
    };
  }

  function updateUnitPrice(productId, unitId, newPrice) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return false;
    const product = getProduct(productId);
    if (!product) return false;

    const units = product.allowedUnits || [];
    const unitConf = units.find(u => u.unitId === unitId);
    if (!unitConf) return false;

    const val = parseFloat(newPrice);
    if (isNaN(val) || val < 0) return false;

    unitConf.price = val;
    product.updatedAt = new Date().toISOString();
    return true;
  }

  function getUnitPrice(productId, unitId) {
    const product = getProduct(productId);
    if (!product) return null;

    const units = product.allowedUnits || [];
    const unitConf = units.find(u => u.unitId === unitId);
    if (!unitConf) return null;

    return unitConf.price;
  }

  function formatPriceDisplay(qty, unitId, unitPrice) {
    const registryUnit = Schema.UNITS[unitId] || { symbol: unitId };
    const sym = registryUnit.symbol;
    const label = registryUnit.label || unitId;
    const unitType = registryUnit.type || Schema.MEASUREMENT_TYPES.COUNT;
    const isCount = unitType === Schema.MEASUREMENT_TYPES.COUNT;

    if (isCount) {
      return `${qty} ${label} × ₹${unitPrice.toFixed(2)}`;
    } else {
      return `${qty} ${label} × ₹${unitPrice.toFixed(2)}/${label}`;
    }
  }

  function createProduct(productData) {
    _ensureCache();

    var isIncompleteImport = productData._isIncompleteImport === true;

    // Read-only (demo) sessions may not create products through any path,
    // including incomplete imports.
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) {
      ErrorLogger.warn('Read-only session cannot create products', { module: 'ProductService', fn: 'createProduct' });
      return null;
    }
    // Incomplete imports bypass auth — products are saved as inactive for later completion.
    if (!isIncompleteImport && typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      ErrorLogger.warn('Unauthorized product creation attempt', { module: 'ProductService', fn: 'createProduct' });
      return null;
    }

    if (typeof SanitizationService !== 'undefined') {
      productData = Object.assign({}, productData);
      if (productData.name) productData.name = SanitizationService.sanitizeProductName(productData.name);
      if (productData.brand) productData.brand = SanitizationService.sanitizePersonName(productData.brand);
      if (productData.cat) productData.cat = SanitizationService.sanitizeCategory(productData.cat);
      if (productData.sub) productData.sub = SanitizationService.sanitizeCategory(productData.sub);
      if (productData.rack) productData.rack = SanitizationService.sanitizeRack(productData.rack);
      if (productData.description) productData.description = SanitizationService.sanitizeDescription(productData.description);
      if (productData.supplier) productData.supplier = SanitizationService.sanitizePersonName(productData.supplier);
      if (productData.barcode) productData.barcode = SanitizationService.sanitizeId(productData.barcode);
    }

    // Incomplete imports use lightweight validation (missing fields expected).
    // All other paths use full product validation.
    if (typeof ValidationService !== 'undefined') {
      var validation = isIncompleteImport
        ? ValidationService.validateIncompleteProduct(productData)
        : ValidationService.validateProduct(productData);
      if (!validation.valid) {
        ErrorLogger.warn('Product validation failed', { module: 'ProductService', fn: 'createProduct', errors: validation.errors });
        return null;
      }
    }

    let maxId = 0;
    for (const key of _productCache.keys()) {
      const numId = parseInt(key.replace('prod_', ''), 10);
      if (!isNaN(numId) && numId > maxId) maxId = numId;
    }
    const newId = maxId + 1;
    const prodId = 'prod_' + newId;

    const slug = _slugify(productData.name + '_' + newId);
    const categoryId = _slugify(productData.cat || 'Hardware');
    const brandId = _slugify(productData.brand || 'Generic');
    const subCategoryId = productData.sub ? _slugify(productData.sub) : null;

    const price = parseFloat(productData.sellingPrice) || 0;
    const purchasePrice = parseFloat(productData.purchasePrice) || 0;

    let allowedUnits = [];
    if (productData.allowedUnits && Array.isArray(productData.allowedUnits) && productData.allowedUnits.length > 0) {
      allowedUnits = _getAllowedUnitsForProduct({
        ...productData,
        allowedUnits: productData.allowedUnits
      }, productData.defaultSellingUnit || 'piece', price);
    } else {
      allowedUnits = _getAllowedUnitsForProduct({
        name: productData.name,
        cat: productData.cat,
        sub: productData.sub
      }, productData.defaultSellingUnit || 'piece', price);
    }

    const base = Schema.Product({
      id: prodId,
      name: productData.name,
      slug: slug,
      description: productData.description || '',
      brandId: brandId,
      categoryId: categoryId,
      subCategoryId: subCategoryId,
      keywords: Array.isArray(productData.keywords) ? productData.keywords : (productData.keywords ? productData.keywords.split(',').map(s => s.trim()) : []),
      barcode: productData.barcode || null,
      sellingMethod: _deriveSellingMethod(productData.defaultSellingUnit || 'piece'),
      allowedUnits: allowedUnits,
      defaultSellingUnit: productData.defaultSellingUnit || 'piece',
      variantDimensions: _buildVariantDimensions(productData.cat, productData.sub),
      isActive: productData.status !== 'inactive',
      purchasePrice: purchasePrice,
      sellingPrice: price,
      gst: parseFloat(productData.gst) || 18,
      minStock: parseInt(productData.minStock, 10) || 5,
      currentStock: parseInt(productData.currentStock, 10) || 0,
      supplier: productData.supplier || '',
      rack: productData.rack || '',
      row: productData.row !== undefined && productData.row !== '' && productData.row !== null ? parseInt(productData.row, 10) : null,
      col: productData.col || '',
      variantType: productData.variantType || '',
      brand: productData.brand || 'Generic',
      subCat: productData.sub || '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    const product = {
      ...base,
      _rawId: newId,
      _cat: productData.cat || 'Hardware',
      _subCat: productData.sub || '',
      _rack: productData.rack || '',
      _row: productData.row !== undefined && productData.row !== '' && productData.row !== null ? parseInt(productData.row, 10) : null,
      _col: productData.col || '',
      _displayName: productData.name,
      isActive: productData.status !== 'inactive',
      isDeleted: false
    };

    _productCache.set(prodId, product);
    saveProductsToDB();

    if (typeof DBAdapter !== 'undefined' && DBAdapter.isFirestoreAvailable()) {
      DBAdapter.writeToFirestore(FIRESTORE_COLLECTION, prodId, product);
    }

    if (typeof AuditService !== 'undefined') {
      var user = (typeof AuthService !== 'undefined' && AuthService.getCurrentUser()) || null;
      AuditService.log(
        Schema.AUDIT_ACTIONS.PRODUCT_CREATED,
        'product',
        prodId,
        null,
        { name: product.name, category: product._cat, sellingPrice: product.sellingPrice },
        { productName: product.name, category: product._cat },
        user ? user.uid : null
      );
    }

    return product;
  }

  function updateProduct(productId, productData) {
    _ensureCache();
    const canonicalId = _resolveProductId(productId);
    const product = canonicalId ? _productCache.get(canonicalId) : null;
    if (!product) return null;

    if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      ErrorLogger.warn('Unauthorized product update attempt', { module: 'ProductService', fn: 'updateProduct', productId: productId });
      return null;
    }

    // ── Snapshot before (for audit) ──
    var beforeSnapshot = {
      name: product.name,
      category: product._cat,
      sellingPrice: product.sellingPrice,
      purchasePrice: product.purchasePrice,
      rack: product.rack,
      row: product.row,
      col: product.col,
      isActive: product.isActive
    };

    if (typeof SanitizationService !== 'undefined') {
      productData = Object.assign({}, productData);
      if (productData.name) productData.name = SanitizationService.sanitizeProductName(productData.name);
      if (productData.brand) productData.brand = SanitizationService.sanitizePersonName(productData.brand);
      if (productData.cat) productData.cat = SanitizationService.sanitizeCategory(productData.cat);
      if (productData.sub) productData.sub = SanitizationService.sanitizeCategory(productData.sub);
      if (productData.rack) productData.rack = SanitizationService.sanitizeRack(productData.rack);
      if (productData.description) productData.description = SanitizationService.sanitizeDescription(productData.description);
      if (productData.supplier) productData.supplier = SanitizationService.sanitizePersonName(productData.supplier);
      if (productData.barcode) productData.barcode = SanitizationService.sanitizeId(productData.barcode);
    }

    // ── Validation (merge incoming data with existing for full check) ──
    if (typeof ValidationService !== 'undefined') {
      var mergedForValidation = Object.assign({}, product, productData);
      var validation = ValidationService.validateProduct(mergedForValidation);
      if (!validation.valid) {
        ErrorLogger.warn('Product validation failed on update', { module: 'ProductService', fn: 'updateProduct', productId: productId, errors: validation.errors });
        return null;
      }
    }

    const numId = _legacyNumericId(product);

    const slug = _slugify(productData.name !== undefined ? productData.name : product.name) + '_' + numId;
    const categoryId = _slugify(productData.cat || product._cat || 'Hardware');
    const brandId = _slugify(productData.brand || product.brand || 'Generic');
    const subCategoryId = productData.sub !== undefined ? (productData.sub ? _slugify(productData.sub) : null) : product.subCategoryId;

    const price = productData.sellingPrice !== undefined ? parseFloat(productData.sellingPrice) : product.sellingPrice;
    const purchasePrice = productData.purchasePrice !== undefined ? parseFloat(productData.purchasePrice) : product.purchasePrice;

    let allowedUnits = product.allowedUnits;
    if (productData.allowedUnits && Array.isArray(productData.allowedUnits)) {
      allowedUnits = _getAllowedUnitsForProduct({
        ...productData,
        allowedUnits: productData.allowedUnits
      }, productData.defaultSellingUnit || product.defaultSellingUnit || 'piece', price);
    }

    const updated = {
      ...product,
      name: productData.name !== undefined ? productData.name : product.name,
      slug: slug,
      description: productData.description !== undefined ? productData.description : product.description,
      brandId: brandId,
      categoryId: categoryId,
      subCategoryId: subCategoryId,
      keywords: productData.keywords !== undefined ? (Array.isArray(productData.keywords) ? productData.keywords : productData.keywords.split(',').map(s => s.trim())) : product.keywords,
      barcode: productData.barcode !== undefined ? productData.barcode : product.barcode,
      allowedUnits: allowedUnits,
      defaultSellingUnit: productData.defaultSellingUnit !== undefined ? productData.defaultSellingUnit : product.defaultSellingUnit,
      isActive: productData.status !== undefined ? (productData.status !== 'inactive') : product.isActive,
      purchasePrice: purchasePrice,
      sellingPrice: price,
      gst: productData.gst !== undefined ? parseFloat(productData.gst) : product.gst,
      minStock: productData.minStock !== undefined ? parseInt(productData.minStock, 10) : product.minStock,
      currentStock: productData.currentStock !== undefined ? parseInt(productData.currentStock, 10) : product.currentStock,
      supplier: productData.supplier !== undefined ? productData.supplier : product.supplier,
      rack: productData.rack !== undefined ? productData.rack : product.rack,
      row: productData.row !== undefined ? (productData.row !== null && productData.row !== '' ? parseInt(productData.row, 10) : null) : product.row,
      col: productData.col !== undefined ? productData.col : product.col,
      variantType: productData.variantType !== undefined ? productData.variantType : product.variantType,
      brand: productData.brand !== undefined ? productData.brand : product.brand,
      subCat: productData.sub !== undefined ? productData.sub : product.subCat,
      notes: productData.notes !== undefined ? productData.notes : product.notes,
      
      _cat: productData.cat !== undefined ? productData.cat : product._cat,
      _subCat: productData.sub !== undefined ? productData.sub : product._subCat,
      _rack: productData.rack !== undefined ? productData.rack : product._rack,
      _row: productData.row !== undefined ? (productData.row !== null && productData.row !== '' ? parseInt(productData.row, 10) : null) : product._row,
      _col: productData.col !== undefined ? productData.col : product._col,
      _displayName: productData.name !== undefined ? productData.name : product._displayName,
      isActive: productData.status !== undefined ? (productData.status !== 'inactive') : product.isActive,
      updatedAt: new Date().toISOString()
    };

    _productCache.set(canonicalId, updated);
    saveProductsToDB();

    if (typeof DBAdapter !== 'undefined' && DBAdapter.isFirestoreAvailable()) {
      DBAdapter.writeToFirestore(FIRESTORE_COLLECTION, canonicalId, updated);
    }

    if (typeof AuditService !== 'undefined') {
      var afterSnapshot = {
        name: updated.name,
        category: updated._cat,
        sellingPrice: updated.sellingPrice,
        purchasePrice: updated.purchasePrice,
        rack: updated.rack,
        row: updated.row,
        col: updated.col,
        isActive: updated.isActive
      };
      var user = (typeof AuthService !== 'undefined' && AuthService.getCurrentUser()) || null;
      AuditService.log(
        Schema.AUDIT_ACTIONS.PRODUCT_UPDATED,
        'product',
        canonicalId,
        beforeSnapshot,
        afterSnapshot,
        { productName: updated.name },
        user ? user.uid : null
      );
    }

    return updated;
  }

  /**
   * Apply a signed stock delta to a product and persist it through the same
   * path as updateProduct (local DB + Firestore). Used by Sales completion
   * (strict stock control) so the Inventory dashboard and reload stay
   * consistent. Gated by canWrite (order completion) rather than
   * products:manage, because stock movement is a sales operation.
   *
   * @param {string|number} productId Canonical or legacy numeric id
   * @param {number} delta Signed quantity change (negative = deduct)
   * @returns {Object|null} The updated product, or null when the product is
   *   missing, the caller cannot write, the delta is invalid, or the change
   *   would drive currentStock below zero.
   */
  function adjustCurrentStock(productId, delta) {
    _ensureCache();
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;

    const canonicalId = _resolveProductId(productId);
    const product = canonicalId ? _productCache.get(canonicalId) : null;
    if (!product) return null;

    const change = Number(delta);
    if (!Number.isFinite(change) || change === 0) return null;

    const current = Number(product.currentStock);
    const base = Number.isFinite(current) ? current : 0;
    const next = base + change;
    if (next < 0) return null;

    product.currentStock = next;
    product.updatedAt = new Date().toISOString();
    _productCache.set(canonicalId, product);
    saveProductsToDB();

    if (typeof DBAdapter !== 'undefined' && DBAdapter.isFirestoreAvailable()) {
      DBAdapter.writeToFirestore(FIRESTORE_COLLECTION, canonicalId, product);
    }

    return product;
  }

  function deleteProduct(productId) {
    _ensureCache();
    const canonicalId = _resolveProductId(productId);
    const product = canonicalId ? _productCache.get(canonicalId) : null;
    if (!product) return false;

    if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      ErrorLogger.warn('Unauthorized product delete attempt', { module: 'ProductService', fn: 'deleteProduct', productId: productId });
      return false;
    }

    // ── Always soft-delete (preserve historical order references) ──
    product.isDeleted = true;
    product.isActive = false;
    product.updatedAt = new Date().toISOString();
    saveProductsToDB();

    if (typeof DBAdapter !== 'undefined' && DBAdapter.isFirestoreAvailable()) {
      DBAdapter.writeToFirestore(FIRESTORE_COLLECTION, canonicalId, product);
    }

    if (typeof AuditService !== 'undefined') {
      var user = (typeof AuthService !== 'undefined' && AuthService.getCurrentUser()) || null;
      AuditService.log(
        Schema.AUDIT_ACTIONS.PRODUCT_DELETED,
        'product',
        canonicalId,
        { name: product.name, category: product._cat, sellingPrice: product.sellingPrice },
        null,
        { productName: product.name, referencedInOrders: _isProductReferencedInCompletedOrders(canonicalId) },
        user ? user.uid : null
      );
    }

    return true;
  }

  function restoreProduct(productId) {
    _ensureCache();
    const canonicalId = _resolveProductId(productId);
    const product = canonicalId ? _productCache.get(canonicalId) : null;
    if (!product || !product.isDeleted) return null;

    if (typeof AuthService !== 'undefined' && !AuthService.canManageProducts()) {
      ErrorLogger.warn('Unauthorized product restore attempt', { module: 'ProductService', fn: 'restoreProduct', productId: productId });
      return null;
    }

    product.isDeleted = false;
    product.isActive = true;
    product.updatedAt = new Date().toISOString();
    saveProductsToDB();

    if (typeof DBAdapter !== 'undefined' && DBAdapter.isFirestoreAvailable()) {
      DBAdapter.writeToFirestore(FIRESTORE_COLLECTION, canonicalId, product);
    }

    if (typeof AuditService !== 'undefined') {
      var user = (typeof AuthService !== 'undefined' && AuthService.getCurrentUser()) || null;
      AuditService.log(
        Schema.AUDIT_ACTIONS.PRODUCT_RESTORED,
        'product',
        canonicalId,
        { isDeleted: true, isActive: false },
        { name: product.name, category: product._cat, sellingPrice: product.sellingPrice },
        { productName: product.name },
        user ? user.uid : null
      );
    }

    return product;
  }

  function _isProductReferencedInCompletedOrders(productId) {
    if (typeof OrderManager === 'undefined') return false;
    const completed = OrderManager.getCompletedOrders() || [];
    for (const order of completed) {
      if (order.items && order.items.some(item => {
        // Item ids may be legacy numeric or canonical prod_*; resolve both sides
        // through the compatibility layer before comparing.
        const resolvedItemId = _resolveProductId(item.productId);
        return resolvedItemId !== null && resolvedItemId === productId;
      })) {
        return true;
      }
    }
    return false;
  }

  // ── BACKWARD COMPATIBILITY ────────────────────────────────

  function toLegacyProduct(schemaProduct) {
    if (!schemaProduct) return null;
    return {
      id: Number.isInteger(schemaProduct._rawId) ? schemaProduct._rawId : schemaProduct.id,
      name: schemaProduct._displayName,
      cat: schemaProduct._cat,
      rack: schemaProduct._rack,
      row: schemaProduct._row,
      col: schemaProduct._col,
      kw: schemaProduct.keywords || [],
      brand: schemaProduct.brandName || schemaProduct.brand || null,
      subCat: schemaProduct._subCat || null,
      variantType: schemaProduct.variantType || null,
      variantDimensions: schemaProduct.variantDimensions || [],
      currentVariant: schemaProduct.currentVariant || null,
      size: null,
      thicknessGrade: schemaProduct.thicknessGrade || null,
      unitType: schemaProduct.unitType || null,
      sellingUnit: schemaProduct.sellingUnit || null,
      notes: schemaProduct.notes || null,
      gst: schemaProduct.gst || null,
      
      // Multi-unit pricing fields
      allowedUnits: schemaProduct.allowedUnits || [],
      sellingMethod: schemaProduct.sellingMethod || 'piece',
      purchasePrice: schemaProduct.purchasePrice || null,
      sellingPrice: schemaProduct.sellingPrice || null,
      currentStock: schemaProduct.currentStock || null,
      minStock: schemaProduct.minStock || null,
      supplier: schemaProduct.supplier || null
    };
  }

  function toLegacyProducts(schemaProducts) {
    return schemaProducts.map(toLegacyProduct).filter(Boolean);
  }

  return {
    // Products
    getProduct,
    createProduct,
    updateProduct,
    adjustCurrentStock,
    deleteProduct,
    restoreProduct,
    saveProductsToDB,
    getAllProducts,
    searchProducts,
    getProductWithUnits,
    getUnitsForProduct,
    getAllUnits,
    calculateLineItem,
    updateUnitPrice,
    getUnitPrice,
    formatPriceDisplay,
    migrateLegacyProducts,
    loadProductsFromFirestore,

    // Categories
    getCategories,
    getCategoryNames,
    getCategoryById,

    // Brands
    getBrands,
    getBrandById,

    // Variants
    getVariantSchema,
    getVariantDimensions,
    setProductVariant,
    getVariantLabel,
    getProductVariants,

    // Selling Units
    getSellingUnits,

    // Locations
    getLocation,
    getAllLocations,
    getProductLocations,
    getPrimaryLocation,
    formatLocationShort,
    formatLocationFull,

    // Backward compatibility
    toLegacyProduct,
    toLegacyProducts
  };
})();
