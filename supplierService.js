// ============================================================
//  SUPPLIERSERVICE.JS  —  Supplier CRUD Service
//  Supplier represents a supplier record.
//
//  This service is the single gateway for Supplier data.
// ============================================================

const SupplierService = (function () {
  'use strict';

  var COLLECTION = 'suppliers';

  function _generateId() {
    return 'sup_' + Math.random().toString(36).substr(2, 9);
  }

  function createSupplier(data) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    if (!data || !data.name) {
      return null;
    }

    var supplier = Schema.Supplier({
      id: data.id || _generateId(),
      name: data.name,
      contactPerson: data.contactPerson || null,
      phone: data.phone || null,
      email: data.email || null,
      address: data.address || {},
      gstNumber: data.gstNumber || null,
      paymentTerms: data.paymentTerms || null,
      isActive: data.isActive !== undefined ? data.isActive : true,
      isPreferred: data.isPreferred !== undefined ? data.isPreferred : false,
      createdAt: data.createdAt || null,
      updatedAt: data.updatedAt || null
    });

    DBAdapter.write(COLLECTION, supplier.id, supplier);
    return supplier;
  }

  function getSupplier(supplierId) {
    if (!supplierId) return null;
    var results = DBAdapter.query(COLLECTION, {
      where: [['id', '==', supplierId]]
    });
    return results[0] || null;
  }

  function updateSupplier(supplierId, data) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    var supplier = getSupplier(supplierId);
    if (!supplier) return null;

    var updated = {
      ...supplier,
      ...data,
      updatedAt: new Date().toISOString()
    };

    DBAdapter.write(COLLECTION, supplierId, updated);
    return updated;
  }

  function deleteSupplier(supplierId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return false;
    var supplier = getSupplier(supplierId);
    if (!supplier) return false;

    DBAdapter.remove(COLLECTION, supplierId);
    return true;
  }

  function supplierExists(supplierId) {
    return getSupplier(supplierId) !== null;
  }

  function getAll() {
    return DBAdapter.query(COLLECTION, {}) || [];
  }

  return {
    createSupplier: createSupplier,
    getSupplier: getSupplier,
    updateSupplier: updateSupplier,
    deleteSupplier: deleteSupplier,
    supplierExists: supplierExists,
    getAll: getAll
  };
})();
