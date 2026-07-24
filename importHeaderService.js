// ============================================================
//  IMPORTHEADERSERVICE.JS  —  Workbook Header Detection Service
// ============================================================

const ImportHeaderService = (function() {
  
  // Normalization logic: ignore case, spaces, underscores, and hyphens
  function normalizeHeader(header) {
    if (header === null || header === undefined) return '';
    let s = String(header).toLowerCase();
    s = s.replace(/[_-]/g, ' '); // Replace underscores/hyphens with spaces
    s = s.trim().replace(/\s+/g, ''); // Remove all spaces
    return s;
  }

  // Scans worksheet rows from start to find the first non-empty row index
  function detectHeaderRow(worksheet) {
    if (!worksheet || !worksheet['!ref']) return -1;
    
    var range;
    try {
      range = XLSX.utils.decode_range(worksheet['!ref']);
    } catch (e) {
      console.error('Failed to decode worksheet range:', e);
      return -1;
    }

    for (var r = range.s.r; r <= range.e.r; r++) {
      var hasData = false;
      for (var c = range.s.c; c <= range.e.c; c++) {
        var cellRef = XLSX.utils.encode_cell({ r: r, c: c });
        var cell = worksheet[cellRef];
        if (cell && cell.v !== undefined && cell.v !== null && String(cell.v).trim() !== '') {
          hasData = true;
          break;
        }
      }
      if (hasData) {
        return r;
      }
    }
    return -1;
  }

  // Extracts raw and normalized headers, flagging unnamed or duplicate entries
  function extractHeaders(worksheet, headerRowIndex) {
    if (!worksheet || headerRowIndex < 0) return [];
    
    var range;
    try {
      range = XLSX.utils.decode_range(worksheet['!ref']);
    } catch (e) {
      console.error('Failed to decode worksheet range in extract:', e);
      return [];
    }

    var headers = [];

    for (var c = range.s.c; c <= range.e.c; c++) {
      var cellRef = XLSX.utils.encode_cell({ r: headerRowIndex, c: c });
      var cell = worksheet[cellRef];
      var rawVal = (cell && cell.v !== undefined && cell.v !== null) ? String(cell.v).trim() : '';
      
      var isUnnamed = rawVal === '';
      var name = isUnnamed ? 'Unnamed Column' : rawVal;
      
      headers.push({
        index: c,
        cellRef: cellRef,
        rawName: name,
        normalizedName: isUnnamed ? '' : normalizeHeader(rawVal),
        isUnnamed: isUnnamed,
        isDuplicate: false
      });
    }

    // Detect duplicate headers
    var seenNormalized = {};
    headers.forEach(h => {
      if (h.isUnnamed) return;
      var norm = h.normalizedName;
      if (seenNormalized[norm] !== undefined) {
        h.isDuplicate = true;
        seenNormalized[norm].isDuplicate = true;
      } else {
        seenNormalized[norm] = h;
      }
    });

    return headers;
  }

  return {
    normalizeHeader: normalizeHeader,
    detectHeaderRow: detectHeaderRow,
    extractHeaders: extractHeaders
  };

})();
