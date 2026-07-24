# Input Sanitization

## Architecture

```
┌──────────────────────────────────────────────┐
│  Business Logic (app.js, etc.)               │
│  Calls SanitizationService.sanitizeX()       │
└──────────────┬───────────────────────────────┘
               │
┌──────────────▼───────────────────────────────┐
│  SanitizationService (sanitizationService.js)│
│  Returns cleaned values                      │
└──────────────┬───────────────────────────────┘
               │
┌──────────────▼───────────────────────────────┐
│  ErrorLogger (optional, for unexpected fail) │
└──────────────────────────────────────────────┘
```

Sanitization is **separate from validation**. Sanitization cleans input. Validation checks whether input is acceptable.

## Pipeline

Sanitization should happen **before** validation. The recommended input-processing pipeline is:

```
User Input → Sanitize → Validate → Process/Store
```

## Usage

### Single Value

```javascript
var clean = SanitizationService.sanitizeProductName('   Asian   Paints   ');
// → "Asian Paints"

var clean = SanitizationService.sanitizeEmail('  User@Example.COM  ');
// → "user@example.com"

var clean = SanitizationService.sanitizeSearch('  Red   Paint  ');
// → "red paint"
```

### Custom Pipeline

```javascript
var clean = SanitizationService.sanitize(value, [
  SanitizationService.forceString,
  SanitizationService.normalizeUnicode,
  SanitizationService.removeControlChars,
  SanitizationService.collapseSpaces,
  SanitizationService.trim,
]);
```

### Multiple Fields

```javascript
var cleaned = SanitizationService.sanitizeAll({
  name:  { value: rawName,  sanitizers: [SanitizationService.sanitizePersonName] },
  email: { value: rawEmail, sanitizers: [SanitizationService.sanitizeEmail] },
  notes: { value: rawNotes, sanitizers: [SanitizationService.sanitizeNotes] },
});
```

## Primitive Sanitizers

All primitives are safe to use directly or as pipeline steps.

| Sanitizer | Input | Output |
|---|---|---|
| `trim(value)` | `"  hello  "` | `"hello"` |
| `collapseSpaces(value)` | `"a   b   c"` | `"a b c"` |
| `removeControlChars(value)` | `"a\x00b\x07c"` | `"abc"` |
| `normalizeUnicode(value)` | Unicode variants | NFC-normalized |
| `escapeHtml(value)` | `"<script>"` | `"&lt;script&gt;"` |
| `removeHtml(value)` | `"<b>hi</b>"` | `"hi"` |
| `removeScriptContent(value)` | `"<script>alert(1)</script>"` | `""` |
| `normalizeLineEndings(value)` | `"\r\n"` | `"\n"` |
| `normalizeEmail(value)` | `"User@Ex.COM"` | `"user@ex.com"` |
| `normalizeSearch(value)` | `"  Red   Paint  "` | `"red paint"` |
| `toNumber(value)` | `"42.5"` | `42.5` |
| `toInteger(value)` | `"42.7"` | `42` |
| `toDateString(value)` | `"2026-01-15T..."` | `"2026-01-15"` |
| `toAlpha(value)` | `"abc123"` | `"abc"` |
| `toAlphanumeric(value)` | `"abc-123!@#"` | `"abc-123"` |
| `stripId(value)` | `"user@123"` | `"user123"` |
| `forceString(value)` | `null` | `""` |
| `forceNonNegative(value)` | `"-5"` | `0` |

## Domain Sanitizers

| Sanitizer | Use For | Pipeline |
|---|---|---|
| `sanitizeProductName(value)` | Product names | forceString → normalizeUnicode → removeControlChars → collapseSpaces → trim |
| `sanitizePersonName(value)` | Customer/supplier names | forceString → normalizeUnicode → removeControlChars → collapseSpaces → trim |
| `sanitizeCategory(value)` | Category names | forceString → normalizeUnicode → removeControlChars → collapseSpaces → trim |
| `sanitizeRack(value)` | Rack location codes | forceString → normalizeUnicode → removeControlChars → removeSpaces → trim |
| `sanitizePhone(value)` | Phone numbers | forceString → normalizeUnicode → removeControlChars → strip formatting chars |
| `sanitizeEmail(value)` | Email addresses | forceString → normalizeUnicode → removeControlChars → collapseSpaces → normalizeEmail |
| `sanitizeNotes(value)` | Free-text notes | forceString → normalizeUnicode → normalizeLineEndings → removeControlChars → trim |
| `sanitizeDescription(value)` | Product descriptions | forceString → normalizeUnicode → normalizeLineEndings → removeControlChars → collapseSpaces → trim |
| `sanitizeSearch(value)` | Search input | forceString → normalizeUnicode → removeControlChars → normalizeSearch |
| `sanitizeId(value)` | IDs | forceString → stripId |
| `sanitizeNumeric(value)` | Numeric fields | forceNonNegative |
| `sanitizeForDisplay(value)` | Content for HTML display | normalizeUnicode → removeScriptContent → removeHtml → removeControlChars → collapseSpaces → trim |
| `sanitizeForStorage(value)` | Content before storage | forceString → normalizeUnicode → removeControlChars → collapseSpaces → trim |

## Security Goals

| Threat | Mitigation |
|---|---|
| XSS | `escapeHtml()`, `removeHtml()`, `removeScriptContent()`, `sanitizeForDisplay()` |
| HTML Injection | `removeHtml()`, `removeScriptContent()` |
| Script Injection | `removeScriptContent()`, `removeControlChars()` |
| Malformed Input | `forceString()`, `normalizeUnicode()`, `collapseSpaces()` |
| Inconsistent Data | Domain sanitizers normalize all values before storage |

## Migration Guide

### Before (inline sanitization scattered across codebase)

```javascript
function saveProduct(data) {
  data.name = data.name.trim();
  data.category = data.category.toLowerCase().trim();
  data.rack = data.rack.replace(/\s/g, '').toUpperCase();
  data.notes = (data.notes || '').trim();
  // ... more inline cleaning ...
}
```

### After (centralized, single source of truth)

```javascript
function saveProduct(data) {
  data.name = SanitizationService.sanitizeProductName(data.name);
  data.category = SanitizationService.sanitizeCategory(data.category);
  data.rack = SanitizationService.sanitizeRack(data.rack);
  data.notes = SanitizationService.sanitizeNotes(data.notes);
  // ... proceed with validation and save ...
}
```

## Extending

### Adding a new primitive sanitizer

```javascript
function toUpperCase(value) {
  if (typeof value !== 'string') return value;
  return value.toUpperCase();
}
```

### Adding a new domain sanitizer

```javascript
function sanitizeSupplierCode(value) {
  return SanitizationService.sanitize(value, [
    SanitizationService.forceString,
    SanitizationService.toAlphanumeric,
    function (v) { return v.toUpperCase(); },
  ]);
}
```

## Error Handling

- All sanitizers return cleaned values, never throw.
- `sanitize()` catches errors from any pipeline step and logs via `ErrorLogger.error()`.
- Failed steps are skipped; the value passes through unchanged.
- Application flow is never interrupted.
