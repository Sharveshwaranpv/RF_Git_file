// ============================================================
//  PRODUCTSERVICE.JS  —  Product Domain Service (Phase 1)
//  Handles products, brands, categories, variants, selling units.
//  All product data currently reads from database.js (temporary).
//  Future: swap to DBAdapter + Firebase without changing consumers.
// ============================================================

const ProductService = (function () {
  // ── STATE ─────────────────────────────────────────────────
  let _productCache = null;
  let _categoryCache = null;
  let _brandCache = null;
  let _locationCache = null;

  // ── NORMALIZATION ─────────────────────────────────────────
  // Converts flat database.js records into schema-compliant shapes.
  // This is a bridge — when we migrate to Firebase, this goes away.

  function _normalizeProduct(raw) {
    // Brand: use explicit brand field if present, else heuristic fallback
    const brandName = (raw.brand && raw.brand !== 'Various' && raw.brand !== 'Generic')
      ? raw.brand
      : _extractBrand(raw.name);
    const brandId = brandName ? _slugify(brandName) : null;

    // Category comes from cat; subCategory from subCat
    const variantSchema = _buildVariantSchema(raw.cat, raw.subCat);

    // Build display name: show brand and size if present and not already in name
    const displayName = raw.name;

    return {
      // Schema.Product fields
      id: 'prod_' + raw.id,
      name: raw.name,
      slug: _slugify(raw.name + '_' + raw.id),
      description: raw.notes || '',
      brandId: brandId,
      brandName: brandName || null,
      categoryId: _slugify(raw.cat),
      subCategoryId: raw.subCat ? _slugify(raw.subCat) : null,
      keywords: raw.kw || [],
      barcode: null,
      defaultSellingUnit: raw.sellingUnit || _guessDefaultUnit(raw.cat),
      purchaseUnit: raw.purchaseUnit || null,
      variantSchema: variantSchema,
      isActive: raw.status !== 'inactive',

      // New explicit fields from the new schema
      variantType: raw.variantType || null,
      size: null, // Removed separate size field
      thicknessGrade: raw.thicknessGrade || null,
      unitType: raw.unitType || null,
      sellingUnit: raw.sellingUnit || null,
      purchasePrice: raw.purchasePrice || null,
      sellingPrice: raw.sellingPrice || null,
      gst: raw.gst || null,
      minStock: raw.minStock || null,
      currentStock: raw.currentStock || null,
      supplier: raw.supplier || null,
      notes: raw.notes || null,

      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),

      // Backward-compatibility fields — keep for UI and OrderManager
      _rawId: raw.id,
      _cat: raw.cat,
      _subCat: raw.subCat || null,
      _rack: raw.rack || _getTempRack(raw.id),
      _row: raw.row || _getTempRow(raw.id),
      _col: raw.col || _getTempCol(raw.id),
      _displayName: displayName,
      _variantAttributes: _extractAttributes(raw),
    };
  }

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

  // ── TEMPORARY RACK LOCATIONS (development only) ────────────
  // Generates deterministic, realistic rack locations for products
  // that don't have real locations assigned yet.
  // TODO: Remove or disable when real rack data is available.

  const TEMP_RACKS = ['A', 'B', 'C', 'D', 'E', 'F'];
  const TEMP_ROWS  = [1, 2, 3, 4, 5];
  const TEMP_COLS  = ['A', 'B', 'C', 'D', 'E', 'F'];

  function _getTempRack(productId) {
    const idx = (productId * 7 + 3) % TEMP_RACKS.length;
    return 'Rack ' + TEMP_RACKS[idx];
  }

  function _getTempRow(productId) {
    const idx = (productId * 13 + 5) % TEMP_ROWS.length;
    return TEMP_ROWS[idx];
  }

  function _getTempCol(productId) {
    const idx = (productId * 11 + 2) % TEMP_COLS.length;
    return TEMP_COLS[idx];
  }

  // ── HEURISTIC HELPERS (temporary, for database.js bridge) ──

  function _extractBrand(name) {
    const knownBrands = [
      'Asian Paints', 'Birla Opus', 'Nerolac', 'Dr. Fixit',
      'Anchor', 'GM', 'Havells', 'Finolex', 'Polycab',
      'Philips', 'Pidilite', 'Sheenlac', 'Huntsman',
      'Asian', 'Birla', 'Opus', 'Prince', 'Vavin', 'Watertec'
    ];
    for (const brand of knownBrands) {
      if (name.includes(brand)) return brand;
    }
    return null;
  }

  // New: extract attributes from raw record (explicit fields take priority)
  function _extractAttributes(raw) {
    const attrs = {};
    if (raw.variantType) attrs.variantType = raw.variantType;
    if (raw.size) attrs.size = raw.size;
    if (raw.thicknessGrade) attrs.grade = raw.thicknessGrade;
    if (raw.brand && raw.brand !== 'Various') attrs.brand = raw.brand;
    return attrs;
  }

  function _buildVariantSchema(category, subCategory) {
    const schemas = {
      'Hardware': [
        { key: 'variantType', label: 'Type', type: 'select', options: ['Mild Steel', 'Cut-Off Wheel', 'Abrasive', 'Sand Paper'] },
        { key: 'size', label: 'Size / Weight', type: 'text', options: [] }
      ],
      'Paint': [
        { key: 'variantType', label: 'Type', type: 'select', options: ['Interior Paint', 'Exterior Paint', 'Wood Primer', 'Anti Rust', 'Wood Stain', 'Paint Thinner'] },
        { key: 'size', label: 'Pack Size', type: 'select', options: ['250ml', '500ml', '1L', '4L', '10L', '20L'] }
      ],
      'Plumbing': [
        { key: 'variantType', label: 'Type', type: 'select', options: ['PVC', 'CPVC', 'UPVC', 'GI', 'Light', 'Heavy', 'Bib', 'Pillar', 'Angle'] },
        { key: 'size', label: 'Size', type: 'text', options: [] }
      ],
      'Electrical': [
        { key: 'variantType', label: 'Type', type: 'select', options: ['Modular', 'LED', 'PVC', 'Nylon', 'Copper Wire'] },
        { key: 'size', label: 'Rating / Size', type: 'text', options: [] }
      ],
      'Fasteners': [
        { key: 'variantType', label: 'Type', type: 'select', options: ['Nails', 'Hex', 'Coach', 'Expansion', 'Pop Rivet', 'Pan Head', 'HSS'] },
        { key: 'size', label: 'Size', type: 'text', options: [] }
      ],
      'Tools': [
        { key: 'variantType', label: 'Type', type: 'select', options: ['Hand Tool', 'Power Tool', 'Spirit Level', 'Manual'] },
        { key: 'size', label: 'Size', type: 'text', options: [] }
      ],
      'Chemicals': [
        { key: 'variantType', label: 'Type', type: 'select', options: ['Waterproofing', 'Bonding Agent', 'Adhesive', 'Lubricant', 'Sealant'] },
        { key: 'size', label: 'Size / Weight', type: 'text', options: [] }
      ],
      'Materials': [
        { key: 'variantType', label: 'Type', type: 'select', options: ['Plaster of Paris', 'Wall Paint', 'Powder'] },
        { key: 'size', label: 'Weight / Size', type: 'text', options: [] }
      ],
      'Accessories': [
        { key: 'variantType', label: 'Type', type: 'select', options: ['Paint Brush', 'Cotton', 'Sponge', 'Foam'] },
        { key: 'size', label: 'Size', type: 'text', options: [] }
      ]
    };
    return schemas[category] || [
      { key: 'size', label: 'Size', type: 'text', options: [] }
    ];
  }

  function _guessDefaultUnit(category) {
    const unitMap = {
      'Plumbing': 'piece',
      'Paint': 'can',
      'Electrical': 'piece',
      'Hardware': 'piece',
      'Fasteners': 'piece',
      'Tools': 'piece',
      'Chemicals': 'pack',
      'Materials': 'bag',
      'Accessories': 'piece'
    };
    return unitMap[category] || 'piece';
  }

  function _slugify(str) {
    return str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  function migrateLegacyProducts(rawDb) {
    if (!rawDb || !Array.isArray(rawDb)) return [];
    
    const groups = new Map();
    for (const raw of rawDb) {
      const key = `${raw.name.trim()}||${raw.brand || 'Generic'}||${raw.type || ''}`;
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key).push(raw);
    }
    
    const mergedList = [];
    for (const [key, items] of groups.entries()) {
      const primary = items[0];
      const allowedUnits = [];
      
      for (const item of items) {
        let uStr = (item.unit || 'Piece').trim().toLowerCase();
        let unitId = 'piece';
        if (uStr === 'piece' || uStr === 'pc') unitId = 'piece';
        else if (uStr === 'gram' || uStr === 'gm' || uStr === 'g') unitId = 'gram';
        else if (uStr === 'kilogram' || uStr === 'kg') unitId = 'kilogram';
        else if (uStr === 'meter' || uStr === 'm') unitId = 'meter';
        else if (uStr === 'foot' || uStr === 'ft') unitId = 'foot';
        else if (uStr === 'coil') unitId = 'coil';
        else if (uStr === 'ml' || uStr === 'millilitre') unitId = 'ml';
        else if (uStr === 'liter' || uStr === 'litre' || uStr === 'l') unitId = 'liter';
        else if (uStr === 'can') unitId = 'can';
        else if (uStr === 'bottle' || uStr === 'bot') unitId = 'bottle';
        else if (uStr === 'roll') unitId = 'roll';
        else if (uStr === 'sheet') unitId = 'sheet';
        else if (uStr === 'pack') unitId = 'pack';
        else if (uStr === 'box') unitId = 'box';
        else if (uStr === 'tube') unitId = 'tube';
        else if (uStr === 'set') unitId = 'set';
        else if (uStr === 'pair') unitId = 'pair';
        else if (uStr === 'bundle') unitId = 'bundle';
        else unitId = uStr; // fallback
        
        // Skip duplicate unitId definitions for the same product group
        if (allowedUnits.some(au => au.unitId === unitId)) continue;
        
        const priceVal = parseFloat(item.sellingPrice) || 0;
        
        const uConf = {
          unitId: unitId,
          label: item.unit || 'Piece',
          baseUnit: unitId,
          baseFactor: 1,
          price: priceVal,
          step: 1,
          minQty: 1,
          maxQty: null,
          isDefault: false
        };
        
        // Heuristic refinements for standard units
        if (unitId === 'piece') {
          uConf.baseUnit = 'piece';
          uConf.baseFactor = 1;
          uConf.step = 1;
          uConf.minQty = 1;
        } else if (unitId === 'gram') {
          uConf.baseUnit = 'gram';
          uConf.baseFactor = 1;
          uConf.step = 50;
          uConf.minQty = 50;
          uConf.price = priceVal / 50; // Price per gram
        } else if (unitId === 'kilogram') {
          uConf.baseUnit = 'gram';
          uConf.baseFactor = 1000;
          uConf.step = 1;
          uConf.minQty = 1;
          uConf.price = priceVal / 1000; // Price per gram
        } else if (unitId === 'meter') {
          uConf.baseUnit = 'meter';
          uConf.baseFactor = 1;
          uConf.step = 1;
          uConf.minQty = 1;
        } else if (unitId === 'foot') {
          uConf.baseUnit = 'meter';
          uConf.baseFactor = 0.3048;
          uConf.step = 1;
          uConf.minQty = 1;
          uConf.price = priceVal / 0.3048; // Price per meter
        } else if (unitId === 'ml') {
          uConf.baseUnit = 'ml';
          uConf.baseFactor = 1;
          uConf.step = 50;
          uConf.minQty = 50;
          uConf.price = priceVal / 100;
        } else if (unitId === 'liter') {
          uConf.baseUnit = 'ml';
          uConf.baseFactor = 1000;
          uConf.step = 1;
          uConf.minQty = 1;
          uConf.price = priceVal / 1000;
        }
        
        allowedUnits.push(uConf);
      }
      
      const cat = primary.cat;
      const sub = primary.sub || primary.subCat || '';
      
      const isWeightItem = (cat === 'Fasteners') || 
                           primary.name.toLowerCase().includes('nail') || 
                           primary.name.toLowerCase().includes('washer') || 
                           primary.name.toLowerCase().includes('bolt') || 
                           primary.name.toLowerCase().includes('nut') ||
                           primary.name.toLowerCase().includes('screw') ||
                           primary.name.toLowerCase().includes('rivet') ||
                           primary.name.toLowerCase().includes('wasser') ||
                           primary.name.toLowerCase().includes('brush') ||
                           primary.name.toLowerCase().includes('roller') ||
                           primary.name.toLowerCase().includes('welding rod');

      const isLengthItem = (cat === 'Plumbing' && sub.toLowerCase().includes('pipe')) || 
                           (cat === 'Electrical' && sub.toLowerCase().includes('conduit')) ||
                           primary.name.toLowerCase().includes('pipe') ||
                           primary.name.toLowerCase().includes('wire') ||
                           primary.name.toLowerCase().includes('cable') ||
                           primary.name.toLowerCase().includes('conduit') ||
                           primary.name.toLowerCase().includes('hose');

      if (isWeightItem) {
        const existingPiece = allowedUnits.find(u => u.unitId === 'piece');
        const existingKg = allowedUnits.find(u => u.unitId === 'kilogram');
        const existingGram = allowedUnits.find(u => u.unitId === 'gram');
        
        let piecePrice = existingPiece ? existingPiece.price : (parseFloat(primary.sellingPrice) || 5);
        let kgPriceVal = existingKg ? (existingKg.price * 1000) : (parseFloat(primary.sellingPrice) || 280);
        if (kgPriceVal < 20) kgPriceVal = 280; 
        
        const newUnits = [];
        newUnits.push({
          unitId: 'piece',
          label: 'Piece',
          baseUnit: 'piece',
          baseFactor: 1,
          price: piecePrice,
          step: 1,
          minQty: 1,
          maxQty: null,
          isDefault: !existingKg
        });
        newUnits.push({
          unitId: 'gram',
          label: 'Gram',
          baseUnit: 'gram',
          baseFactor: 1,
          price: kgPriceVal / 1000,
          step: 50,
          minQty: 50,
          maxQty: null,
          isDefault: false
        });
        newUnits.push({
          unitId: 'kilogram',
          label: 'Kilogram',
          baseUnit: 'gram',
          baseFactor: 1000,
          price: kgPriceVal / 1000,
          step: 1,
          minQty: 1,
          maxQty: null,
          isDefault: !!existingKg
        });
        
        allowedUnits.length = 0;
        allowedUnits.push(...newUnits);
      } else if (isLengthItem) {
        const existingPiece = allowedUnits.find(u => u.unitId === 'piece');
        const existingMeter = allowedUnits.find(u => u.unitId === 'meter');
        const existingFoot = allowedUnits.find(u => u.unitId === 'foot');
        
        let piecePrice = existingPiece ? existingPiece.price : (parseFloat(primary.sellingPrice) || 30);
        let meterPriceVal = existingMeter ? existingMeter.price : (parseFloat(primary.sellingPrice) || 30);
        if (meterPriceVal < 2) meterPriceVal = 30; 
        
        const newUnits = [];
        newUnits.push({
          unitId: 'piece',
          label: 'Piece',
          baseUnit: 'piece',
          baseFactor: 1,
          price: piecePrice,
          step: 1,
          minQty: 1,
          maxQty: null,
          isDefault: !existingMeter && !existingFoot
        });
        newUnits.push({
          unitId: 'meter',
          label: 'Meter',
          baseUnit: 'meter',
          baseFactor: 1,
          price: meterPriceVal,
          step: 1,
          minQty: 1,
          maxQty: null,
          isDefault: !!existingMeter || (!existingPiece && !existingFoot)
        });
        newUnits.push({
          unitId: 'foot',
          label: 'Foot',
          baseUnit: 'meter',
          baseFactor: 0.3048,
          price: meterPriceVal,
          step: 1,
          minQty: 1,
          maxQty: null,
          isDefault: !!existingFoot
        });
        
        allowedUnits.length = 0;
        allowedUnits.push(...newUnits);
      }
      
      if (allowedUnits.length > 0 && !allowedUnits.some(u => u.isDefault)) {
        allowedUnits[0].isDefault = true;
      }
      
      // Determine sellingMethod
      let sellingMethod = 'piece';
      if (cat === 'Paint' || cat === 'Primer' || cat === 'Chemicals') {
        sellingMethod = 'volume';
      } else if (isLengthItem) {
        sellingMethod = 'length';
      } else if (isWeightItem) {
        sellingMethod = 'weight';
      } else {
        if (allowedUnits.some(au => au.unitId === 'gram' || au.unitId === 'kilogram')) {
          sellingMethod = 'weight';
        } else if (allowedUnits.some(au => au.unitId === 'meter' || au.unitId === 'foot')) {
          sellingMethod = 'length';
        } else if (allowedUnits.some(au => au.unitId === 'ml' || au.unitId === 'liter')) {
          sellingMethod = 'volume';
        }
      }
      
      // Preserve other raw properties
      const extra = {
        purchasePrice: parseFloat(primary.purchasePrice) || null,
        sellingPrice: parseFloat(primary.sellingPrice) || null,
        gst: parseFloat(primary.gst) || null,
        minStock: parseInt(primary.minStock, 10) || null,
        currentStock: parseInt(primary.currentStock, 10) || null,
        supplier: primary.supplier || null,
        rack: primary.rack || null,
        row: primary.row || null,
        col: primary.col || null,
        variantType: primary.type || null,
        brand: primary.brand || null,
        subCat: primary.sub || null,
        _rawId: primary.id,
        _cat: primary.cat,
        _subCat: primary.sub || null,
        _rack: primary.rack || null,
        _row: primary.row || null,
        _col: primary.col || null,
        _displayName: primary.name,
        _variantAttributes: primary.kw || []
      };
      
      const schemaProd = Schema.Product({
        id: 'prod_' + primary.id,
        name: primary.name,
        slug: primary.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        brandId: primary.brand ? primary.brand.toLowerCase().replace(/[^a-z0-9]+/g, '_') : null,
        categoryId: primary.cat ? primary.cat.toLowerCase().replace(/[^a-z0-9]+/g, '_') : null,
        keywords: primary.kw || [],
        allowedUnits: allowedUnits,
        sellingMethod: sellingMethod,
        variantSchema: [],
        isActive: true,
        ...extra
      });
      
      mergedList.push(schemaProd);
    }
    
    return mergedList;
  }

  // ── CACHE BUILDERS ────────────────────────────────────────

  function _ensureCache() {
    if (_productCache) return;

    _productCache = new Map();
    _categoryCache = new Map();
    _brandCache = new Map();
    _locationCache = new Map();

    if (typeof PRODUCT_DATABASE !== 'undefined' && Array.isArray(PRODUCT_DATABASE)) {
      const migrated = migrateLegacyProducts(PRODUCT_DATABASE);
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

  // ── PUBLIC API: Products ──────────────────────────────────

  function getProduct(id) {
    _ensureCache();
    const lookupId = String(id).startsWith('prod_') ? id : 'prod_' + id;
    return _productCache.get(lookupId) || null;
  }

  function getAllProducts() {
    _ensureCache();
    return Array.from(_productCache.values());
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

        // 1. Exact match on name or variantType
        if (nameLower === q || displayNameLower === q || variantLower === q) {
          score = 100;
        } 
        // 2. Starts-with match on name
        else if (nameLower.startsWith(q) || displayNameLower.startsWith(q)) {
          score = 80;
        } 
        // 3. Starts-with match on variantType
        else if (variantLower.startsWith(q)) {
          score = 70;
        }
        else {
          // 4. Word-level starts-with match
          const words = nameLower.split(/[\s\-()]+/);
          const displayWords = displayNameLower.split(/[\s\-()]+/);
          const variantWords = variantLower.split(/[\s\-()]+/);
          if (words.some(w => w.startsWith(q)) || displayWords.some(w => w.startsWith(q)) || variantWords.some(w => w.startsWith(q))) {
            score = 60;
          } 
          // 5. Substring match on name or variantType
          else if (nameLower.includes(q) || displayNameLower.includes(q) || variantLower.includes(q)) {
            score = 40;
          }
        }

        // If no score yet, check keywords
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

        // If no score yet, check brand / categories
        if (score === 0) {
          const brand = (p.brandName || '').toLowerCase();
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

  // ── PUBLIC API: Categories ────────────────────────────────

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

  // ── PUBLIC API: Brands ────────────────────────────────────

  function getBrands() {
    _ensureCache();
    return Array.from(_brandCache.values());
  }

  function getBrandById(id) {
    _ensureCache();
    return _brandCache.get(id) || null;
  }

  // ── PUBLIC API: Variants ──────────────────────────────────

  function getVariantSchema(productId) {
    const product = getProduct(productId);
    return product ? product.variantSchema : [];
  }

  function getProductVariants(productId) {
    const product = getProduct(productId);
    if (!product) return [];
    return [Schema.ProductVariant({
      id: product.id + '_default',
      productId: product.id,
      attributes: product._variantAttributes,
      sku: null,
      barcode: product.barcode,
      sellingPrice: null,
      costPrice: null,
      isActive: true
    })];
  }

  // ── PUBLIC API: Selling Units ─────────────────────────────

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

  // ── PUBLIC API: Locations ─────────────────────────────────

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
    const colStr = (p.col || '').toLowerCase();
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
    const colStr = (p.col || '').toLowerCase();
    return { rack: 'Rack — ' + rackLetter, detail: 'Row ' + p.row + ', Column ' + colStr };
  }

  // ── NEW PRICING & UNITS API ───────────────────────────────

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
    const finalUnitPrice = unitConf.price * (unitConf.baseFactor || 1);
    const totalPrice = actualQty * finalUnitPrice;
    
    const registryUnit = Schema.UNITS[unitConf.unitId] || { symbol: unitConf.unitId };
    const sym = registryUnit.symbol;
    
    let displayText = `${actualQty} ${sym} × ₹${finalUnitPrice.toFixed(2)}/${sym} = ₹${totalPrice.toFixed(2)}`;
    if (unitConf.unitId === 'piece') {
      displayText = `${actualQty} ${sym} × ₹${finalUnitPrice.toFixed(2)} = ₹${totalPrice.toFixed(2)}`;
    }
    
    return {
      productId: product.id,
      name: product.name,
      qty: actualQty,
      unitId: unitConf.unitId,
      unitLabel: unitConf.label,
      unitPrice: finalUnitPrice,
      totalPrice: totalPrice,
      displayText: displayText
    };
  }

  function formatPriceDisplay(qty, unitId, unitPrice) {
    const registryUnit = Schema.UNITS[unitId] || { symbol: unitId };
    const sym = registryUnit.symbol;
    if (unitId === 'piece') {
      return `${qty} ${sym} × ₹${unitPrice.toFixed(2)}`;
    } else {
      return `${qty} ${sym} × ₹${unitPrice.toFixed(2)}/${sym}`;
    }
  }

  // ── BACKWARD COMPATIBILITY ────────────────────────────────

  function toLegacyProduct(schemaProduct) {
    if (!schemaProduct) return null;
    return {
      id: schemaProduct._rawId,
      name: schemaProduct._displayName,
      cat: schemaProduct._cat,
      rack: schemaProduct._rack,
      row: schemaProduct._row,
      col: schemaProduct._col,
      kw: schemaProduct.keywords || [],
      brand: schemaProduct.brandName || schemaProduct.brand || null,
      subCat: schemaProduct._subCat || null,
      variantType: schemaProduct.variantType || null,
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

  // ── PUBLIC API ────────────────────────────────────────────
  return {
    // Products
    getProduct,
    getAllProducts,
    searchProducts,
    getProductWithUnits,
    getUnitsForProduct,
    getAllUnits,
    calculateLineItem,
    formatPriceDisplay,
    migrateLegacyProducts,

    // Categories
    getCategories,
    getCategoryNames,
    getCategoryById,

    // Brands
    getBrands,
    getBrandById,

    // Variants
    getVariantSchema,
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
