# Log Management

## Architecture

```
┌──────────────────────────────────────────────┐
│  ErrorLogger.error()                         │
│  Builds entry → console output →             │
│  LogManager.storeError(entry)                │
└──────────────┬───────────────────────────────┘
               │
┌──────────────▼───────────────────────────────┐
│  LogManager (logManager.js)                  │
│  Single source of truth for all log storage  │
│  Handles: store, read, cleanup, retention    │
└──────────────┬───────────────────────────────┘
               │
┌──────────────▼───────────────────────────────┐
│  AuditService.log()                          │
│  Builds entry →                              │
│  LogManager.storeAudit(entry)                │
└──────────────────────────────────────────────┘
```

Only LogManager communicates with the storage layer. ErrorLogger and AuditService never manage storage or cleanup themselves.

## Retention Policy

Configurable from one location:

```javascript
LogManager.setRetentionConfig({
  error:  90,   // days
  audit:  365   // days
});
```

Default configuration:

| Log Type | Retention | Reason |
|---|---|---|
| Error | 90 days | Technical debugging, recent issues |
| Audit | 365 days | Compliance, historical tracking |

Changing retention from 90 to 180 days requires modifying only the configuration.

## Cleanup Workflow

```
Application Starts
       │
       ▼
LogManager.init()
       │
       ▼
Check Last Cleanup Date
       │
       ├── Already cleaned today → Skip
       │
       └── Not cleaned today → Delete expired logs
                               │
                               ▼
                    Store today's cleanup timestamp
                               │
                               ▼
                     Continue application startup
```

Cleanup runs once per application day, not after every log write.

## Usage

### ErrorLogger (unchanged API)

```javascript
ErrorLogger.error('Something failed', { module: 'MyService', fn: 'myMethod' });
ErrorLogger.warn('Low memory', { module: 'App' });
ErrorLogger.info('Startup complete');
ErrorLogger.critical('Database connection lost');
```

ErrorLogger still outputs to console AND forwards to LogManager for persistence.

### AuditService (unchanged API)

```javascript
AuditService.log('product_created', 'product', productId, null, product, { productName: product.name });
AuditService.logPriceChange(productId, unitId, oldPrice, newPrice, productName);
AuditService.logOrderStatus(orderId, oldStatus, newStatus, orderRef);
```

### Reading Logs

```javascript
// Error logs
var errors = LogManager.getErrorLogs({ severity: 'error', since: '2026-01-01' });
var recent = LogManager.getRecentErrorLogs(50);

// Audit logs
var audits = LogManager.getAuditLogs({ action: 'product_created', entityType: 'product' });
var recent = LogManager.getRecentAuditLogs(100);

// Via ErrorLogger (delegates to LogManager)
var errors = ErrorLogger.getLogs();

// Via AuditService (delegates to LogManager)
var audits = AuditService.getLogs({ action: 'order_status' });
```

### Clearing Logs

```javascript
LogManager.clearErrorLogs();    // Clear error logs only
LogManager.clearAuditLogs();    // Clear audit logs only
LogManager.clearAll();          // Clear everything
```

## API Reference

### LogManager

| Method | Description |
|---|---|
| `storeError(entry)` | Store an error log entry |
| `storeAudit(entry)` | Store an audit log entry |
| `getErrorLogs(filters)` | Query error logs with optional filters |
| `getAuditLogs(filters)` | Query audit logs with optional filters |
| `getRecentErrorLogs(limit)` | Get most recent error logs |
| `getRecentAuditLogs(limit)` | Get most recent audit logs |
| `cleanup()` | Run cleanup if not already done today |
| `clearErrorLogs()` | Delete all error logs |
| `clearAuditLogs()` | Delete all audit logs |
| `clearAll()` | Delete all logs |
| `getRetentionConfig()` | Get current retention settings |
| `setRetentionConfig(config)` | Update retention settings |
| `init()` | Connect to DBAdapter, run cleanup |

### Filters

| Filter | Applies To | Description |
|---|---|---|
| `severity` | Error logs | Filter by severity (info, warning, error, critical) |
| `action` | Audit logs | Filter by action type |
| `entityType` | Audit logs | Filter by entity type (product, order, etc.) |
| `entityId` | Audit logs | Filter by specific entity ID |
| `module` | Error logs | Filter by module name |
| `since` | Both | Filter by timestamp (ISO string) |

## Migration Guide

### Before (AuditService wrote directly to DBAdapter)

```javascript
function log(action, entityType, entityId, before, after, metadata, userId) {
  const entry = Schema.AuditLog({ ... });
  DBAdapter.write(COLLECTION, entry.id, entry);  // Direct storage
  return entry;
}
```

### After (AuditService forwards to LogManager)

```javascript
function log(action, entityType, entityId, before, after, metadata, userId) {
  const entry = Schema.AuditLog({ ... });
  if (_logManager) {
    _logManager.storeAudit(entry);  // LogManager handles storage
  }
  return entry;
}
```

## Adding New Log Types

To add a new log type (e.g., security logs):

1. Add retention to `LOG_RETENTION`:
```javascript
const LOG_RETENTION = {
  error:  90,
  audit:  365,
  security: 180  // New type
};
```

2. Add collection to `COLLECTIONS`:
```javascript
const COLLECTIONS = {
  error:  'errorLogs',
  audit:  'auditLogs',
  security: 'securityLogs'  // New collection
};
```

3. Add store/query methods:
```javascript
function storeSecurity(entry) { ... }
function getSecurityLogs(filters) { ... }
```

4. Add cleanup call in `cleanup()`:
```javascript
var securityCount = _cleanupExpired(COLLECTIONS.security, LOG_RETENTION.security);
```

No changes to ErrorLogger, AuditService, or business logic required.

## Future Storage Providers

LogManager is storage-independent. To add Firestore or Cloud Logging:

1. Replace `_dbReady` / `DBAdapter` calls with new provider
2. Keep the same `store*()` and `get*()` API
3. Business logic (ErrorLogger, AuditService) remains unchanged

## Files Modified

| File | Change | Reason |
|---|---|---|
| `logManager.js` | New | Centralized log management |
| `errorLogger.js` | Modified | Forward to LogManager |
| `auditService.js` | Modified | Forward to LogManager |
| `index.html` | Modified | Load LogManager before ErrorLogger |
| `app.js` | Modified | Initialize LogManager on startup |
