# Input Validation Framework

## Architecture

```
┌──────────────────────────────────────────────┐
│  Business Logic (app.js, etc.)               │
│  Calls ValidationService.validate()          │
│  or domain validators like .validateProduct()│
└──────────────┬───────────────────────────────┘
               │
┌──────────────▼───────────────────────────────┐
│  ValidationService (validationService.js)    │
│  Returns structured {valid, errors} results  │
└──────────────┬───────────────────────────────┘
               │
┌──────────────▼───────────────────────────────┐
│  ErrorLogger (optional, for unexpected fail) │
└──────────────────────────────────────────────┘
```

## Usage

### Single Field Validation

```javascript
const result = ValidationService.validate('abc', [
  { fn: ValidationService.required },
  { fn: ValidationService.minLength, args: [2] },
], 'productName');

if (!result.valid) {
  console.log(result.errors); // [{field: 'productName', message: '...'}]
}
```

### Batch Validation

```javascript
const result = ValidationService.validateAll([
  { field: 'name', value: name, rules: [
    { fn: ValidationService.required },
    { fn: ValidationService.minLength, args: [2] },
  ]},
  { field: 'price', value: price, rules: [
    { fn: ValidationService.required },
    { fn: ValidationService.isPositive },
  ]},
]);

if (!result.valid) {
  result.errors.forEach(e => alert(e.message));
}
```

### Domain Validators

```javascript
const result = ValidationService.validateProduct({
  name: 'Widget', sku: 'WGT-001', category: 'Hardware',
  rack: 'A', row: 1, col: 2, unit: 'pcs',
  price: 10.00, stock: 50,
});

if (!result.valid) {
  showErrors(result.errors);
}
```

## Primitive Validators

| Validator | Arguments | Behavior |
|---|---|---|
| `required(value, field)` | — | Fails if null, undefined, or empty string |
| `minLength(value, min, field)` | min (int) | Fails if string length < min |
| `maxLength(value, max, field)` | max (int) | Fails if string length > max |
| `isNumeric(value, field)` | — | Fails if not a number |
| `isInteger(value, field)` | — | Fails if not a whole number |
| `isPositive(value, field)` | — | Fails if ≤ 0 |
| `nonNegative(value, field)` | — | Fails if < 0 |
| `isEmail(value, field)` | — | Fails if not valid email |
| `isPhone(value, field)` | — | Fails if not valid phone (7–15 digits) |
| `isDate(value, field)` | — | Fails if not parseable date |
| `isUrl(value, field)` | — | Fails if not valid URL |
| `isEnum(value, allowed, field)` | allowed (array) | Fails if not in allowed list |
| `isInRange(value, min, max, field)` | min, max (numbers) | Fails if outside range |
| `matchesPattern(value, regex, field, msg)` | regex, msg (optional) | Fails if regex test fails |
| `noSpaces(value, field)` | — | Fails if contains whitespace |
| `custom(value, fn, field)` | fn (value → bool/string) | `true` = pass, string = error message |

All primitive validators are **safe**: blank values pass silently (use `required` explicitly).

## Core Functions

| Function | Signature | Returns |
|---|---|---|
| `validate(value, rules, field)` | rules = array of `{fn, args?, field?}` or functions | `{valid, errors}` |
| `validateAll(validations)` | validations = `[{field, value, rules}]` | `{valid, errors}` |

## Domain Validators

| Validator | Required Fields | Optional Fields |
|---|---|---|
| `validateProduct(data)` | name, sku, category, rack, row, col, unit, price, stock | lowStockThreshold, reorderQty, minLevel, maxLevel |
| `validateOrder(data)` | customerName, orderType | customerPhone, email |
| `validateOrderItem(data)` | productId, unit, qty, unitPrice, totalPrice | — |
| `validateCustomer(data)` | name, phone | email |
| `validateInventoryLocation(data)` | rack, row, col | — |
| `validateStockAdjustment(data)` | productId, adjustment, reason | — |
| `validateSearch(text)` | — | maxLength: 100 |

## Result Structure

```javascript
{
  valid: false,
  errors: [
    { field: 'price', message: 'price must be greater than zero' },
    { field: 'sku', message: 'sku must not contain spaces' },
  ]
}
```

- `valid`: Boolean — true if all rules pass
- `errors`: Array of `{field, message}` — empty if valid

## Migration Guide

### Before (inline checks)

```javascript
if (!data.name) { alert('Name required'); return; }
if (data.price <= 0) { alert('Invalid price'); return; }
if (!/[^\s@]+@[^\s@]+\.[^\s@]+/.test(data.email)) { alert('Bad email'); return; }
```

### After (centralized validation)

```javascript
const result = ValidationService.validateAll([
  { field: 'name', value: data.name, rules: [{ fn: ValidationService.required }] },
  { field: 'price', value: data.price, rules: [{ fn: ValidationService.isPositive }] },
  { field: 'email', value: data.email, rules: [{ fn: ValidationService.isEmail }] },
]);
if (!result.valid) {
  result.errors.forEach(e => showFieldError(e.field, e.message));
  return;
}
```

## Extending

### Adding a new primitive validator

```javascript
function isHexColor(value, field) {
  if (ValidationService.required(value, field).valid === false) return ok();
  if (!/^#([0-9A-F]{3}){1,2}$/i.test(String(value))) return fail(field, `${field} must be a hex color`);
  return ok();
}
```

### Adding a new domain validator

```javascript
function validateSupplier(data) {
  return ValidationService.validateAll([
    { field: 'name', value: data.name, rules: [{ fn: ValidationService.required }] },
    { field: 'email', value: data.email, rules: [{ fn: ValidationService.isEmail }] },
  ]);
}
```
