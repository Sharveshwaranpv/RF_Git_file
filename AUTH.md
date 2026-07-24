# Authentication & Authorization

## Architecture

```
┌─────────────────────────────────────────┐
│  Business Logic (app.js, etc.)          │
│  Calls AuthService.canManageInventory() │
└──────────────┬──────────────────────────┘
               │
┌──────────────▼──────────────────────────┐
│  AuthService (authService.js)           │
│  Abstracts auth behind clean API        │
└──────────────┬──────────────────────────┘
               │
┌──────────────▼──────────────────────────┐
│  Firebase Authentication                │
│  (can be swapped for another provider)  │
└─────────────────────────────────────────┘
```

Business logic never communicates with Firebase Auth directly. All auth operations go through `AuthService`.

## Roles

| Role | Access |
|---|---|
| **Admin** | Full access: products, inventory, orders, reports, users, settings |
| **Staff** | Search products, create orders, generate picking lists, update order status |

Roles are stored in a local user profile store (localStorage). In production, replace with Firestore user documents or Firebase Custom Claims.

## Permission Helpers

Use these instead of role comparisons:

```javascript
// ✅ Correct
if (AuthService.canManageInventory()) { ... }
if (AuthService.isAdmin()) { ... }

// ❌ Never do this
if (user.role === 'admin') { ... }
```

### Available Helpers

| Helper | Permission | Admin | Staff |
|---|---|---|---|
| `canViewProducts()` | `products:view` | ✅ | ✅ |
| `canManageProducts()` | `products:manage` | ✅ | ❌ |
| `canManageInventory()` | `inventory:manage` | ✅ | ❌ |
| `canCreateOrders()` | `orders:create` | ✅ | ✅ |
| `canManageOrders()` | `orders:manage` | ✅ | ✅ |
| `canViewReports()` | `reports:view` | ✅ | ❌ |
| `canManageUsers()` | `users:manage` | ✅ | ❌ |
| `canManageSettings()` | `settings:manage` | ✅ | ❌ |

## View Protection

| View | Access |
|---|---|
| Product Search | All authenticated users |
| Customer Orders | All authenticated users |
| Order Detail | All authenticated users |
| Search (Add Products) | All authenticated users |
| History & Trash | All authenticated users |
| **Inventory (Product Management)** | **Admin only** |

Staff users see the Inventory sidebar button hidden. If they navigate to the inventory URL directly, access is denied with a toast message.

## Session Management

- Firebase Auth handles session persistence automatically
- Auth state changes trigger `_onAuthStateChanged()` in app.js
- Login screen appears when not authenticated
- App content is hidden until authenticated
- Sign Out button in sidebar clears the session

## Adding a New Role

1. Add the role to `AuthService.ROLES`:

```javascript
const ROLES = {
  ADMIN: 'admin',
  STAFF: 'staff',
  MANAGER: 'manager'  // new
};
```

2. Add permissions for the role:

```javascript
const ROLE_PERMISSIONS = {
  manager: ['products:view', 'products:manage', 'orders:view', 'orders:create']
};
```

3. Use permission helpers in business logic:

```javascript
if (AuthService.canManageProducts()) {
  // show edit button
}
```

## Adding a New Permission

1. Add the permission string to the relevant role arrays in `ROLE_PERMISSIONS`
2. Create a helper function:

```javascript
function canDoNewThing() { return hasPermission('module:action'); }
```

3. Expose it in the return object

## Replacing Firebase Auth

To swap Firebase Auth for another provider:

1. Replace the `firebase.auth()` calls in `authService.js`
2. Implement the same API: `login()`, `logout()`, `onAuthStateChanged()`
3. No other module needs to change

## Files

| File | Purpose |
|---|---|
| `authService.js` | Centralized auth service (IIFE module) |
| `firebaseConfig.js` | Firebase initialization (includes `getAuth()`) |
| `app.js` | Auth state listener, login handler, view protection |
| `index.html` | Login screen HTML, Firebase Auth SDK, script tags |
