// ============================================================
//  SCHEMA.JS  —  Document Schemas & Type Definitions (Phase 3.0)
//  Single source of truth for all document shapes.
//  Factory functions create schema-compliant objects.
//  Phase 3: Measurement System, Selling Unit Engine, Sales Panel.
// ============================================================

/**
 * Firestore Collection Hierarchy (future):
 *
 * stores/{storeId}
 *   ├── categories/{categoryId}
 *   ├── brands/{brandId}
 *   ├── products/{productId}
 *     └── variants/{variantId}
 *   ├── locations/{locationId}
 *   ├── productLocations/{productLocationId}
 *   ├── inventory/{inventoryId}
 *   ├── purchases/{purchaseId}
 *     └── items/{purchaseItemId}
 *   ├── orders/{orderId}
 *     └── items/{orderItemId}
 *   ├── suppliers/{supplierId}
 *   ├── customers/{customerId}
 *   ├── memberships/{uid}
 *   ├── settings/{settingId}
 *   ├── store_codes/{code}
 *   ├── invitations/{token}
 *   ├── users/{uid}         (identity-only, global — ADR-002)
 *   ├── email_verifications/{token}  (verification state, global — Phase 10)
 *   ├── phone_verifications/{phone}  (verification state, global — Phase 11)
 *   └── account_recoveries/{token}   (recovery state, global — Phase 12)
 *
 * IMPLEMENTED LAYOUT (Authentication & Identity, Phase 17/21): the
 * identity collections are FLAT top-level collections, NOT nested:
 *   stores/{storeId} · store_codes/{code} · memberships/{storeId__uid}
 *   invitations/{token} · email_verifications/{token}
 *   phone_verifications/{phone} · account_recoveries/{token} · users/{uid}
 * The nested tree above remains the target for the remaining ERP
 * domains. Only the identity domain is migrated to Firestore.
 */

