/**
 * Product Schema Engine
 * IC_Task-9: StorePilot Schema Validation Engine
 *
 * Centralized single source of truth for every StorePilot Product field.
 * All future Import Center modules must query this engine instead of
 * hardcoding field definitions.
 *
 * The schema exists independently of the database. An empty Product
 * collection does NOT mean an empty schema.
 *
 * Usage:
 *   var schema = ProductSchemaEngine.getProductSchema();
 *   var field  = ProductSchemaEngine.getFieldDefinition('sellingPrice');
 *   var req    = ProductSchemaEngine.getRequiredFields();
 */
var ProductSchemaEngine = (function () {
  'use strict';

  /**
   * Product Field Schema
   *
   * Each entry defines one StorePilot Product field.
   * To add a new field: append an entry. No other code changes needed.
   *
   * Keys used:
   *   fieldKey      — Internal key used in code (camelCase)
   *   displayName   — Human-readable label shown in UI
   *   required      — Whether the field must be present for a valid import
   *   dataType      — Expected data type: 'text', 'number', 'decimal'
   *   defaultValue  — Default value if not provided (null = no default)
   *   allowedValues — Array of permitted values (null = any value allowed)
   *   description   — Purpose of the field
   */
  var PRODUCT_SCHEMA = [
    // ── Identity ──────────────────────────────────────
    {
      fieldKey: 'productName',
      displayName: 'Product Name',
      required: true,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Unique product name shown throughout StorePilot.'
    },
    {
      fieldKey: 'category',
      displayName: 'Category',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Primary product category for grouping.'
    },
    {
      fieldKey: 'subCategory',
      displayName: 'Sub Category',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Secondary category within the primary category.'
    },
    {
      fieldKey: 'brand',
      displayName: 'Brand',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Manufacturer or brand name.'
    },
    {
      fieldKey: 'description',
      displayName: 'Description',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Detailed product description or notes.'
    },
    {
      fieldKey: 'sku',
      displayName: 'SKU',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Internal stock keeping unit code.'
    },
    {
      fieldKey: 'barcode',
      displayName: 'Barcode',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Product barcode (UPC, EAN, or custom).'
    },

    // ── Pricing ───────────────────────────────────────
    {
      fieldKey: 'purchasePrice',
      displayName: 'Purchase Price',
      required: false,
      dataType: 'decimal',
      defaultValue: 0,
      allowedValues: null,
      description: 'Cost price paid to supplier.'
    },
    {
      fieldKey: 'sellingPrice',
      displayName: 'Selling Price',
      required: false,
      dataType: 'decimal',
      defaultValue: 0,
      allowedValues: null,
      description: 'Price charged to customers.'
    },
    {
      fieldKey: 'mrp',
      displayName: 'MRP',
      required: false,
      dataType: 'decimal',
      defaultValue: null,
      allowedValues: null,
      description: 'Maximum retail price (manufacturer suggested).'
    },

    // ── Stock ─────────────────────────────────────────
    {
      fieldKey: 'currentStock',
      displayName: 'Current Stock',
      required: false,
      dataType: 'number',
      defaultValue: 0,
      allowedValues: null,
      description: 'Current quantity on hand.'
    },
    {
      fieldKey: 'minimumStock',
      displayName: 'Minimum Stock',
      required: false,
      dataType: 'number',
      defaultValue: 0,
      allowedValues: null,
      description: 'Reorder threshold — triggers restock alert.'
    },

    // ── Units ─────────────────────────────────────────
    {
      fieldKey: 'baseUnit',
      displayName: 'Base Unit',
      required: false,
      dataType: 'text',
      defaultValue: 'piece',
      allowedValues: null,
      description: 'Inventory unit for stock tracking.'
    },
    {
      fieldKey: 'sellingUnit',
      displayName: 'Selling Unit',
      required: false,
      dataType: 'text',
      defaultValue: 'piece',
      allowedValues: null,
      description: 'Unit presented to customers at point of sale.'
    },

    // ── Location ──────────────────────────────────────
    {
      fieldKey: 'rack',
      displayName: 'Rack',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Physical rack or shelf location in store.'
    },
    {
      fieldKey: 'row',
      displayName: 'Row',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Row position within the rack.'
    },
    {
      fieldKey: 'column',
      displayName: 'Column',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Column position within the rack.'
    },

    // ── Status & Metadata ─────────────────────────────
    {
      fieldKey: 'status',
      displayName: 'Status',
      required: false,
      dataType: 'text',
      defaultValue: 'active',
      allowedValues: ['active', 'inactive'],
      description: 'Product visibility status.'
    },
    {
      fieldKey: 'supplier',
      displayName: 'Supplier',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Supplier or vendor name.'
    },
    {
      fieldKey: 'notes',
      displayName: 'Notes',
      required: false,
      dataType: 'text',
      defaultValue: null,
      allowedValues: null,
      description: 'Freeform notes or remarks.'
    }
  ];

  // ── Internal lookups (built once at load) ────────────

  /** fieldKey → field definition (fast O(1) lookup) */
  var _byKey = {};
  /** displayName → field definition (for ColumnMapper integration) */
  var _byDisplayName = {};

  (function buildIndexes() {
    for (var i = 0; i < PRODUCT_SCHEMA.length; i++) {
      var def = PRODUCT_SCHEMA[i];
      _byKey[def.fieldKey] = def;
      _byDisplayName[def.displayName.toLowerCase()] = def;
    }
  })();

  // ── Public API ───────────────────────────────────────

  /**
   * Return the full product schema (read-only copy).
   * @returns {Array} Array of field definition objects
   */
  function getProductSchema() {
    var copy = [];
    for (var i = 0; i < PRODUCT_SCHEMA.length; i++) {
      copy.push(_clone(PRODUCT_SCHEMA[i]));
    }
    return copy;
  }

  /**
   * Get a single field definition by its internal field key.
   * @param {string} fieldKey — e.g. 'sellingPrice', 'productName'
   * @returns {Object|null} Field definition or null if not found
   */
  function getFieldDefinition(fieldKey) {
    var def = _byKey[fieldKey];
    return def ? _clone(def) : null;
  }

  /**
   * Get all required fields.
   * @returns {Array} Array of field definitions where required === true
   */
  function getRequiredFields() {
    var result = [];
    for (var i = 0; i < PRODUCT_SCHEMA.length; i++) {
      if (PRODUCT_SCHEMA[i].required) {
        result.push(_clone(PRODUCT_SCHEMA[i]));
      }
    }
    return result;
  }

  /**
   * Get all optional fields.
   * @returns {Array} Array of field definitions where required === false
   */
  function getOptionalFields() {
    var result = [];
    for (var i = 0; i < PRODUCT_SCHEMA.length; i++) {
      if (!PRODUCT_SCHEMA[i].required) {
        result.push(_clone(PRODUCT_SCHEMA[i]));
      }
    }
    return result;
  }

  /**
   * Get the data type for a field.
   * @param {string} fieldKey — e.g. 'sellingPrice'
   * @returns {string|null} 'text', 'number', 'decimal', or null if unknown
   */
  function getFieldType(fieldKey) {
    var def = _byKey[fieldKey];
    return def ? def.dataType : null;
  }

  /**
   * Check whether a field key exists in the schema.
   * @param {string} fieldKey
   * @returns {boolean}
   */
  function fieldExists(fieldKey) {
    return _byKey.hasOwnProperty(fieldKey);
  }

  /**
   * Look up a field by its display name (case-insensitive).
   * Useful for mapping spreadsheet headers back to field keys.
   * @param {string} displayName — e.g. 'Selling Price'
   * @returns {Object|null} Field definition or null
   */
  function getFieldByDisplayName(displayName) {
    if (!displayName) return null;
    var def = _byDisplayName[String(displayName).trim().toLowerCase()];
    return def ? _clone(def) : null;
  }

  /**
   * Get the total number of fields in the schema.
   * @returns {number}
   */
  function getSchemaSize() {
    return PRODUCT_SCHEMA.length;
  }

  // ── Helpers ──────────────────────────────────────────

  function _clone(obj) {
    var copy = {};
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i++) {
      var val = obj[keys[i]];
      copy[keys[i]] = Array.isArray(val) ? val.slice() : val;
    }
    return copy;
  }

  // ── Interface ────────────────────────────────────────

  return {
    getProductSchema: getProductSchema,
    getFieldDefinition: getFieldDefinition,
    getRequiredFields: getRequiredFields,
    getOptionalFields: getOptionalFields,
    getFieldType: getFieldType,
    fieldExists: fieldExists,
    getFieldByDisplayName: getFieldByDisplayName,
    getSchemaSize: getSchemaSize,
    _schema: PRODUCT_SCHEMA
  };
})();
