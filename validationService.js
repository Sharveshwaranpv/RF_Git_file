/**
 * ValidationService
 * Centralized input validation framework for StorePilot.
 * All validators return structured {valid, errors} results.
 * Uses ErrorLogger for unexpected failures only.
 */
const ValidationService = (function() {
  'use strict';


  function ok() { return { valid: true, errors: [] }; }

  function fail(field, message) {
    return { valid: false, errors: [{ field, message }] };
  }

  function merge(results) {
    const errors = [];
    let valid = true;
    for (const r of results) {
      if (!r.valid) { valid = false; errors.push(...r.errors); }
    }
    return { valid, errors };
  }

  function isBlank(v) { return v === null || v === undefined || (typeof v === 'string' && v.trim() === ''); }
  function notBlank(v) { return !isBlank(v); }
  function toNum(v) { const n = Number(v); return isNaN(n) ? null : n; }

  // Each returns {valid, errors: [{field, message}]}

  function required(value, field) {
    if (isBlank(value)) return fail(field, `${field} is required`);
    return ok();
  }

  function minLength(value, min, field) {
    if (isBlank(value)) return ok(); // use required() separately if needed
    if (String(value).length < min) return fail(field, `${field} must be at least ${min} characters`);
    return ok();
  }

  function maxLength(value, max, field) {
    if (isBlank(value)) return ok();
    if (String(value).length > max) return fail(field, `${field} must be at most ${max} characters`);
    return ok();
  }

  function isNumeric(value, field) {
    if (isBlank(value)) return ok();
    if (toNum(value) === null) return fail(field, `${field} must be a number`);
    return ok();
  }

  function isInteger(value, field) {
    if (isBlank(value)) return ok();
    const n = toNum(value);
    if (n === null || !Number.isInteger(n)) return fail(field, `${field} must be a whole number`);
    return ok();
  }

  function isPositive(value, field) {
    if (isBlank(value)) return ok();
    const n = toNum(value);
    if (n === null) return fail(field, `${field} must be a number`);
    if (n <= 0) return fail(field, `${field} must be greater than zero`);
    return ok();
  }

  function nonNegative(value, field) {
    if (isBlank(value)) return ok();
    const n = toNum(value);
    if (n === null) return fail(field, `${field} must be a number`);
    if (n < 0) return fail(field, `${field} must not be negative`);
    return ok();
  }

  function isEmail(value, field) {
    if (isBlank(value)) return ok();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))) return fail(field, `${field} must be a valid email address`);
    return ok();
  }

  function isPhone(value, field) {
    if (isBlank(value)) return ok();
    const cleaned = String(value).replace(/[\s\-().+]/g, '');
    if (!/^\d{7,15}$/.test(cleaned)) return fail(field, `${field} must be a valid phone number`);
    return ok();
  }

  function isDate(value, field) {
    if (isBlank(value)) return ok();
    const d = new Date(value);
    if (isNaN(d.getTime())) return fail(field, `${field} must be a valid date`);
    return ok();
  }

  function isUrl(value, field) {
    if (isBlank(value)) return ok();
    try { new URL(String(value)); return ok(); } catch (_) {
      return fail(field, `${field} must be a valid URL`);
    }
  }

  function isEnum(value, allowed, field) {
    if (isBlank(value)) return ok();
    if (!allowed.includes(value)) return fail(field, `${field} must be one of: ${allowed.join(', ')}`);
    return ok();
  }

  function isInRange(value, min, max, field) {
    if (isBlank(value)) return ok();
    const n = toNum(value);
    if (n === null) return fail(field, `${field} must be a number`);
    if (n < min || n > max) return fail(field, `${field} must be between ${min} and ${max}`);
    return ok();
  }

  function matchesPattern(value, regex, field, msg) {
    if (isBlank(value)) return ok();
    if (!regex.test(String(value))) return fail(field, msg || `${field} has an invalid format`);
    return ok();
  }

  function noSpaces(value, field) {
    if (isBlank(value)) return ok();
    if (/\s/.test(String(value))) return fail(field, `${field} must not contain spaces`);
    return ok();
  }

  function custom(value, fn, field) {
    try {
      const result = fn(value);
      if (result === true) return ok();
      if (typeof result === 'string') return fail(field, result);
      if (result && typeof result === 'object' && 'valid' in result) return result;
      return fail(field, `${field} is invalid`);
    } catch (e) {
      if (typeof ErrorLogger !== 'undefined') ErrorLogger.error('ValidationService.custom', e);
      return fail(field, `${field} validation failed unexpectedly`);
    }
  }

  // ── Core: validate(value, rules) ──

  function validate(value, rules, field) {
    const results = [];
    for (const rule of rules) {
      if (typeof rule === 'function') {
        results.push(rule(value));
      } else if (rule && typeof rule === 'object') {
        const fn = rule.fn;
        const args = rule.args !== undefined ? rule.args : [];
        const f = rule.field || field || 'value';
        if (typeof fn === 'function') {
          results.push(fn(value, ...(Array.isArray(args) ? args : [args]), f));
        }
      }
    }
    return merge(results);
  }

  // ── Core: validateAll(validations) ──
  // validations = [{field, value, rules}]

  function validateAll(validations) {
    const results = [];
    for (const v of validations) {
      results.push(validate(v.value, v.rules, v.field));
    }
    return merge(results);
  }


  /**
   * Lightweight validation for incomplete product imports.
   * Incomplete products intentionally lack required fields —
   * they are saved as inactive and edited later.
   */
  function validateIncompleteProduct(data) {
    if (!data || typeof data !== 'object') {
      return fail('product', 'Product data is required');
    }
    return ok();
  }

  /**
   * Validate the product payload used by ProductService.createProduct/updateProduct
   * and by the Product Management modal / import pipeline.
   *
   * The canonical product contract uses `cat`, `sellingPrice` and `currentStock`;
   * legacy aliases (`category`, `price`, `stock`) and the internal `_cat` field are
   * accepted so updates that merge onto an existing product also validate.
   *
   * Only `name` and `sellingPrice` are hard-required: the import pipeline classifies
   * a row as READY_TO_IMPORT on exactly those two fields (MissingDataClassifier /
   * RequiredColumnValidator), and ProductService defaults the rest (category ->
   * 'Hardware', currentStock -> 0). Category and stock are validated when provided.
   */
  function validateProduct(data) {
    if (!data || typeof data !== 'object') {
      return fail('product', 'Product data is required');
    }
    const category = data.cat !== undefined ? data.cat
      : (data.category !== undefined ? data.category : data._cat);
    const price = data.sellingPrice !== undefined ? data.sellingPrice : data.price;
    const stock = data.currentStock !== undefined ? data.currentStock : data.stock;

    const validations = [
      { field: 'name', value: data.name, rules: [
        { fn: required }, { fn: minLength, args: [2] }, { fn: maxLength, args: [100] }
      ]},
      { field: 'cat', value: category, rules: [{ fn: maxLength, args: [100] }] },
      { field: 'brand', value: data.brand, rules: [{ fn: maxLength, args: [100] }] },
      { field: 'sellingPrice', value: price, rules: [{ fn: required }, { fn: nonNegative }] },
      { field: 'purchasePrice', value: data.purchasePrice, rules: [{ fn: nonNegative }] },
      { field: 'currentStock', value: stock, rules: [{ fn: nonNegative }] },
      { field: 'minStock', value: data.minStock, rules: [{ fn: nonNegative }] },
      { field: 'gst', value: data.gst, rules: [{ fn: isInRange, args: [0, 28] }] },
      { field: 'rack', value: data.rack, rules: [{ fn: maxLength, args: [10] }] },
      { field: 'col', value: data.col, rules: [{ fn: maxLength, args: [10] }] },
      { field: 'sku', value: data.sku, rules: [{ fn: maxLength, args: [30] }] },
      { field: 'lowStockThreshold', value: data.lowStockThreshold, rules: [{ fn: nonNegative }] },
      { field: 'reorderQty', value: data.reorderQty, rules: [{ fn: nonNegative }] },
      { field: 'minLevel', value: data.minLevel, rules: [{ fn: nonNegative }] },
      { field: 'maxLevel', value: data.maxLevel, rules: [{ fn: nonNegative }] }
    ];
    if (data.row !== undefined && data.row !== null && data.row !== '') {
      validations.push({ field: 'row', value: data.row, rules: [{ fn: isInteger }, { fn: isPositive }] });
    }
    return validateAll(validations);
  }

  function validateOrder(data) {
    const orderRules = [
      { field: 'customerName', value: data.customerName, rules: [
        { fn: required }, { fn: minLength, args: [2] }, { fn: maxLength, args: [100] }
      ]},
      { field: 'orderType', value: data.orderType, rules: [
        { fn: required }, { fn: isEnum, args: [['walk-in','phone','online']] }
      ]},
    ];
    if (data.customerPhone) {
      orderRules.push({ field: 'customerPhone', value: data.customerPhone, rules: [{ fn: isPhone }] });
    }
    if (data.email) {
      orderRules.push({ field: 'email', value: data.email, rules: [{ fn: isEmail }] });
    }
    return validateAll(orderRules);
  }

  function validateOrderItem(data) {
    return validateAll([
      { field: 'productId', value: data.productId, rules: [{ fn: required }] },
      { field: 'unit', value: data.unit, rules: [{ fn: required }] },
      { field: 'qty', value: data.qty, rules: [{ fn: required }, { fn: isPositive }] },
      { field: 'unitPrice', value: data.unitPrice, rules: [{ fn: required }, { fn: isPositive }] },
      { field: 'totalPrice', value: data.totalPrice, rules: [{ fn: required }, { fn: isPositive }] },
    ]);
  }

  function validateCustomer(data) {
    return validateAll([
      { field: 'name', value: data.name, rules: [
        { fn: required }, { fn: minLength, args: [2] }, { fn: maxLength, args: [100] }
      ]},
      { field: 'phone', value: data.phone, rules: [{ fn: required }, { fn: isPhone }] },
      { field: 'email', value: data.email, rules: [{ fn: isEmail }] },
    ]);
  }

  function validateInventoryLocation(data) {
    return validateAll([
      { field: 'rack', value: data.rack, rules: [
        { fn: required }, { fn: maxLength, args: [10] }, { fn: noSpaces }
      ]},
      { field: 'row', value: data.row, rules: [
        { fn: required }, { fn: isInteger }, { fn: isPositive }
      ]},
      { field: 'col', value: data.col, rules: [
        { fn: required }, { fn: isInteger }, { fn: isPositive }
      ]},
    ]);
  }

  function validateStockAdjustment(data) {
    return validateAll([
      { field: 'productId', value: data.productId, rules: [{ fn: required }] },
      { field: 'adjustment', value: data.adjustment, rules: [{ fn: required }, { fn: isInteger }] },
      { field: 'reason', value: data.reason, rules: [{ fn: required }, { fn: minLength, args: [3] }] },
    ]);
  }

  function validateSearch(text) {
    return validate(text, [
      { fn: maxLength, args: [100] },
    ], 'search');
  }

  function validateCategory(data) {
    return validateAll([
      { field: 'name', value: data.name, rules: [
        { fn: required }, { fn: minLength, args: [2] }, { fn: maxLength, args: [50] }
      ]},
      { field: 'description', value: data.description, rules: [
        { fn: maxLength, args: [200] }
      ]},
      { field: 'displayOrder', value: data.displayOrder, rules: [
        { fn: nonNegative }
      ]},
    ]);
  }


  return {
    // Primitive validators
    required,
    minLength,
    maxLength,
    isNumeric,
    isInteger,
    isPositive,
    nonNegative,
    isEmail,
    isPhone,
    isDate,
    isUrl,
    isEnum,
    isInRange,
    matchesPattern,
    noSpaces,
    custom,

    // Core
    merge,
    validate,
    validateAll,

    // Domain validators
    validateProduct,
    validateIncompleteProduct,
    validateCategory,
    validateOrder,
    validateOrderItem,
    validateCustomer,
    validateInventoryLocation,
    validateStockAdjustment,
    validateSearch,
  };

})();
