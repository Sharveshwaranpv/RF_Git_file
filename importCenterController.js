/**
 * Import Center UI Controller
 *
 * Coordinates the full visual/interactive Import Center workflow:
 * 1. Shows checklist progress screen during analysis
 * 2. Renders Validation Summary modal with aggregate metrics
 * 3. Handles collapsible Review Queue Workspace modal
 * 4. Navigates and transitions back/forward based on user input
 * 5. Calls ImportPipelineService and returns completion results
 *
 * Decouples DOM presentation loops entirely from app.js.
 */
var ImportCenterController = (function () {
  'use strict';

  var delay = function (ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  };

  /**
   * Toggles collapsible content panel display and rotation icon state.
   */
  function toggleWorkspaceGroup(header) {
    var content = header.nextElementSibling;
    var icon = header.querySelector('.toggle-icon');
    if (content.style.display === 'none' || content.style.display === '') {
      content.style.display = 'block';
      if (icon) icon.style.transform = 'rotate(180deg)';
    } else {
      content.style.display = 'none';
      if (icon) icon.style.transform = 'rotate(0deg)';
    }
  }

  // Bind to window so index.html click handlers resolve correctly
  if (typeof window !== 'undefined') {
    window._toggleWorkspaceGroup = toggleWorkspaceGroup;
  }

  /**
   * Renders pending review items inside the collapsible workspace panel.
   */
  function renderReviewWorkspace(analysis) {
    var container = document.getElementById('reviewWorkspaceGroups');
    if (!container) return;

    var items = ReviewQueueService.generateReviewItemsFromAnalysis(analysis);

    var groupsData = [
      { type: 'Duplicate', title: 'Duplicate Products', items: items.filter(function (i) { return i.reviewType === 'Duplicate'; }) },
      { type: 'Existing Product Conflict', title: 'Existing Products', items: items.filter(function (i) { return i.reviewType === 'Existing Product Conflict'; }) },
      { type: 'Similar Product', title: 'Possible Typos', items: items.filter(function (i) { return i.reviewType === 'Similar Product'; }) },
      { type: 'Incomplete Product', title: 'Missing Required Fields', items: items.filter(function (i) { return i.reviewType === 'Incomplete Product'; }) },
      { type: 'Data Type Error', title: 'Data Type Errors', items: items.filter(function (i) { return i.reviewType === 'Data Type Error'; }) }
    ];

    container.innerHTML = groupsData.map(function (group) {
      if (group.items.length === 0) return '';

      var itemsHtml = group.items.map(function (item) {
        return `<div style="border:1px solid var(--border-light); border-radius:6px; padding:12px; background:var(--surface); font-size:12px; line-height:1.5; margin-bottom:8px;">
          <div style="font-weight:600; color:var(--text); margin-bottom:6px;">Product: ${item.productName}</div>
          <div style="display:grid; grid-template-columns: 100px 1fr; gap:8px;">
            <span style="color:var(--text-3); font-weight:500;">Imported Value</span>
            <span style="color:var(--text); word-break:break-all;">${item.importedValue}</span>
            
            <span style="color:var(--text-3); font-weight:500;">Detected Issue</span>
            <span style="color:var(--text);">${item.issue}</span>
            
            <span style="color:var(--text-3); font-weight:500;">Suggestion</span>
            <span style="color:var(--blue); font-weight:500;">${item.suggestion}</span>
          </div>
        </div>`;
      }).join('');

      return `<div class="collapsible-group" style="border:1px solid var(--border-md); border-radius:8px; overflow:hidden; background:var(--bg); margin-bottom:12px;">
        <div class="collapsible-header" onclick="window._toggleWorkspaceGroup(this)" style="display:flex; align-items:center; justify-content:space-between; padding:12px 16px; background:var(--surface); cursor:pointer; user-select:none; font-weight:600; font-size:13px; color:var(--text);">
          <span>${group.title} (${group.items.length})</span>
          <i class="ti ti-chevron-down toggle-icon" style="transition:transform 0.2s;"></i>
        </div>
        <div class="collapsible-content" style="display:none; border-top:1px solid var(--border-light); padding:16px; flex-direction:column; max-height:300px; overflow-y:auto;">
          ${itemsHtml}
        </div>
      </div>`;
    }).join('');
  }

  /**
   * Run the full visual/interactive Import Center workflow.
   *
   * @param {Object} opts
   * @param {Object} opts.worksheet     — SheetJS worksheet object
   * @param {string} opts.sheetName     — Selected sheet name
   * @param {string} opts.fileName      — Imported file name
   *
   * @returns {Promise<Object|null>} Import results or null if cancelled
   */
  async function startImport(opts) {
    var worksheet = opts.worksheet;
    var sheetName = opts.sheetName;
    var fileName = opts.fileName;

    // Show the analysis modal
    var modal = document.getElementById('importAnalysisModal');
    if (modal) {
      modal.style.display = 'flex';
      modal.classList.add('open');
    }

    var steps = ImportPipelineService.STAGES;

    // Build the checklist UI dynamically
    var checklistContainer = document.getElementById('importAnalysisChecklist');
    if (checklistContainer) {
      checklistContainer.innerHTML = steps.map(function (step) {
        return `<div id="check_${step.key}" style="display:flex; align-items:center; gap:8px; opacity:0.5; transition: opacity 0.2s ease;">
          <i class="ti ti-circle" style="color:var(--text-3); font-size:14px;"></i>
          <span>${step.label}</span>
        </div>`;
      }).join('');
    }

    var pBar = document.getElementById('importAnalysisProgressBar');
    if (pBar) pBar.style.width = '0%';

    var statusText = document.getElementById('importAnalysisStatus');
    if (statusText) statusText.textContent = 'Preparing import...';

    var completedCount = 0;
    var onProgress = function (stageKey, status) {
      var step = steps.find(function (s) { return s.key === stageKey; });
      if (!step) return;

      var el = document.getElementById('check_' + step.key);
      if (!el) return;

      if (status === 'running') {
        el.style.opacity = '1';
        el.innerHTML = `<i class="ti ti-loader-quarter-2 spin-anim" style="color:var(--blue); font-size:14px; display:inline-block;"></i> <span style="font-weight:600; color:var(--text);">${step.label}</span>`;
        if (statusText) statusText.textContent = `${step.label}...`;
      } else if (status === 'completed') {
        el.innerHTML = `<i class="ti ti-circle-check-filled" style="color:#10b981; font-size:14px;"></i> <span style="color:var(--text-2); font-weight:500;">${step.label}</span>`;
        completedCount++;
        if (pBar) {
          pBar.style.width = `${Math.round((completedCount / steps.length) * 100)}%`;
        }
      } else if (status === 'failed') {
        el.innerHTML = `<i class="ti ti-circle-x-filled" style="color:var(--danger); font-size:14px;"></i> <span style="font-weight:600; color:var(--danger);">${step.label}</span>`;
        if (statusText) statusText.textContent = `${step.label} failed.`;
      }
    };

    var analysis;
    try {
      // Phase 1: Run pre-commit analysis and detection stages
      analysis = await ImportPipelineService.analyze({
        worksheet: worksheet,
        sheetName: sheetName,
        fileName: fileName,
        onProgress: onProgress
      });

      if (!analysis.success) {
        // Pause briefly so the user can see which stage failed
        await delay(800);
        if (modal) {
          modal.style.display = 'none';
          modal.classList.remove('open');
        }
        return analysis; // Return failed result to app.js
      }
    } catch (err) {
      if (modal) {
        modal.style.display = 'none';
        modal.classList.remove('open');
      }
      throw err;
    }

    // Hide analysis modal and prepare Validation Summary
    if (modal) {
      modal.style.display = 'none';
      modal.classList.remove('open');
    }

    // Calculate aggregates
    var dataset = analysis.dataset || [];
    var readyCount = dataset.filter(function (r) { return r.classification === 'READY_TO_IMPORT'; }).length;
    var incompleteCount = dataset.filter(function (r) { return r.classification === 'INCOMPLETE_PRODUCT'; }).length;
    var duplicateCount = analysis.duplicateResult ? (analysis.duplicateResult.totalDuplicateRows || 0) : 0;
    var existingCount = analysis.conflictResult ? (analysis.conflictResult.conflicts.length || 0) : 0;
    var typosCount = analysis.similarityResult ? (analysis.similarityResult.groups.length || 0) : 0;
    var skippedCount = analysis.stats ? ((analysis.stats.skippedRows || 0) + (analysis.stats.errorRows || 0)) : 0;
    var warningsCount = 0; // Baseline warnings (if applicable)

    // Populate Validation Summary modal fields
    document.getElementById('summary_readyCount').textContent = readyCount + (readyCount === 1 ? ' Product' : ' Products');
    document.getElementById('summary_incompleteCount').textContent = incompleteCount;
    document.getElementById('summary_duplicateCount').textContent = duplicateCount;
    document.getElementById('summary_existingCount').textContent = existingCount;
    document.getElementById('summary_typosCount').textContent = typosCount;
    document.getElementById('summary_skippedCount').textContent = skippedCount;
    document.getElementById('summary_warningsCount').textContent = warningsCount;

    var totalIssues = duplicateCount + existingCount + typosCount + incompleteCount + skippedCount;
    var btnReview = document.getElementById('btnReviewIssues');
    if (btnReview) {
      btnReview.style.display = totalIssues > 0 ? 'inline-block' : 'none';
    }

    var summaryModal = document.getElementById('importValidationSummaryModal');

    var userAction = null;
    while (true) {
      // Show Validation Summary modal
      if (summaryModal) {
        summaryModal.style.display = 'flex';
        summaryModal.classList.add('open');
      }

      var choice = await new Promise(function (resolve) {
        var btnConfirm = document.getElementById('btnConfirmImport');
        var btnCancel = document.getElementById('btnCancelImport');
        var btnReviewIssues = document.getElementById('btnReviewIssues');

        var onConfirm = function () { cleanup(); resolve('confirm'); };
        var onCancel = function () { cleanup(); resolve('cancel'); };
        var onReview = function () { cleanup(); resolve('review'); };
        var cleanup = function () {
          btnConfirm.removeEventListener('click', onConfirm);
          btnCancel.removeEventListener('click', onCancel);
          if (btnReviewIssues) btnReviewIssues.removeEventListener('click', onReview);
        };

        btnConfirm.addEventListener('click', onConfirm);
        btnCancel.addEventListener('click', onCancel);
        if (btnReviewIssues) btnReviewIssues.addEventListener('click', onReview);
      });

      if (summaryModal) {
        summaryModal.style.display = 'none';
        summaryModal.classList.remove('open');
      }

      if (choice === 'confirm') {
        userAction = 'confirm';
        break;
      } else if (choice === 'cancel') {
        userAction = 'cancel';
        break;
      } else if (choice === 'review') {
        // Render and open Review Queue Workspace modal
        renderReviewWorkspace(analysis);

        var workspaceModal = document.getElementById('importReviewQueueWorkspaceModal');
        if (workspaceModal) {
          workspaceModal.style.display = 'flex';
          workspaceModal.classList.add('open');
        }

        var workspaceChoice = await new Promise(function (resolve) {
          var btnBack = document.getElementById('btnWorkspaceBack');
          var btnCancelW = document.getElementById('btnWorkspaceCancel');
          var btnImportAnyway = document.getElementById('btnWorkspaceImportAnyway');

          var onBack = function () { cleanup(); resolve('back'); };
          var onCancelW = function () { cleanup(); resolve('cancel'); };
          var onImport = function () { cleanup(); resolve('confirm'); };
          var cleanup = function () {
            if (btnBack) btnBack.removeEventListener('click', onBack);
            if (btnCancelW) btnCancelW.removeEventListener('click', onCancelW);
            if (btnImportAnyway) btnImportAnyway.removeEventListener('click', onImport);
          };

          if (btnBack) btnBack.addEventListener('click', onBack);
          if (btnCancelW) btnCancelW.addEventListener('click', onCancelW);
          if (btnImportAnyway) btnImportAnyway.addEventListener('click', onImport);
        });

        if (workspaceModal) {
          workspaceModal.style.display = 'none';
          workspaceModal.classList.remove('open');
        }

        if (workspaceChoice === 'confirm') {
          userAction = 'confirm';
          break;
        } else if (workspaceChoice === 'cancel') {
          userAction = 'cancel';
          break;
        } else if (workspaceChoice === 'back') {
          continue;
        }
      }
    }

    if (userAction === 'cancel') {
      return null; // Return null representing cancellation
    }

    // User confirmed: Show the analysis modal again to trace final stages
    if (modal) {
      modal.style.display = 'flex';
      modal.classList.add('open');
    }

    var result;
    try {
      // Phase 2: Run commit and finalize stages
      result = await ImportPipelineService.commit(analysis, {
        onProgress: onProgress
      });
    } finally {
      if (modal) {
        await delay(200);
        modal.style.display = 'none';
        modal.classList.remove('open');
      }
    }

    return result;
  }

  return {
    startImport: startImport
  };
})();
