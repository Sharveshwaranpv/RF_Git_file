// ============================================================
//  DATABASE.JS  —  Product Database (Backend)
//  This file is the "backend". In production, replace this
//  with Firebase Firestore or any real database.
//  Users never see or interact with this file directly.
// ============================================================

const PRODUCT_DATABASE = [
  // ── FITTINGS ────────────────────────────────────────────
  { id:1,  name:"PVC Elbow 1/2\"",         cat:"Fittings",   rack:"A", row:1, col:"A", kw:["elbow","pvc","fitting","bend"] },
  { id:2,  name:"PVC Elbow 3/4\"",         cat:"Fittings",   rack:"A", row:1, col:"B", kw:["elbow","pvc","fitting","bend"] },
  { id:3,  name:"PVC Elbow 1\"",           cat:"Fittings",   rack:"A", row:1, col:"C", kw:["elbow","pvc","fitting","bend"] },
  { id:4,  name:"PVC Elbow 1.5\"",         cat:"Fittings",   rack:"A", row:1, col:"D", kw:["elbow","pvc","fitting","bend"] },
  { id:5,  name:"PVC Elbow 2\"",           cat:"Fittings",   rack:"A", row:1, col:"E", kw:["elbow","pvc","fitting","bend"] },
  { id:6,  name:"UPVC Elbow 1/2\"",        cat:"Fittings",   rack:"A", row:2, col:"A", kw:["elbow","upvc","fitting","bend"] },
  { id:7,  name:"UPVC Elbow 3/4\"",        cat:"Fittings",   rack:"A", row:2, col:"B", kw:["elbow","upvc","fitting","bend"] },
  { id:8,  name:"UPVC Elbow 1\"",          cat:"Fittings",   rack:"A", row:2, col:"C", kw:["elbow","upvc","fitting","bend"] },
  { id:9,  name:"PVC Tee 1/2\"",           cat:"Fittings",   rack:"A", row:3, col:"A", kw:["tee","pvc","fitting","t joint"] },
  { id:10, name:"PVC Tee 3/4\"",           cat:"Fittings",   rack:"A", row:3, col:"B", kw:["tee","pvc","fitting","t joint"] },
  { id:11, name:"PVC Tee 1\"",             cat:"Fittings",   rack:"A", row:3, col:"C", kw:["tee","pvc","fitting","t joint"] },
  { id:12, name:"PVC Coupling 1/2\"",      cat:"Fittings",   rack:"A", row:4, col:"A", kw:["coupling","pvc","fitting","joiner","connector"] },
  { id:13, name:"PVC Coupling 3/4\"",      cat:"Fittings",   rack:"A", row:4, col:"B", kw:["coupling","pvc","fitting","joiner"] },
  { id:14, name:"PVC Coupling 1\"",        cat:"Fittings",   rack:"A", row:4, col:"C", kw:["coupling","pvc","fitting","joiner"] },
  { id:15, name:"Ball Valve 1/2\"",        cat:"Fittings",   rack:"A", row:5, col:"A", kw:["valve","ball valve","tap","stop cock","shutoff"] },
  { id:16, name:"Ball Valve 3/4\"",        cat:"Fittings",   rack:"A", row:5, col:"B", kw:["valve","ball valve","tap","stop cock"] },
  { id:17, name:"Ball Valve 1\"",          cat:"Fittings",   rack:"A", row:5, col:"C", kw:["valve","ball valve","tap","stop cock"] },
  { id:18, name:"MTA 1/2\"",              cat:"Fittings",   rack:"B", row:1, col:"A", kw:["mta","male thread","male adapter","fitting"] },
  { id:19, name:"MTA 3/4\"",              cat:"Fittings",   rack:"B", row:1, col:"B", kw:["mta","male thread","male adapter","fitting"] },
  { id:20, name:"FTA 1/2\"",              cat:"Fittings",   rack:"B", row:1, col:"C", kw:["fta","female thread","female adapter","fitting"] },
  { id:21, name:"CPVC Pipe 1/2\" x 3m",   cat:"Fittings",   rack:"B", row:2, col:"A", kw:["cpvc","hot water pipe","cpvc pipe"] },
  { id:22, name:"CPVC Elbow 1/2\"",        cat:"Fittings",   rack:"B", row:2, col:"B", kw:["cpvc elbow","cpvc fitting","hot water elbow"] },
  { id:23, name:"CPVC Tee 1/2\"",          cat:"Fittings",   rack:"B", row:2, col:"C", kw:["cpvc tee","cpvc fitting","hot water tee"] },
  { id:24, name:"Teflon Tape",             cat:"Fittings",   rack:"B", row:3, col:"A", kw:["teflon tape","thread tape","plumber tape","ptfe","white tape"] },
  { id:25, name:"Pipe Sealant 50ml",       cat:"Fittings",   rack:"B", row:3, col:"B", kw:["pipe sealant","thread sealant","loctite","sealant","pipe thread"] },
  { id:26, name:"GI Pipe 1/2\" x 6m",      cat:"Fittings",   rack:"Pipe Zone T2", row:null, col:null, kw:["gi pipe","galvanised","iron pipe","water pipe","gi"] },
  { id:27, name:"GI Pipe 3/4\" x 6m",      cat:"Fittings",   rack:"Pipe Zone T2", row:null, col:null, kw:["gi pipe","galvanised","iron pipe","water pipe"] },
  { id:28, name:"PVC Pipe 1/2\" x 3m",     cat:"Fittings",   rack:"Pipe Zone T3", row:null, col:null, kw:["pvc pipe","plumbing pipe","water pipe","pvc"] },
  { id:29, name:"PVC Pipe 3/4\" x 3m",     cat:"Fittings",   rack:"Pipe Zone T3", row:null, col:null, kw:["pvc pipe","plumbing pipe","water pipe"] },

  // ── PAINT ───────────────────────────────────────────────
  { id:30, name:"Asian Paints Interior 1L",  cat:"Paint", rack:"C", row:1, col:"A", kw:["asian","paint","interior","emulsion","asian paints"] },
  { id:31, name:"Asian Paints Interior 10L", cat:"Paint", rack:"C", row:1, col:"B", kw:["asian","paint","interior","emulsion","asian paints"] },
  { id:32, name:"Asian Paints Interior 20L", cat:"Paint", rack:"Floor Zone P1", row:null, col:null, kw:["asian","paint","interior","emulsion","large"] },
  { id:33, name:"Birla Opus Interior 1L",     cat:"Paint", rack:"C", row:2, col:"A", kw:["birla","opus","paint","interior","birla opus"] },
  { id:34, name:"Birla Opus Interior 10L",    cat:"Paint", rack:"C", row:2, col:"B", kw:["birla","opus","paint","interior","birla opus"] },
  { id:35, name:"Nerolac Primer 1L",          cat:"Paint", rack:"C", row:3, col:"A", kw:["nerolac","primer","paint","undercoat","basecoat"] },
  { id:36, name:"Nerolac Primer 4L",          cat:"Paint", rack:"C", row:3, col:"B", kw:["nerolac","primer","paint","undercoat"] },
  { id:37, name:"Thinner Synthetic",          cat:"Paint", rack:"C", row:4, col:"A", kw:["thinner","thurbend oil","turpentine","paint thinner","diluter","solvent"] },
  { id:38, name:"Thinner NC",                 cat:"Paint", rack:"C", row:4, col:"B", kw:["thinner","nc thinner","thurbend oil","lacquer thinner","solvent"] },
  { id:39, name:"Wall Putty 40kg",            cat:"Paint", rack:"Floor Zone P2", row:null, col:null, kw:["putty","wall putty","white cement","surface preparation","plaster"] },

  // ── ELECTRICAL ──────────────────────────────────────────
  { id:40, name:"Anchor Switch 6A",          cat:"Electrical", rack:"D", row:1, col:"A", kw:["anchor","switch","6a","modular","wall switch"] },
  { id:41, name:"Anchor Switch 16A",         cat:"Electrical", rack:"D", row:1, col:"B", kw:["anchor","switch","16a","modular"] },
  { id:42, name:"GM Switch 6A",              cat:"Electrical", rack:"D", row:2, col:"A", kw:["gm","switch","modular","6a","wall switch"] },
  { id:43, name:"LED Bulb 7W",               cat:"Electrical", rack:"D", row:1, col:"C", kw:["bulb","led","light bulb","7 watt","lamp"] },
  { id:44, name:"LED Bulb 12W",              cat:"Electrical", rack:"D", row:1, col:"D", kw:["bulb","led","light","12 watt","lamp"] },
  { id:45, name:"Tube Light 20W",            cat:"Electrical", rack:"D", row:1, col:"E", kw:["tube light","fluorescent","batten light","tube lamp"] },
  { id:46, name:"Havells MCB 6A",            cat:"Electrical", rack:"D", row:3, col:"A", kw:["havells","mcb","circuit breaker","6a","fuse","trip switch"] },
  { id:47, name:"Havells MCB 16A",           cat:"Electrical", rack:"D", row:3, col:"B", kw:["havells","mcb","circuit breaker","16a","fuse"] },
  { id:48, name:"Havells MCB 32A",           cat:"Electrical", rack:"D", row:3, col:"C", kw:["havells","mcb","circuit breaker","32a","fuse"] },
  { id:49, name:"PVC Junction Box 4\"",      cat:"Electrical", rack:"D", row:3, col:"D", kw:["junction box","switch box","electrical box","pvc box"] },
  { id:50, name:"Finolex Wire 1.5mm 90m",    cat:"Electrical", rack:"D", row:4, col:"A", kw:["finolex","wire","cable","1.5mm","house wire"] },
  { id:51, name:"Finolex Wire 2.5mm 90m",    cat:"Electrical", rack:"D", row:4, col:"B", kw:["finolex","wire","cable","2.5mm","house wire"] },
  { id:52, name:"Polycab Wire 1.5mm 90m",    cat:"Electrical", rack:"D", row:5, col:"A", kw:["polycab","wire","cable","1.5mm","house wire"] },
  { id:53, name:"Water Level Indicator",     cat:"Electrical", rack:"D", row:4, col:"C", kw:["water level","tank indicator","water sensor","sump indicator"] },
  { id:54, name:"Exhaust Fan 6\"",           cat:"Electrical", rack:"D", row:2, col:"C", kw:["exhaust fan","bathroom fan","ventilation fan","vent fan"] },
  { id:55, name:"Exhaust Fan 9\"",           cat:"Electrical", rack:"D", row:2, col:"D", kw:["exhaust fan","ventilation","fan","9 inch fan"] },
  { id:56, name:"Insulation Tape Black",     cat:"Electrical", rack:"D", row:5, col:"C", kw:["insulation tape","wire tape","electrical tape","pvc tape","black tape"] },
  { id:57, name:"Insulation Tape Red",       cat:"Electrical", rack:"D", row:5, col:"D", kw:["insulation tape","wire tape","electrical tape","pvc tape","red tape"] },
  { id:58, name:"Wire Connector 2-port",     cat:"Electrical", rack:"D", row:5, col:"E", kw:["connector","wire nut","joiner","wago","wire joiner"] },
  { id:59, name:"Cable Tie 200mm (100pcs)",  cat:"Electrical", rack:"D", row:5, col:"B", kw:["cable tie","zip tie","nylon tie","wire tie","cable organiser"] },
  { id:60, name:"Conduit Pipe 1\" White 3m", cat:"Electrical", rack:"Pipe Zone T1", row:null, col:null, kw:["conduit","pipe","pvc conduit","electrical pipe","wiring pipe"] },
  { id:61, name:"Submersible Pump 0.5HP",    cat:"Electrical", rack:"Floor Zone P3", row:null, col:null, kw:["pump","submersible","water pump","motor","borewell pump"] },

  // ── TAPS ────────────────────────────────────────────────
  { id:62, name:"Single Tap 1/2\"",    cat:"Taps", rack:"F", row:1, col:"A", kw:["tap","bib cock","water tap","faucet"] },
  { id:63, name:"Single Tap 3/4\"",    cat:"Taps", rack:"F", row:1, col:"B", kw:["tap","bib cock","water tap","faucet"] },
  { id:64, name:"Pillar Cock 1/2\"",   cat:"Taps", rack:"F", row:2, col:"A", kw:["pillar cock","tap","basin tap","sink tap","faucet"] },
  { id:65, name:"Pillar Cock 3/4\"",   cat:"Taps", rack:"F", row:2, col:"B", kw:["pillar cock","tap","basin tap","faucet"] },
  { id:66, name:"Angle Valve 1/2\"",   cat:"Taps", rack:"F", row:3, col:"A", kw:["angle valve","isolator valve","stop valve","under sink valve"] },
  { id:67, name:"Shower Head Set",     cat:"Taps", rack:"F", row:4, col:"A", kw:["shower","shower head","bathroom shower","hand shower"] },

  // ── WELDING ─────────────────────────────────────────────
  { id:68, name:"Welding Rod 2.5mm (1kg)",      cat:"Welding", rack:"G", row:1, col:"A", kw:["welding rod","electrode","arc welding","stick welding"] },
  { id:69, name:"Welding Rod 3.2mm (1kg)",      cat:"Welding", rack:"G", row:1, col:"B", kw:["welding rod","electrode","arc welding"] },
  { id:70, name:"Welding Wire MIG 0.8mm",       cat:"Welding", rack:"G", row:2, col:"A", kw:["mig wire","welding wire","co2 welding","mig welding"] },
  { id:71, name:"Welding Glasses",              cat:"Welding", rack:"G", row:3, col:"A", kw:["welding glasses","eye protector","black glasses","specs","safety glasses","goggles","eye protection"] },
  { id:72, name:"Welding Gloves",               cat:"Welding", rack:"G", row:3, col:"B", kw:["welding gloves","gloves","safety gloves","protective gloves"] },
  { id:73, name:"Grinding Disc 4\" (10pcs)",    cat:"Welding", rack:"G", row:4, col:"A", kw:["grinding disc","angle grinder disc","grinder wheel","metal grinding"] },
  { id:74, name:"Cutting Disc 4\" (10pcs)",     cat:"Welding", rack:"G", row:4, col:"B", kw:["cutting disc","metal cutting","angle grinder","chop saw disc"] },

  // ── HARDWARE ────────────────────────────────────────────
  { id:75, name:"Iron Nails 1\"",               cat:"Hardware", rack:"E", row:1, col:"A", kw:["nails","iron nails","aani","nail","common nail"] },
  { id:76, name:"Iron Nails 2\"",               cat:"Hardware", rack:"E", row:1, col:"B", kw:["nails","iron nails","aani","nail"] },
  { id:77, name:"Iron Nails 3\"",               cat:"Hardware", rack:"E", row:1, col:"C", kw:["nails","iron nails","aani","nail"] },
  { id:78, name:"Screw M4x20 SS",               cat:"Hardware", rack:"E", row:2, col:"A", kw:["screw","ss screw","bolt","stainless screw"] },
  { id:79, name:"Screw M6x30 SS",               cat:"Hardware", rack:"E", row:2, col:"B", kw:["screw","ss screw","bolt","stainless screw"] },
  { id:80, name:"Drill Bit Set 13pc",            cat:"Hardware", rack:"E", row:2, col:"C", kw:["drill bit","drill","hss bit","masonry bit","drill set"] },
  { id:81, name:"Masonry Drill Bit 8mm",         cat:"Hardware", rack:"E", row:2, col:"D", kw:["masonry drill","drill bit","concrete drill","wall drill"] },
  { id:82, name:"Anchor Bolt M8",               cat:"Hardware", rack:"E", row:3, col:"A", kw:["anchor bolt","chemical anchor","masonry bolt","expansion bolt"] },
  { id:83, name:"Sand Paper 80 Grit",            cat:"Hardware", rack:"E", row:3, col:"C", kw:["sand paper","sandpaper","abrasive","sanding","coarse grit"] },
  { id:84, name:"Sand Paper 120 Grit",           cat:"Hardware", rack:"E", row:3, col:"D", kw:["sand paper","sandpaper","abrasive","fine grit","smooth"] },
  { id:85, name:"Hammer 500g",                   cat:"Hardware", rack:"E", row:4, col:"A", kw:["hammer","tool","claw hammer","nail hammer"] },
  { id:86, name:"Measuring Tape 5m",             cat:"Hardware", rack:"E", row:4, col:"B", kw:["tape measure","measuring tape","tape","measure"] },
  { id:87, name:"Hacksaw Blade",                 cat:"Hardware", rack:"E", row:4, col:"C", kw:["hacksaw","blade","cutting blade","metal saw"] },
  { id:88, name:"Plier 8\"",                     cat:"Hardware", rack:"E", row:5, col:"A", kw:["plier","tool","hand tool","combination plier"] },
  { id:89, name:"Screwdriver Flat",              cat:"Hardware", rack:"E", row:5, col:"B", kw:["screwdriver","flat head","tool","flat tip"] },
  { id:90, name:"Screwdriver Phillips",          cat:"Hardware", rack:"E", row:5, col:"C", kw:["screwdriver","phillips","crosshead","tool","star head"] },
  { id:91, name:"Safety Helmet",                 cat:"Hardware", rack:"H", row:3, col:"A", kw:["helmet","safety helmet","hard hat","head protection"] },
  { id:92, name:"Safety Shoes Size 7",           cat:"Hardware", rack:"H", row:3, col:"B", kw:["safety shoes","boots","protective footwear","steel toe"] },
  { id:93, name:"Safety Shoes Size 8",           cat:"Hardware", rack:"H", row:3, col:"C", kw:["safety shoes","boots","steel toe","protective footwear"] },
  { id:94, name:"Cement Bonding Agent 1L",       cat:"Hardware", rack:"H", row:1, col:"A", kw:["bonding agent","primer","construction chemical","tile bonding","adhesive primer"] },
  { id:95, name:"Tile Adhesive 20kg",            cat:"Hardware", rack:"H", row:1, col:"B", kw:["tile adhesive","tile glue","construction","tile","ceramic adhesive"] },
  { id:96, name:"Waterproofing Compound 1kg",    cat:"Hardware", rack:"H", row:2, col:"A", kw:["waterproofing","leakage","sealer","roof waterproofing","dampproofing"] },
  { id:97, name:"Epoxy Adhesive 50ml",           cat:"Hardware", rack:"H", row:2, col:"B", kw:["epoxy","adhesive","glue","araldite","two component","two part adhesive"] },
  { id:98, name:"M-Seal 100g",                   cat:"Hardware", rack:"H", row:2, col:"C", kw:["m seal","epoxy putty","m-seal","pipe repair","leak fix","crack filler"] },
  { id:99, name:"Silicone Sealant Transparent",  cat:"Hardware", rack:"H", row:2, col:"D", kw:["silicone","sealant","glass sealant","waterproof sealant","clear sealant"] },
  { id:100,name:"Silicone Sealant White",        cat:"Hardware", rack:"H", row:2, col:"E", kw:["silicone","sealant","white sealant","bath sealant","sanitary sealant"] },
];

