// ============================================================
//  IMPORTMATCHINGSERVICE.JS  —  Header Matching Engine Service
// ============================================================

const ImportMatchingService = (function() {
  
  // Product Import Schema defining target fields
  const ProductSchema = {
    productName: {
      label: 'Product Name',
      synonyms: ['product name', 'productname', 'item', 'item name', 'itemname', 'product', 'product description', 'title', 'name']
    },
    brand: {
      label: 'Brand',
      synonyms: ['brand', 'manufacturer', 'company', 'make', 'supplier brand', 'vendor']
    },
    category: {
      label: 'Category',
      synonyms: ['category', 'cat', 'department', 'group']
    },
    subcategory: {
      label: 'Subcategory',
      synonyms: ['subcategory', 'sub category', 'subcat', 'subgroup']
    },
    rack: {
      label: 'Rack',
      synonyms: ['rack', 'shelf', 'location rack']
    },
    row: {
      label: 'Row',
      synonyms: ['row', 'aisle']
    },
    column: {
      label: 'Column',
      synonyms: ['column', 'col', 'bin']
    },
    sellingPrice: {
      label: 'Selling Price',
      synonyms: ['selling price', 'sellingprice', 'mrp', 'sale price', 'retail price', 'price', 'unit price']
    },
    purchasePrice: {
      label: 'Purchase Price',
      synonyms: ['purchase price', 'buying price', 'buy price', 'cost', 'cost price', 'purchase cost']
    },
    stock: {
      label: 'Stock',
      synonyms: ['stock', 'current stock', 'qty', 'quantity', 'current qty', 'inventory', 'on hand', 'available stock', 'stock qty']
    },
    minStock: {
      label: 'Minimum Stock',
      synonyms: ['minimum stock', 'min stock', 'min qty', 'minimum quantity', 'reorder level', 'alert stock']
    },
    status: {
      label: 'Status',
      synonyms: ['status', 'state', 'active', 'is active']
    },
    description: {
      label: 'Description',
      synonyms: ['description', 'notes', 'memo', 'details']
    }
  };

  // Pre-defined synonym match confidence scores to achieve high matching accuracy
  const SynonymConfidences = {
    'item': 92,
    'product': 92,
    'cost': 92,
    'mrp': 95,
    'qty': 95,
    'quantity': 95,
    'currentqty': 98,
    'minqty': 98,
    'costprice': 98,
    'currentstock': 98,
    'itemname': 95
  };

  // Matches a spreadsheet header text against the schema using normalizations and synonyms
  function matchHeader(headerText) {
    if (!headerText || headerText === 'Unnamed Column') {
      return { matchedField: 'Not Matched', confidence: 0, fieldKey: null };
    }

    var normInput = typeof ImportHeaderService !== 'undefined' 
      ? ImportHeaderService.normalizeHeader(headerText)
      : headerText.toLowerCase().replace(/[_-]/g, ' ').trim().replace(/\s+/g, '');

    if (!normInput) {
      return { matchedField: 'Not Matched', confidence: 0, fieldKey: null };
    }

    // 1. Exact normalized match on schema field label or key
    for (let key in ProductSchema) {
      let field = ProductSchema[key];
      let normLabel = typeof ImportHeaderService !== 'undefined' 
        ? ImportHeaderService.normalizeHeader(field.label)
        : field.label.toLowerCase().replace(/[_-]/g, ' ').trim().replace(/\s+/g, '');
      let normKey = key.toLowerCase();
      
      if (normLabel === normInput || normKey === normInput) {
        return { matchedField: field.label, confidence: 100, fieldKey: key };
      }
    }

    // 2. Synonym lookup matching
    let bestMatch = null;
    for (let key in ProductSchema) {
      let field = ProductSchema[key];
      for (let syn of field.synonyms) {
        let normSyn = typeof ImportHeaderService !== 'undefined' 
          ? ImportHeaderService.normalizeHeader(syn)
          : syn.toLowerCase().replace(/[_-]/g, ' ').trim().replace(/\s+/g, '');

        if (normSyn === normInput) {
          let conf = SynonymConfidences[normInput] || 90;
          if (!bestMatch || conf > bestMatch.confidence) {
            bestMatch = {
              matchedField: field.label,
              confidence: conf,
              fieldKey: key
            };
          }
        }
      }
    }

    if (bestMatch) {
      return bestMatch;
    }

    return { matchedField: 'Not Matched', confidence: 0, fieldKey: null };
  }

  return {
    ProductSchema: ProductSchema,
    matchHeader: matchHeader
  };

})();
