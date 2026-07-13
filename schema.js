// ============================================================
//  SCHEMA.JS  —  Document Schemas & Type Definitions (Phase 1)
//  Single source of truth for all document shapes.
//  Factory functions create schema-compliant objects.
//  No runtime validation yet — serves as contract + documentation.
//  Future: add runtime validators, Firestore converters.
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
 *   ├── users/{userId}
 *   └── settings/{settingId}
 */

const Schema = (function () {
  // ── Shared Primitives ─────────────────────────────────────

  const Timestamp = () => new Date();

  // ── Category ──────────────────────────────────────────────

  function Category({ id, name, slug, displayOrder = 0, icon = null, parentId = null, keywords = [], createdAt, updatedAt }) {
    return {
      id, name, slug, displayOrder, icon, parentId, keywords,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ── Brand ─────────────────────────────────────────────────

  function Brand({ id, name, slug, country = null, website = null, contactEmail = null, contactPhone = null, createdAt, updatedAt }) {
    return {
      id, name, slug, country, website, contactEmail, contactPhone,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ── Product ───────────────────────────────────────────────
  // Identity only. No stock, no purchase price, no sales history.

  function Product({ id, name, slug, description = '', brandId = null, categoryId = null, keywords = [], barcode = null, allowedUnits = [], sellingMethod = 'piece', variantSchema = [], isActive = true, createdAt, updatedAt, ...extra }) {
    return {
      id, name, slug, description, brandId, categoryId, keywords, barcode,
      allowedUnits,
      sellingMethod,
      variantSchema,
      isActive,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp(),
      ...extra
    };
  }

  // ── Product Variant ───────────────────────────────────────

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

  // ── Selling Unit ──────────────────────────────────────────

  function SellingUnit({ id, productId, unit, label, factor = 1, isDefault = false, isActive = true, createdAt }) {
    return {
      id, productId, unit, label, factor, isDefault, isActive,
      createdAt: createdAt || Timestamp()
    };
  }

  // ── Location ──────────────────────────────────────────────

  function Location({ id, name, type = 'rack', zone = null, metadata = {}, isActive = true, createdAt }) {
    return {
      id, name, type, zone, metadata, isActive,
      createdAt: createdAt || Timestamp()
    };
  }

  // ── Product Location (Junction) ─────────────────────────

  function ProductLocation({ id, productId, variantId = null, locationId, position = {}, isPrimary = false, notes = '', createdAt }) {
    return {
      id, productId, variantId, locationId,
      position: { row: null, col: null, bin: null, ...position },
      isPrimary,
      notes,
      createdAt: createdAt || Timestamp()
    };
  }

  // ── Inventory (DORMANT) ───────────────────────────────────

  function Inventory({ id, storeId, productId, variantId = null, locationId = null, currentStock = 0, reservedStock = 0, availableStock = 0, avgCostPrice = null, lastCountedAt = null, lastMovementAt = null, createdAt, updatedAt }) {
    return {
      id, storeId, productId, variantId, locationId,
      currentStock,
      reservedStock,
      availableStock,
      avgCostPrice,
      lastCountedAt,
      lastMovementAt,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ── Purchase (DORMANT) ────────────────────────────────────

  function Purchase({ id, storeId, supplierId, invoiceNumber = null, purchaseDate, status = 'draft', totalAmount = 0, totalItems = 0, notes = '', createdBy = null, createdAt, updatedAt }) {
    return {
      id, storeId, supplierId, invoiceNumber,
      purchaseDate: purchaseDate || Timestamp(),
      status,
      totalAmount,
      totalItems,
      notes,
      createdBy,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ── Purchase Item (DORMANT) ───────────────────────────────

  function PurchaseItem({ id, purchaseId, productId, variantId = null, quantity = 0, unit = 'piece', unitPrice = 0, totalPrice = 0, batchNumber = null, expiryDate = null, receivedQuantity = 0, receivedAt = null, createdAt }) {
    return {
      id, purchaseId, productId, variantId,
      quantity, unit, unitPrice, totalPrice,
      batchNumber, expiryDate,
      receivedQuantity,
      receivedAt,
      createdAt: createdAt || Timestamp()
    };
  }

  // ── Supplier (DORMANT) ────────────────────────────────────

  function Supplier({ id, name, contactPerson = null, phone = null, email = null, address = {}, gstNumber = null, paymentTerms = null, isActive = true, createdAt, updatedAt }) {
    return {
      id, name, contactPerson, phone, email, address, gstNumber, paymentTerms, isActive,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ── Customer (DORMANT) ──────────────────────────────────────

  function Customer({ id, name, phone = null, email = null, type = 'walk_in', address = {}, totalOrders = 0, totalSpent = 0, notes = '', isActive = true, createdAt, updatedAt }) {
    return {
      id, name, phone, email, type,
      address, totalOrders, totalSpent, notes, isActive,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ── User (DORMANT) ────────────────────────────────────────

  function User({ id, email, name, role = 'picker', storeId = null, permissions = [], isActive = true, createdAt, updatedAt }) {
    return {
      id, email, name, role, storeId, permissions, isActive,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ── Store Settings ────────────────────────────────────────

  function StoreSettings({ id, storeId, name = 'My Hardware Store', currency = 'INR', currencySymbol = '\u20B9', dateFormat = 'DD/MM/YYYY', refPrefix = '', refStartNumber = 1, lowStockThreshold = 10, negativeStockAllowed = false, createdAt, updatedAt }) {
    return {
      id, storeId, name, currency, currencySymbol, dateFormat,
      refPrefix, refStartNumber,
      lowStockThreshold, negativeStockAllowed,
      createdAt: createdAt || Timestamp(),
      updatedAt: updatedAt || Timestamp()
    };
  }

  // ── Order Item ────────────────────────────────────────────

  function OrderItem({ productId, variantId = null, name, sku = null, locationId = null, rack = null, row = null, col = null, qty = 1, unit = 'piece', grade = null, unitPrice = null, totalPrice = null }) {
    return {
      productId, variantId, name, sku,
      locationId, rack, row, col,
      qty, unit, grade, unitPrice, totalPrice
    };
  }

  const UNITS = {
    piece:    { id: 'piece',    label: 'Piece',    type: 'count', symbol: 'pc' },
    gram:     { id: 'gram',     label: 'Gram',      type: 'weight', symbol: 'g' },
    kilogram: { id: 'kilogram', label: 'Kilogram',  type: 'weight', symbol: 'kg' },
    meter:    { id: 'meter',    label: 'Meter',     type: 'length', symbol: 'm' },
    foot:     { id: 'foot',     label: 'Foot',      type: 'length', symbol: 'ft' },
    coil:     { id: 'coil',     label: 'Coil',      type: 'count',  symbol: 'coil' },
    ml:       { id: 'ml',       label: 'Millilitre', type: 'volume', symbol: 'ml' },
    liter:    { id: 'liter',    label: 'Litre',     type: 'volume', symbol: 'L' },
    can:      { id: 'can',      label: 'Can',       type: 'count',  symbol: 'can' },
    bottle:   { id: 'bottle',   label: 'Bottle',    type: 'count',  symbol: 'bot' },
    roll:     { id: 'roll',     label: 'Roll',      type: 'count',  symbol: 'roll' },
    sheet:    { id: 'sheet',    label: 'Sheet',     type: 'count',  symbol: 'sheet' },
    pack:     { id: 'pack',     label: 'Pack',      type: 'count',  symbol: 'pack' },
    box:      { id: 'box',      label: 'Box',       type: 'count',  symbol: 'box' },
    tube:     { id: 'tube',     label: 'Tube',      type: 'count',  symbol: 'tube' },
    set:      { id: 'set',      label: 'Set',       type: 'count',  symbol: 'set' },
    pair:     { id: 'pair',     label: 'Pair',      type: 'count',  symbol: 'pair' },
    bundle:   { id: 'bundle',   label: 'Bundle',    type: 'count',  symbol: 'bundle' }
  };

  // ── PUBLIC API ────────────────────────────────────────────
  return {
    Category,
    Brand,
    Product,
    ProductVariant,
    SellingUnit,
    Location,
    ProductLocation,
    Inventory,
    Purchase,
    PurchaseItem,
    Supplier,
    Customer,
    User,
    StoreSettings,
    OrderItem,
    UNITS,

    // Enums for reference
    PURCHASE_STATUS: ['draft', 'ordered', 'received', 'cancelled'],
    ORDER_STATUS: ['pending', 'picking', 'completed', 'cancelled'],
    USER_ROLES: ['admin', 'manager', 'picker', 'cashier'],
    CUSTOMER_TYPES: ['walk_in', 'regular', 'contractor'],
    LOCATION_TYPES: ['rack', 'shelf', 'floor_zone', 'warehouse', 'bin'],
  };
})();
