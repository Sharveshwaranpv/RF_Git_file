// ============================================================
//  AISERVICE.JS  —  AI Integration Service (DORMANT)
//
//  PHILOSOPHY:
//    AI never edits data directly. AI only recommends.
//    Flow: AI → Suggestion → User Approves → Execute
//
//  PROVIDER:
//    Abstracted behind _callProvider(). Will support:
//    - Local open-source LLM (future)
//    - Remote API (future)
//    - Mock/stub (current — returns no suggestions)
//
//  USAGE:
//    When AI is enabled, services call AIService.suggest()
//    instead of modifying data directly. The suggestion appears
//    in a review queue. User approves → execute. User rejects → discard.
// ============================================================

const AIService = (function () {
  let _provider = null;
  let _config = {};
  let _enabled = false;

  // ── CONFIGURATION ──────────────────────────────────────

  function configure(provider, options) {
    _provider = provider;  // 'local' | 'remote' | null
    _config = options || {};
    _enabled = !!provider;
  }

  function isEnabled() {
    return _enabled;
  }

  // ── CORE: SUGGEST (AI never edits, only recommends) ────
  // Returns an array of Suggestion objects for the user to review.

  function suggest(type, entityData, context) {
    if (!_enabled) return [];

    // Future: call _callProvider() with context
    // For now, return empty — no AI provider configured
    return [];
  }

  // ── SUGGESTION MANAGEMENT ──────────────────────────────

  function createSuggestion(type, entityId, currentData, suggestedData, reason, confidence) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    const s = Schema.Suggestion({
      id: 'sug_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9),
      type: type,
      entityType: 'product',
      entityId: entityId,
      currentData: currentData,
      suggestedData: suggestedData,
      reason: reason || '',
      confidence: confidence || 0,
      status: Schema.SUGGESTION_STATUS.PENDING
    });

    DBAdapter.write('suggestions', s.id, s);
    return s;
  }

  function getSuggestion(id) {
    return DBAdapter.read('suggestions', id);
  }

  function getSuggestions(filters) {
    filters = filters || {};
    const where = [];
    if (filters.status) {
      where.push(['status', '==', filters.status]);
    }
    if (filters.type) {
      where.push(['type', '==', filters.type]);
    }
    return DBAdapter.query('suggestions', {
      where: where,
      orderBy: ['createdAt', 'desc']
    });
  }

  function getPendingSuggestions() {
    return getSuggestions({ status: Schema.SUGGESTION_STATUS.PENDING });
  }

  // ── APPROVE / REJECT ──────────────────────────────────
  // Approve: execute the suggested change, then mark as executed.
  // Reject: mark as rejected, discard.

  function approveSuggestion(id, userId) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    const s = getSuggestion(id);
    if (!s || s.status !== Schema.SUGGESTION_STATUS.PENDING) return null;

    // Execute the change via the appropriate service
    const executed = _executeSuggestion(s);
    if (!executed) return null;

    // Mark as executed
    const updated = DBAdapter.write('suggestions', id, {
      ...s,
      status: Schema.SUGGESTION_STATUS.EXECUTED,
      reviewedBy: userId || null,
      reviewedAt: new Date().toISOString(),
      executedAt: new Date().toISOString()
    });

    return updated;
  }

  function rejectSuggestion(id, userId, reason) {
    if (typeof AuthService !== 'undefined' && !AuthService.canWrite()) return null;
    const s = getSuggestion(id);
    if (!s || s.status !== Schema.SUGGESTION_STATUS.PENDING) return null;

    return DBAdapter.write('suggestions', id, {
      ...s,
      status: Schema.SUGGESTION_STATUS.REJECTED,
      reviewedBy: userId || null,
      reviewedAt: new Date().toISOString()
    });
  }

  // ── INTERNAL: EXECUTE ──────────────────────────────────
  // Applies the suggested change to the actual entity.
  // Each suggestion type has its own execution logic.

  function _executeSuggestion(suggestion) {
    switch (suggestion.type) {
      case Schema.SUGGESTION_TYPES.PRICE_CHANGE:
        return ProductService.updateUnitPrice(
          suggestion.entityId,
          suggestion.suggestedData.unitId,
          suggestion.suggestedData.newPrice
        );

      case Schema.SUGGESTION_TYPES.PRODUCT_EDIT:
        // Future: update product fields
        return false;

      case Schema.SUGGESTION_TYPES.KEYWORD_ADD:
        // Future: add keywords to product
        return false;

      default:
        return false;
    }
  }

  // ── PROVIDER ABSTRACTION ──────────────────────────────
  // Future: swap this for local open-source LLM or remote API.

  function _callProvider(prompt) {
    // Stub — no AI provider configured
    return { suggestions: [] };
  }

  // ── PUBLIC API ────────────────────────────────────────
  return {
    configure,
    isEnabled,
    suggest,
    createSuggestion,
    getSuggestion,
    getSuggestions,
    getPendingSuggestions,
    approveSuggestion,
    rejectSuggestion,
  };
})();
