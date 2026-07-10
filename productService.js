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
    const brandGuess = _extractBrand(raw.name);
    const brandId = brandGuess ? _slugify(brandGuess) : null;
    const attributes = _extractAttributes(raw.name, raw.cat);
    const variantSchema = _buildVariantSchema(raw.cat);

    return {
      // Schema.Product fields
      id: 'prod_' + raw.id,
      name: _cleanName(raw.name),
      slug: _slugify(_cleanName(raw.name)),
      description: '',
      brandId: brandId,
      categoryId: _slugify(raw.cat),
      keywords: raw.kw || [],
      barcode: null,
      defaultSellingUnit: _guessDefaultUnit(raw.cat),
      variantSchema: variantSchema,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),

      // Extended fields for current UI compatibility
      _rawId: raw.id,
      _cat: raw.cat,
      _rack: raw.rack,
      _row: raw.row,
      _col: raw.col,
      _displayName: raw.name,
      _variantAttributes: attributes,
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

  // ── HEURISTIC HELPERS (temporary, for database.js bridge) ──

  function _extractBrand(name) {
    const knownBrands = [
      'Asian Paints', 'Birla Opus', 'Nerolac',
      'Anchor', 'GM', 'Havells', 'Finolex', 'Polycab',
      'Asian', 'Birla', 'Opus'
    ];
    for (const brand of knownBrands) {
      if (name.includes(brand)) return brand;
    }
    return null;
  }

  function _cleanName(name) {
    return name
      .replace(/\s+\d+"?\s*x?\s*\d*[mM]?\s*$/, '')
      .replace(/\s+\d+\s*[mMwW]?\s*$/, '')
      .replace(/\s+\d+\.?\d*\s*[mMlLgGkK][gGlL]?\s*$/, '')
      .replace(/\s+\d+\.?\d*\s*mm\s*$/, '')
      .replace(/\s+\d+\.?\d*\s*HP\s*$/, '')
      .replace(/\s+\d+\.?\d*\s*W\s*$/, '')
      .replace(/\s+\d+[A-Za-z]\s*$/, '')
      .replace(/\s+\d+\s*A\s*$/, '')
      .replace(/\s+Size\s+\d+\s*$/, '')
      .trim();
  }

  function _extractAttributes(name, category) {
    const attrs = {};
    const sizeMatch = name.match(/(\d+\/\d+"?|\d+\.?\d*)\s*(?:mm|"|m|g|kg|l|ml|HP|W|A)?\s*$/);
    if (sizeMatch) attrs.size = sizeMatch[1];

    if (name.includes('PVC')) attrs.material = 'PVC';
    else if (name.includes('UPVC')) attrs.material = 'UPVC';
    else if (name.includes('CPVC')) attrs.material = 'CPVC';
    else if (name.includes('GI')) attrs.material = 'GI';
    else if (name.includes('SS')) attrs.material = 'Stainless Steel';

    if (category === 'Paint') {
      const packMatch = name.match(/(\d+\s*[Ll])/);
      if (packMatch) attrs.packSize = packMatch[1];
    }

    return attrs;
  }

  function _buildVariantSchema(category) {
    const schemas = {
      'Fittings': [
        { key: 'diameter', label: 'Diameter', type: 'select', options: ['1/2"', '3/4"', '1"', '1.5"', '2"', '3"', '4"', '6"'] },
        { key: 'material', label: 'Material', type: 'select', options: ['PVC', 'UPVC', 'CPVC', 'GI'] }
      ],
      'Paint': [
        { key: 'packSize', label: 'Pack Size', type: 'select', options: ['1L', '4L', '10L', '20L'] },
        { key: 'type', label: 'Type', type: 'select', options: ['Interior', 'Exterior', 'Primer', 'Thinner', 'Putty'] }
      ],
      'Electrical': [
        { key: 'rating', label: 'Rating', type: 'select', options: ['6A', '16A', '32A'] },
        { key: 'wattage', label: 'Wattage', type: 'select', options: ['7W', '12W', '20W'] }
      ],
      'Hardware': [
        { key: 'size', label: 'Size', type: 'select', options: ['1"', '2"', '3"', '4"', '5"', '6"', '8"'] }
      ],
      'Taps': [
        { key: 'size', label: 'Size', type: 'select', options: ['1/2"', '3/4"', '1"'] }
      ],
      'Welding': [
        { key: 'size', label: 'Size', type: 'select', options: ['2.5mm', '3.2mm', '4"'] }
      ]
    };
    return schemas[category] || [{ key: 'size', label: 'Size', type: 'text', options: [] }];
  }

  function _guessDefaultUnit(category) {
    const unitMap = {
      'Fittings': 'piece',
      'Paint': 'liter',
      'Electrical': 'piece',
      'Taps': 'piece',
      'Welding': 'piece',
      'Hardware': 'piece'
    };
    return unitMap[category] || 'piece';
  }

  function _slugify(str) {
    return str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  // ── CACHE BUILDERS ────────────────────────────────────────

  function _ensureCache() {
    if (_productCache) return;

    _productCache = new Map();
    _categoryCache = new Map();
    _brandCache = new Map();
    _locationCache = new Map();

    if (typeof PRODUCT_DATABASE !== 'undefined' && Array.isArray(PRODUCT_DATABASE)) {
      for (const raw of PRODUCT_DATABASE) {
        const normalized = _normalizeProduct(raw);
        _productCache.set(normalized.id, normalized);

        if (!_categoryCache.has(normalized.categoryId)) {
          _categoryCache.set(normalized.categoryId, _normalizeCategory(raw.cat));
        }

        if (normalized.brandId && !_brandCache.has(normalized.brandId)) {
          const brandName = _extractBrand(raw.name) || 'Unknown';
          _brandCache.set(normalized.brandId, _normalizeBrand(brandName));
        }

        const locId = _slugify(raw.rack);
        if (!_locationCache.has(locId)) {
          _locationCache.set(locId, _normalizeLocation(raw.rack, !!raw.row));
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

  function searchProducts(query, categoryId) {
    _ensureCache();
    const q = (query || '').trim().toLowerCase();

    let results = getAllProducts();

    if (categoryId && categoryId !== 'All') {
      results = results.filter(p => p.categoryId === _slugify(categoryId) || p._cat === categoryId);
    }

    if (q) {
      results = results.filter(p => {
        const haystack = [
          p.name,
          p._displayName,
          p._cat,
          ...(p.keywords || []),
          p.brandId || ''
        ].join(' ').toLowerCase();
        return haystack.includes(q) || p.keywords.some(k => k.includes(q));
      });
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
    return ['All', ...Array.from(_categoryCache.values()).map(c => c.name).sort()];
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
    if (!p.row) return p.rack;
    return p.rack + '[' + p.row + ',' + p.col + ']';
  }

  function formatLocationFull(productOrItem) {
    const p = productOrItem;
    if (!p.row) {
      return { rack: p.rack, detail: 'Special zone — check floor area' };
    }
    return { rack: 'Rack — ' + p.rack, detail: 'Row ' + p.row + ', Column ' + p.col };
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
      kw: schemaProduct.keywords || []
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