const Schema = (function () {

  const Timestamp = () => new Date();

  // ══════════════════════════════════════════════════════════
  //  MEASUREMENT SYSTEM  —  Centralized Unit Registry
  //  Every module references these units.
  //  No product creates its own unit type.
  // ══════════════════════════════════════════════════════════

  const MEASUREMENT_TYPES = {
    COUNT:  'count',
    LENGTH: 'length',
    WEIGHT: 'weight',
    VOLUME: 'volume',
    AREA:   'area',
  };

  const UNITS = {
    piece:   { id: 'piece',   label: 'Piece',    type: MEASUREMENT_TYPES.COUNT,  symbol: 'pc'   },
    box:     { id: 'box',     label: 'Box',      type: MEASUREMENT_TYPES.COUNT,  symbol: 'box'  },
    packet:  { id: 'packet',  label: 'Packet',   type: MEASUREMENT_TYPES.COUNT,  symbol: 'pkt'  },
    bundle:  { id: 'bundle',  label: 'Bundle',   type: MEASUREMENT_TYPES.COUNT,  symbol: 'bdl'  },
    roll:    { id: 'roll',    label: 'Roll',     type: MEASUREMENT_TYPES.COUNT,  symbol: 'roll' },
    coil:    { id: 'coil',    label: 'Coil',     type: MEASUREMENT_TYPES.COUNT,  symbol: 'coil' },
    can:     { id: 'can',     label: 'Can',      type: MEASUREMENT_TYPES.COUNT,  symbol: 'can'  },
    sheet:   { id: 'sheet',   label: 'Sheet',    type: MEASUREMENT_TYPES.COUNT,  symbol: 'sh'   },
    bottle:  { id: 'bottle',  label: 'Bottle',   type: MEASUREMENT_TYPES.COUNT,  symbol: 'bot'  },
    pack:    { id: 'pack',    label: 'Pack',     type: MEASUREMENT_TYPES.COUNT,  symbol: 'pack' },
    tube:    { id: 'tube',    label: 'Tube',     type: MEASUREMENT_TYPES.COUNT,  symbol: 'tube' },
    set:     { id: 'set',     label: 'Set',      type: MEASUREMENT_TYPES.COUNT,  symbol: 'set'  },
    pair:    { id: 'pair',    label: 'Pair',     type: MEASUREMENT_TYPES.COUNT,  symbol: 'pr'   },

    mm:     { id: 'mm',     label: 'mm',     type: MEASUREMENT_TYPES.LENGTH, symbol: 'mm'   },
    cm:     { id: 'cm',     label: 'cm',     type: MEASUREMENT_TYPES.LENGTH, symbol: 'cm'   },
    inch:   { id: 'inch',   label: 'Inch',   type: MEASUREMENT_TYPES.LENGTH, symbol: 'in'   },
    feet:   { id: 'feet',   label: 'Feet',   type: MEASUREMENT_TYPES.LENGTH, symbol: 'ft'   },
    meter:  { id: 'meter',  label: 'Meter',  type: MEASUREMENT_TYPES.LENGTH, symbol: 'm'    },

    gram:     { id: 'gram',     label: 'Gram',     type: MEASUREMENT_TYPES.WEIGHT, symbol: 'g'    },
    kilogram: { id: 'kilogram', label: 'Kilogram', type: MEASUREMENT_TYPES.WEIGHT, symbol: 'kg'   },

    ml:    { id: 'ml',    label: 'ml',    type: MEASUREMENT_TYPES.VOLUME, symbol: 'ml'   },
    liter: { id: 'liter', label: 'Litre', type: MEASUREMENT_TYPES.VOLUME, symbol: 'L'    },

    sqft: { id: 'sqft', label: 'sq.ft', type: MEASUREMENT_TYPES.AREA, symbol: 'sq.ft' },
    sqm:  { id: 'sqm',  label: 'sq.m',  type: MEASUREMENT_TYPES.AREA, symbol: 'sq.m'  },
  };

  // Default selling unit config per unit type.
  // Used by migration layer when mapping legacy products.
  const UNIT_DEFAULTS = {
    piece:   { minQty: 1,  step: 1,  precision: 0 },
    box:     { minQty: 1,  step: 1,  precision: 0 },
    packet:  { minQty: 1,  step: 1,  precision: 0 },
    bundle:  { minQty: 1,  step: 1,  precision: 0 },
    roll:    { minQty: 1,  step: 1,  precision: 0 },
    coil:    { minQty: 1,  step: 1,  precision: 0 },
    can:     { minQty: 1,  step: 1,  precision: 0 },
    sheet:   { minQty: 1,  step: 1,  precision: 0 },
    bottle:  { minQty: 1,  step: 1,  precision: 0 },
    pack:    { minQty: 1,  step: 1,  precision: 0 },
    tube:    { minQty: 1,  step: 1,  precision: 0 },
    set:     { minQty: 1,  step: 1,  precision: 0 },
    pair:    { minQty: 1,  step: 1,  precision: 0 },
    mm:      { minQty: 1,    step: 1,    precision: 0 },
    cm:      { minQty: 1,    step: 1,    precision: 0 },
    inch:    { minQty: 0.5,  step: 0.5,  precision: 1 },
    feet:    { minQty: 0.5,  step: 0.5,  precision: 2 },
    meter:   { minQty: 0.5,  step: 0.5,  precision: 2 },
    gram:    { minQty: 10,   step: 10,   precision: 0 },
    kilogram:{ minQty: 1,    step: 1,    precision: 0 },
    ml:      { minQty: 50,   step: 50,   precision: 0 },
    liter:   { minQty: 0.5,  step: 0.5,  precision: 1 },
    sqft:    { minQty: 1,    step: 1,    precision: 0 },
    sqm:     { minQty: 1,    step: 1,    precision: 2 },
  };


  function Category({ id, name, slug, displayOrder = 0, icon = null, parentId = null, keywords = [], createdAt, updatedAt }) {
    return {
      id, name, slug, displayOrder, icon, parentId, keywords,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }


  function Brand({ id, name, slug, country = null, website = null, contactEmail = null, contactPhone = null, createdAt, updatedAt }) {
    return {
      id, name, slug, country, website, contactEmail, contactPhone,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Identity + Selling Unit Engine.
  // Each product defines which units from the central UNITS
  // registry it can be sold in, with per-unit pricing config.
  //
  // DEPRECATED fields (kept for backward compat, will move to Inventory/Supplier):
  //   purchasePrice → will come from Purchase/InventoryBatch chain
  //   currentStock  → will live in Inventory (Inventory owns stock)
  //   minStock      → will live in Inventory.minimumStock
  //   supplier      → will be linked through Supplier → Purchase chain

  function Product({ id, name, slug, description = '', brandId = null, categoryId = null, subCategoryId = null, keywords = [], barcode = null, sellingMethod = 'piece', allowedUnits = [], defaultSellingUnit = null, variantDimensions = [], currentVariant = null, isActive = true, purchasePrice = null, sellingPrice = null, gst = null, minStock = null, currentStock = null, supplier = null, rack = null, row = null, col = null, variantType = null, brand = null, subCat = null, createdAt, updatedAt }) {
    // Ensure at least one allowedUnit; fallback to defaultSellingUnit or 'piece'
    if (!allowedUnits.length) {
      const def = defaultSellingUnit || 'piece';
      const defaults = UNIT_DEFAULTS[def] || UNIT_DEFAULTS.piece;
      allowedUnits = [{
        unitId: def,
        price: sellingPrice || 0,
        minQty: defaults.minQty,
        step: defaults.step,
        precision: defaults.precision,
        isDefault: true
      }];
    }
    // Ensure exactly one isDefault
    const hasDefault = allowedUnits.some(u => u.isDefault);
    if (!hasDefault && allowedUnits.length > 0) {
      allowedUnits[0].isDefault = true;
    }

    return {
      id, name, slug, description, brandId, categoryId, subCategoryId, keywords, barcode,
      sellingMethod,
      allowedUnits,
      defaultSellingUnit: defaultSellingUnit || (allowedUnits[0] ? allowedUnits[0].unitId : 'piece'),
      variantDimensions,
      currentVariant,
      isActive,
      purchasePrice,
      sellingPrice: sellingPrice != null ? sellingPrice : (allowedUnits[0] ? allowedUnits[0].price : 0),
      gst, minStock, currentStock, supplier,
      rack, row, col,
      variantType, brand, subCat,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }


  function ProductVariant({ id, productId, attributes = {}, sku = null, barcode = null, sellingPrice = 0, costPrice = null, isActive = true, createdAt, updatedAt }) {
    return {
      id, productId,
      attributes,      // { diameter: "1/2", material: "PVC" }
      sku,
      barcode,
      sellingPrice,
      costPrice,
      isActive,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }


  function SellingUnit({ id, productId, unit, label, factor = 1, isDefault = false, isActive = true, createdAt }) {
    return {
      id, productId, unit, label, factor, isDefault, isActive,
      createdAt: createdAt || Timestamp()
    };
  }


  function Location({ id, name, type = 'rack', zone = null, metadata = {}, isActive = true, createdAt }) {
    return {
      id, name, type, zone, metadata, isActive,
      createdAt: createdAt || Timestamp()
    };
  }


  function ProductLocation({ id, productId, variantId = null, locationId, position = {}, isPrimary = false, notes = '', createdAt }) {
    return {
      id, productId, variantId, locationId,
      position: { row: null, col: null, bin: null, ...position },
      isPrimary,
      notes,
      createdAt: createdAt || Timestamp()
    };
  }

  // Inventory owns stock. Products never own stock.
  // One Inventory record per product (+ optional variant + location).
  // averageCost is derived from batches — weighted average of remaining stock.
  //
  // Inventory Status (calculated, not stored):
  //   IN_STOCK     — currentStock > minimumStock
  //   LOW_STOCK    — currentStock <= minimumStock and currentStock > 0
  //   OUT_OF_STOCK — currentStock = 0
  //   OVERSTOCK    — currentStock > maximumStock (if maximumStock set)

  function Inventory({ id, storeId, productId, variantId = null, locationId = null, currentStock = 0, reservedStock = 0, availableStock = 0, damagedStock = 0, minimumStock = 0, maximumStock = null, reorderLevel = null, averageCost = null, avgCostPrice = null, lastCountedAt = null, lastMovementAt = null, createdAt, updatedAt }) {
    // Derive available from current - reserved
    const derived = currentStock - Math.max(0, reservedStock);
    return {
      id, storeId, productId, variantId, locationId,
      currentStock,
      reservedStock,
      availableStock: availableStock || Math.max(0, derived),
      damagedStock,
      minimumStock,
      maximumStock,
      reorderLevel,
      averageCost: averageCost || avgCostPrice || null,
      avgCostPrice: avgCostPrice || null, // legacy compat
      lastCountedAt,
      lastMovementAt,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Each batch remembers its purchase cost.
  // One product can have many batches at different costs.
  // This enables FIFO, Average Cost, or Manual Cost without redesign.
  //
  // Example:
  //   Batch A: 100 Pipes @ ₹150 — remaining: 40
  //   Batch B: 100 Pipes @ ₹170 — remaining: 100
  //   Inventory knows: 40 @ ₹150 + 100 @ ₹170

  function InventoryBatch({ id, productId, variantId = null, supplierId = null, purchaseId = null, purchaseItemId = null, batchNumber = null, quantityReceived = 0, remainingQty = 0, costPrice = 0, unit = 'piece', receivedAt = null, expiryDate = null, locationId = null, status = 'active', createdAt, updatedAt }) {
    return {
      id, productId, variantId, supplierId,
      purchaseId, purchaseItemId, batchNumber,
      quantityReceived,
      remainingQty: remainingQty || quantityReceived,
      costPrice,
      unit,
      receivedAt: receivedAt || Timestamp(),
      expiryDate,
      locationId,
      status,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Architecture: Supplier → Purchase → PurchaseItem → InventoryBatch → Product
  // Represents one purchase transaction from one supplier.
  // Purchase Items are separate records (not embedded).

  function Purchase({ id, purchaseNumber = null, supplierId, status = 'draft', purchaseDate, expectedDeliveryDate = null, receivedDate = null, subtotal = 0, discountAmount = 0, taxAmount = 0, shippingAmount = 0, otherCharges = 0, grandTotal = 0, notes = '', createdBy = null, approvedBy = null, approvedAt = null, createdAt, updatedAt }) {
    return {
      id,
      purchaseNumber,
      supplierId,
      status: status || 'draft',
      purchaseDate: purchaseDate || Timestamp(),
      expectedDeliveryDate,
      receivedDate,
      subtotal,
      discountAmount,
      taxAmount,
      shippingAmount,
      otherCharges,
      grandTotal,
      notes,
      createdBy,
      approvedBy,
      approvedAt,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Each Purchase Item represents one product line within a Purchase.
  // Purchase Items are stored independently and linked to parent Purchase.
  // Architecture: Purchase → PurchaseItem → InventoryBatch → Product

  function PurchaseItem({ id, purchaseId, productId, variantId = null, description = '', orderedQuantity = 0, receivedQuantity = 0, remainingQuantity = 0, unitCost = 0, discountAmount = 0, taxAmount = 0, lineTotal = 0, notes = '', createdAt, updatedAt }) {
    return {
      id, purchaseId, productId, variantId,
      description,
      orderedQuantity,
      receivedQuantity,
      remainingQuantity: remainingQuantity || orderedQuantity,
      unitCost,
      discountAmount,
      taxAmount,
      lineTotal,
      notes,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Architecture: Supplier → Purchase → InventoryBatch → Product
  // One product can have many suppliers (with different purchase prices).
  // Never store supplier inside Product permanently.
  // DORMANT — implementation waits until Supplier module begins.

  function Supplier({ id, name, contactPerson = null, phone = null, email = null, address = {}, gstNumber = null, paymentTerms = null, isActive = true, isPreferred = false, createdAt, updatedAt }) {
    return {
      id, name, contactPerson, phone, email, address, gstNumber, paymentTerms, isActive, isPreferred,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }


  function Customer({ id, name, phone = null, email = null, type = 'walk_in', address = {}, totalOrders = 0, totalSpent = 0, notes = '', isActive = true, createdAt, updatedAt }) {
    return {
      id, name, phone, email, type,
      address, totalOrders, totalSpent, notes, isActive,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ADR-002: identity-only. Roles are NEVER stored here — they live
  // per store in StoreMembership. This factory documents the canonical
  // identity shape and is exercised by the harness; production Firestore
  // 'users' documents are built from AuthService profiles
  // ({ id, role, displayName }) during Phase 17 migration / Phase 21
  // reconciliation.

  function User({ id, email, name, phone = null, emailVerified = false, isActive = true, createdAt, updatedAt }) {
    return {
      id, email, name, phone, emailVerified, isActive,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ADR-001/ADR-002: storeId is immutable; code is the
  // human-readable PPP-XXXX identifier (ADR-001 §6). primaryOwnerUid
  // points to the exactly-one primary Owner membership (ADR-001 §5).
  // Implemented layout (Phase 17/21): flat top-level 'stores'
  // collection, document keyed by storeId (the ADR's nested
  // stores/{storeId}/... tree applies to data ownership, not the
  // Firestore identity collection layout).

  function Store({ id, code, name = 'My Hardware Store', primaryOwnerUid = null, currency = 'INR', currencySymbol = '\u20B9', status = 'active', createdAt, updatedAt }) {
    return {
      id, code, name, primaryOwnerUid, currency, currencySymbol, status,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ADR-001 §4: a user's role is per-store, never global.
  // Implemented layout (Phase 17/21): flat top-level 'memberships'
  // collection, document keyed by the composite id
  // `storeId + '__' + uid` (see MembershipService._id). Exactly one
  // Owner per store is enforced by the service layer
  // (last-owner protection), not by this shape.

  function StoreMembership({ id, storeId, uid, role = 'staff', invitedBy = null, invitedAt = null, isActive = true, createdAt, updatedAt }) {
    return {
      id, storeId, uid, role, invitedBy, invitedAt, isActive,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ADR-001 §4: staff/admin join a store by invitation, not by global
  // profile edits. Implemented layout (Phase 17/21): flat top-level
  // 'invitations' collection, document keyed by the token.
  // token is a high-entropy secret generated by the service layer.
  // Invitees accept with a role of ADMIN or STAFF only
  // (OWNER is never assigned via invitation).

  const INVITATION_STATUS = {
    PENDING:  'pending',
    ACCEPTED: 'accepted',
    REVOKED:  'revoked',
    EXPIRED:  'expired'
  };

  function Invitation({ token, storeId, email, role = 'staff', status = 'pending', expiresAt, createdBy = null, acceptedBy = null, acceptedAt = null, revokedBy = null, revokedAt = null, createdAt, updatedAt }) {
    return {
      token, storeId, email, role, status,
      expiresAt: expiresAt || null,
      createdBy,
      acceptedBy,
      acceptedAt,
      revokedBy,
      revokedAt,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Phase 10: verification state is stored separately from
  // authentication in a top-level collection keyed by a high-
  // entropy token. Lifecycle: pending -> verified | expired;
  // 'unverified' is the derived default when no record exists.

  const VERIFICATION_STATUS = {
    UNVERIFIED: 'unverified',
    PENDING:    'pending',
    VERIFIED:   'verified',
    EXPIRED:    'expired'
  };

  function EmailVerification({ token, email, uid = null, status = 'pending', expiresAt, requestedBy = null, lastSentAt = null, verifiedAt = null, createdAt, updatedAt }) {
    return {
      token, email, uid, status,
      expiresAt: expiresAt || null,
      requestedBy,
      lastSentAt: lastSentAt || null,
      verifiedAt,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Phase 11: phone verification state is stored separately from
  // authentication in a top-level collection keyed by the phone
  // number (one active record per phone). Lifecycle: pending ->
  // verified | expired; 'unverified' is the derived default when no
  // record exists. The OTP + attempt counters live in the record.

  const PHONE_VERIFICATION_STATUS = {
    UNVERIFIED: 'unverified',
    PENDING:    'pending',
    VERIFIED:   'verified',
    EXPIRED:    'expired'
  };

  function PhoneVerification({ phone, uid = null, otp, status = 'pending', expiresAt, requestedBy = null, lastSentAt = null, attemptsUsed = 0, maxAttempts = null, verifiedAt = null, createdAt, updatedAt }) {
    return {
      phone, uid, otp, status,
      expiresAt: expiresAt || null,
      requestedBy,
      lastSentAt: lastSentAt || null,
      attemptsUsed,
      maxAttempts,
      verifiedAt,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Phase 12: recovery state is stored separately from authentication
  // in a top-level collection keyed by a high-entropy token. Requests
  // require a verified email / phone (verified via the Phase 10/11
  // services) and are dispatched through EmailService / SMSService.
  // Lifecycle: pending -> completed | expired | revoked.

  const RECOVERY_STATUS = {
    PENDING:    'pending',
    COMPLETED:  'completed',
    EXPIRED:    'expired',
    REVOKED:    'revoked'
  };

  function AccountRecovery({ token, type, target, uid = null, status = 'pending', expiresAt, requestedBy = null, lastSentAt = null, completedAt = null, revokedAt = null, createdAt, updatedAt }) {
    return {
      token, type, target, uid, status,
      expiresAt: expiresAt || null,
      requestedBy,
      lastSentAt: lastSentAt || null,
      completedAt,
      revokedAt,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }


  function StoreSettings({ id, storeId, name = 'My Hardware Store', currency = 'INR', currencySymbol = '\u20B9', dateFormat = 'DD/MM/YYYY', refPrefix = '', refStartNumber = 1, lowStockThreshold = 10, negativeStockAllowed = false, createdAt, updatedAt }) {
    return {
      id, storeId, name, currency, currencySymbol, dateFormat,
      refPrefix, refStartNumber,
      lowStockThreshold, negativeStockAllowed,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Stores the selected unit and computed price at time of add.
  // Pricing is calculated by ProductService, not the UI.
  // Future: returnedQty/returnReason support Return orders.

  function OrderItem({ productId, variantId = null, name, sku = null, locationId = null, rack = null, row = null, col = null, qty = 1, unit = 'piece', unitLabel = 'Piece', defaultUnit = 'piece', defaultUnitLabel = 'Piece', unitPrice = 0, totalPrice = 0, variant = null, variantLabel = '', grade = null, returnedQty = null, returnReason = null }) {
    return {
      productId, variantId, name, sku,
      locationId, rack, row, col,
      qty, unit, unitLabel, defaultUnit, defaultUnitLabel, unitPrice, totalPrice,
      variant, variantLabel, grade,
      returnedQty, returnReason
    };
  }

  // AI never edits data directly. AI only recommends.
  // Flow: AI → Suggestion → User Approves → Execute
  // Each suggestion captures: what changed, why, confidence.

  const SUGGESTION_TYPES = {
    PRODUCT_EDIT:    'product_edit',
    PRICE_CHANGE:    'price_change',
    STOCK_ADJUST:    'stock_adjust',
    NEW_PRODUCT:     'new_product',
    KEYWORD_ADD:     'keyword_add',
    VARIANT_UPDATE:  'variant_update',
  };

  const SUGGESTION_STATUS = {
    PENDING:  'pending',
    APPROVED: 'approved',
    REJECTED: 'rejected',
    EXPIRED:  'expired',
    EXECUTED: 'executed',
  };

  function Suggestion({ id, type, entityType = 'product', entityId = null, currentData = null, suggestedData = null, reason = '', confidence = 0, status = 'pending', reviewedBy = null, reviewedAt = null, executedAt = null, createdAt, updatedAt }) {
    return {
      id, type, entityType, entityId,
      currentData,
      suggestedData,
      reason,
      confidence,           // 0.0 — 1.0
      status,
      reviewedBy,
      reviewedAt,
      executedAt,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Every important action creates a log entry.
  // Reports will later read these logs.
  // AI never writes directly — AI creates Suggestion, user approves, then audit log records it.

  const AUDIT_ACTIONS = {
    SALE:              'sale',
    PURCHASE:          'purchase',
    STOCK_MOVEMENT:    'stock_movement',
    PRICE_CHANGE:      'price_change',
    ORDER_STATUS:      'order_status',
    USER_ACTION:       'user_action',
    PRODUCT_CREATED:   'product_created',
    PRODUCT_UPDATED:   'product_updated',
    PRODUCT_DELETED:   'product_deleted',
    PRODUCT_RESTORED:  'product_restored',
    CATEGORY_CREATED:  'category_created',
    CATEGORY_UPDATED:  'category_updated',
    CATEGORY_DELETED:  'category_deleted',
    CATEGORY_RESTORED: 'category_restored',
    CATEGORY_ACTIVATED:  'category_activated',
    CATEGORY_DEACTIVATED:'category_deactivated',
    SUGGESTION_APPROVE:'suggestion_approve',
    SUGGESTION_REJECT: 'suggestion_reject',
  };

  function AuditLog({ id, action, entityType = null, entityId = null, userId = null, before = null, after = null, metadata = {}, createdAt }) {
    return {
      id, action, entityType, entityId, userId,
      before,               // snapshot before change
      after,                // snapshot after change
      metadata,             // extra context (product name, order ref, etc.)
      createdAt: createdAt || Timestamp()
    };
  }

  // One row per product. Updated incrementally on order completion.
  // Storage bounded by catalog size, not order volume.
  // Powers sortProductsByPriority with O(1) per product lookup.

  function ProductStats({ id, productId, orderCount = 0, totalQtyOrdered = 0, lastOrderedAt = null, recencyScore = 0, coOccurrence = {}, createdAt, updatedAt }) {
    return {
      id, productId,
      orderCount,
      totalQtyOrdered,
      lastOrderedAt,
      recencyScore,           // EMA — decayed lazily at read time
      coOccurrence,           // { otherProductId: count }, capped to top 10
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // Centralized Purchase Status constants.
  // Reused by future Purchase modules.

  const PURCHASE_STATUS = {
    DRAFT: 'draft',
    PENDING: 'pending',
    APPROVED: 'approved',
    ORDERED: 'ordered',
    PARTIALLY_RECEIVED: 'partially_received',
    RECEIVED: 'received',
    CANCELLED: 'cancelled'
  };

  return {
    Category,
    Brand,
    Product,
    ProductVariant,
    SellingUnit,
    Location,
    ProductLocation,
    Inventory,
    InventoryBatch,
    Purchase,
    PurchaseItem,
    Supplier,
    Customer,
    User,
    Store,
    StoreMembership,
    Invitation,
    INVITATION_STATUS,
    EmailVerification,
    VERIFICATION_STATUS,
    PhoneVerification,
    PHONE_VERIFICATION_STATUS,
    AccountRecovery,
    RECOVERY_STATUS,
    StoreSettings,
    OrderItem,
    Suggestion,
    SUGGESTION_TYPES,
    SUGGESTION_STATUS,
    AuditLog,
    AUDIT_ACTIONS,
    ProductStats,

    // Measurement System
    UNITS,
    MEASUREMENT_TYPES,
    UNIT_DEFAULTS,

    // Purchase Status
    PURCHASE_STATUS,

    // Enums for reference
    ORDER_STATUS: ['pending', 'picking', 'completed', 'cancelled'],
    USER_ROLES: ['admin', 'staff', 'manager', 'picker', 'cashier'],
    STORE_ROLES: ['owner', 'admin', 'staff'],
    CUSTOMER_TYPES: ['walk_in', 'regular', 'contractor'],
    LOCATION_TYPES: ['rack', 'shelf', 'floor_zone', 'warehouse', 'bin'],
  };
})();