// ── SEARCH ENGINE ──────────────────────────────────────────
// Simulates what a backend API /search?q=... endpoint would do.
// In production: replace with fetch() call to your Firebase function.

function db_search(query, category) {
  const q = (query || "").trim().toLowerCase();
  let results = [...PRODUCT_DATABASE];

  // Filter by category
  if (category && category !== "All") {
    results = results.filter(p => p.cat === category);
  }

  // Filter by query
  if (q) {
    results = results.filter(p => {
      const haystack = p.name.toLowerCase() + " " + p.kw.join(" ").toLowerCase() + " " + p.cat.toLowerCase();
      return haystack.includes(q) || p.kw.some(k => k.includes(q));
    });
  }

  return results;
}

function db_getProduct(id) {
  return PRODUCT_DATABASE.find(p => p.id === id) || null;
}

function db_getCategories() {
  const cats = [...new Set(PRODUCT_DATABASE.map(p => p.cat))].sort();
  return ["All", ...cats];
}

// ── SCHEMA-COMPLIANT ACCESSORS (Phase 1) ──────────────────
// These functions bridge the temporary flat database to the new
// service layer. When products migrate to Firebase, these will
// be replaced by ProductService calls.
//
// DO NOT USE THESE DIRECTLY IN NEW CODE.
// Use ProductService instead.

function db_getAllProductsSchema() {
  return ProductService.getAllProducts();
}

function db_getProductSchema(id) {
  return ProductService.getProduct(id);
}

function db_searchSchema(query, categoryId) {
  return ProductService.searchProducts(query, categoryId);
}

function db_getCategoriesSchema() {
  return ProductService.getCategories();
}

function db_getBrandsSchema() {
  return ProductService.getBrands();
}
