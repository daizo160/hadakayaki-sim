/**
 * 日本刀裸焼き物理・冶金シミュレーションエンジン
 * Coupled 2D Longitudinal + 2D Cross-Section Thermo-Metallurgical-Mechanical Solver
 *
 * Physics modeled:
 * 1. Nukiyama Boiling Curve (Film/Leidenfrost -> Transition -> Nucleate -> Convection)
 *    with bare-steel vapor stability vs porous clay disruption, medium (water/brine/oil/polymer),
 *    bath temperature (湯加減), agitation, and oxide scale effects.
 * 2. Transient heat conduction with temperature-dependent k(T), cp(T), and transformation latent heat.
 * 3. Fe-C CCT Phase Transformation Kinetics (Scheil additivity + JMAK for Pearlite/Troostite & Bainite,
 *    Koistinen-Marburger athermal Martensite) with laminated steel carbon profiles (丸鍛え/甲伏せ/三枚/本三枚).
 * 4. Euler-Bernoulli thermo-elasto-plastic beam mechanics for Sori (逆反り -> 正反り evolution),
 *    residual stress distribution, and Hagire (刃切れ) fracture risk.
 */

export const QUENCH_MEDIA = {
  water: {
    id: 'water',
    name: '水（水道水・井戸水）',
    tSat: 100,
    hFilmBase: 460,
    hChfBase: 17500,
    hConvBase: 650,
    tLeidenfrostBare: 500,
    tLeidenfrostClay: 685,
    tChf: 265,
    vaporStability: 1.0,
    color: [0.10, 0.24, 0.34],
  },
  brine: {
    id: 'brine',
    name: '塩水（10% NaCl）',
    tSat: 103,
    hFilmBase: 920,
    hChfBase: 24500,
    hConvBase: 820,
    tLeidenfrostBare: 670,
    tLeidenfrostClay: 760,
    tChf: 290,
    vaporStability: 0.35,
    color: [0.12, 0.29, 0.36],
  },
  oil: {
    id: 'oil',
    name: '油（菜種油・焼入油）',
    tSat: 290,
    hFilmBase: 320,
    hChfBase: 3800,
    hConvBase: 320,
    tLeidenfrostBare: 560,
    tLeidenfrostClay: 600,
    tChf: 410,
    vaporStability: 0.85,
    color: [0.28, 0.20, 0.08],
  },
  polymer: {
    id: 'polymer',
    name: 'ポリマー焼入液（PAG 10%）',
    tSat: 100,
    hFilmBase: 400,
    hChfBase: 10500,
    hConvBase: 550,
    tLeidenfrostBare: 470,
    tLeidenfrostClay: 580,
    tChf: 250,
    vaporStability: 1.15,
    color: [0.16, 0.26, 0.30],
  },
};

export const SURFACE_STATES = {
  pure_bare: {
    id: 'pure_bare',
    name: '純裸（磨き・極薄酸化膜）',
    tLShift: -25,
    filmFactor: 0.88,
    clayResistance: 0.0,
  },
  oxide_scale: {
    id: 'oxide_scale',
    name: '通常裸焼き（黒皮・酸化膜あり）',
    tLShift: +20,
    filmFactor: 1.05,
    clayResistance: 0.00004,
  },
  thin_slurry: {
    id: 'thin_slurry',
    name: '薄化粧土（0.12mm 泥水掛け）',
    tLShift: +115,
    filmFactor: 1.38,
    clayResistance: 0.00016,
  },
};

export const TSUKURIKOMI = {
  shinogi: { id: 'shinogi', name: '鎬造り（標準日本刀）' },
  hira: { id: 'hira', name: '平造り（脇差・古刀）' },
  shobu: { id: 'shobu', name: '菖蒲造り' },
  kiriha: { id: 'kiriha', name: '切刃造り（上古刀）' },
};

export const STEEL_STRUCTURES = {
  maru: { id: 'maru', name: '丸鍛え（単一鋼）' },
  kobuse: { id: 'kobuse', name: '甲伏せ（皮鉄＋心鉄）' },
  sanmai: { id: 'sanmai', name: '三枚鍛え（刃金＋側鉄）' },
  honsanmai: { id: 'honsanmai', name: '本三枚（刃金＋側鉄＋心鉄）' },
};

export const HARDENABILITY_GRADES = {
  tamahagane: {
    id: 'tamahagane',
    name: '高純度玉鋼（低Mn・浅焼入性）',
    cctScale: 0.85,
    toughnessFactor: 1.08,
  },
  carbon_sk: {
    id: 'carbon_sk',
    name: '標準炭素鋼（SK材相当）',
    cctScale: 1.45,
    toughnessFactor: 0.96,
  },
  low_alloy: {
    id: 'low_alloy',
    name: '高焼入性鋼（Mn/Cr微添加）',
    cctScale: 2.8,
    toughnessFactor: 0.90,
  },
};

export const HAMON_PATTERNS = {
  suguha: { id: 'suguha', name: '直刃（すぐは）' },
  gunome: { id: 'gunome', name: '互の目乱れ（ぐのめ）' },
  choji: { id: 'choji', name: '丁子乱れ（ちょうじ）' },
  hitatsura: { id: 'hitatsura', name: '皆焼（ひたつら）' },
};

export const ENTRY_MODES = {
  edge_first: { id: 'edge_first', name: '刃から水平投入（標準）' },
  tip_first: { id: 'tip_first', name: '切先から斜め投入' },
  spine_first: { id: 'spine_first', name: '棟から投入（実験）' },
};

export const DEFAULT_PARAMS = {
  // Quench & Thermal
  quenchTemp: 815,         // °C (720 - 920)
  edgeTempBias: 25,        // °C hotter at edge than spine (0 - 80)
  medium: 'water',         // water | brine | oil | polymer
  bathTemp: 25,            // °C (5 - 65) 湯加減
  agitation: 0.25,         // 0.0 (still) - 1.0 (strong flow)
  entryMode: 'edge_first', // edge_first | tip_first | spine_first
  entrySpeed: 0.75,        // m/s (0.2 - 1.5)

  // Surface & Clay
  useClay: false,          // false = 裸焼き, true = 土置き
  surfaceState: 'oxide_scale',
  claySpineMm: 2.2,        // mm (0.8 - 3.5)
  clayEdgeMm: 0.22,        // mm (0.08 - 0.6)
  hamonPattern: 'gunome',

  // Blade Geometry (75cm 太刀姿・鎬造り)
  tsukurikomi: 'shinogi',
  lengthCm: 75,            // cm (30 - 90)
  widthMm: 35,             // moto-haba mm (24 - 40) = 3.5 cm
  sakiWidthMm: 24,         // saki-haba mm (16 - 32) = 2.4 cm
  thicknessMm: 7.0,        // moto-kasane mm (5.0 - 9.5)
  sakiThicknessMm: 5.0,    // saki-kasane mm (3.0 - 7.5)
  initialSoriMm: 10.0,     // pre-quench koshi-zori mm (0 - 22)

  // Steel & Metallurgy
  structure: 'kobuse',
  carbonEdge: 0.74,        // wt.% C (0.50 - 1.00)
  carbonCore: 0.25,        // wt.% C (0.15 - 0.45)
  hardenability: 'tamahagane',
};

export const PRESETS = [
  {
    id: 'pure_hadakayaki_water',
    name: '純裸焼き・水焼入れ（太刀・標準玉鋼）',
    desc: '刃長75cm・元幅35mm・先幅24mmの鎬造り太刀を焼刃土なしで25℃の水へ投入。踏ん張り・肉厚差による自然な冷却差で刃文が生まれる一方、強い引張応力と刃切れリスクが発生する。',
    compareMode: false,
    params: {
      ...DEFAULT_PARAMS,
      useClay: false,
      surfaceState: 'oxide_scale',
      quenchTemp: 815,
      edgeTempBias: 25,
      medium: 'water',
      bathTemp: 25,
      agitation: 0.25,
      tsukurikomi: 'shinogi',
      structure: 'kobuse',
      carbonEdge: 0.74,
      carbonCore: 0.25,
      hardenability: 'tamahagane',
    },
  },
  {
    id: 'warm_water_utsuri',
    name: '湯加減裸焼き（45℃温水・映り狙い）',
    desc: '水温を45℃まで上げた湯加減での裸焼き。ライデンフロスト蒸気膜が長引き冷却が穏やかになり、刃切れを抑えつつ地中に映り・深い匂口が現れやすい。',
    compareMode: false,
    params: {
      ...DEFAULT_PARAMS,
      useClay: false,
      surfaceState: 'pure_bare',
      quenchTemp: 805,
      edgeTempBias: 35,
      medium: 'water',
      bathTemp: 45,
      agitation: 0.15,
      tsukurikomi: 'shinogi',
      structure: 'kobuse',
      carbonEdge: 0.72,
      carbonCore: 0.24,
      hardenability: 'tamahagane',
    },
  },
  {
    id: 'brine_extreme',
    name: '塩水裸焼き（極急冷・皆焼/刃切れ検証）',
    desc: '10%塩水で蒸気膜を強制破壊。刀身全体が急冷され皆焼状の広範なマルテンサイト化が起きるが、激しい熱応力で刃切れ危険度が跳ね上がる。',
    compareMode: false,
    params: {
      ...DEFAULT_PARAMS,
      useClay: false,
      surfaceState: 'oxide_scale',
      quenchTemp: 855,
      edgeTempBias: 15,
      medium: 'brine',
      bathTemp: 18,
      agitation: 0.55,
      tsukurikomi: 'shinogi',
      structure: 'maru',
      carbonEdge: 0.82,
      carbonCore: 0.82,
      hardenability: 'carbon_sk',
    },
  },
  {
    id: 'oil_hadakayaki',
    name: '油裸焼き（菜種油・安全焼入れ）',
    desc: '油冷による穏やかな裸焼き。核沸騰ピークが低く刃切れリスクは極小だが、玉鋼では焼入性不足になりやすく反りも小さく留まる。',
    compareMode: false,
    params: {
      ...DEFAULT_PARAMS,
      useClay: false,
      surfaceState: 'oxide_scale',
      quenchTemp: 830,
      edgeTempBias: 20,
      medium: 'oil',
      bathTemp: 35,
      agitation: 0.35,
      tsukurikomi: 'hira',
      structure: 'maru',
      carbonEdge: 0.78,
      carbonCore: 0.78,
      hardenability: 'carbon_sk',
    },
  },
  {
    id: 'ancient_kiriha',
    name: '上古刀・切刃造り裸焼き（化粧土極薄）',
    desc: '奈良〜平安初期に見られる切刃造りに極薄の泥水化粧のみを施した焼入れ。鋭い切刃の肉厚変化が明瞭な直刃を生む。',
    compareMode: false,
    params: {
      ...DEFAULT_PARAMS,
      useClay: false,
      surfaceState: 'thin_slurry',
      quenchTemp: 800,
      edgeTempBias: 30,
      medium: 'water',
      bathTemp: 32,
      agitation: 0.2,
      tsukurikomi: 'kiriha',
      lengthCm: 75,
      widthMm: 35,
      sakiWidthMm: 24,
      thicknessMm: 7.0,
      sakiThicknessMm: 5.0,
      initialSoriMm: 4.0,
      structure: 'kobuse',
      carbonEdge: 0.70,
      carbonCore: 0.22,
      hardenability: 'tamahagane',
    },
  },
  {
    id: 'compare_bare_vs_clay',
    name: '裸焼き vs 土置き 同時比較',
    desc: '同一の太刀（刃長75cm・元幅35mm・先幅24mm）・水温条件で「裸焼き」と「焼刃土あり（土置き）」を同時シミュレーション。蒸気膜崩壊・刃文境界・反り変化の決定的違いを比較。',
    compareMode: true,
    params: {
      ...DEFAULT_PARAMS,
      useClay: false,
      surfaceState: 'oxide_scale',
      quenchTemp: 815,
      edgeTempBias: 20,
      medium: 'water',
      bathTemp: 28,
      agitation: 0.25,
      claySpineMm: 2.4,
      clayEdgeMm: 0.20,
      hamonPattern: 'gunome',
      tsukurikomi: 'shinogi',
      structure: 'kobuse',
      carbonEdge: 0.75,
      carbonCore: 0.25,
      hardenability: 'tamahagane',
    },
  },
];

// ============================================================
// Blade Geometry Helpers (太刀姿・踏ん張り・先幅/先重ね対応)
// ============================================================

/**
 * Longitudinal blade width ratio w(u) where u in [0, 1] (0 = habaki/moto, 1 = kissaki tip).
 * Models authentic Tachi fumbari (踏ん張り: graceful flare near moto tapering to sakiWidthMm at yokote,
 * followed by a refined ko/chu-kissaki fukura curve).
 */
export function bladeWidthRatio(u, params = DEFAULT_PARAMS) {
  const moto = params?.widthMm ?? 35;
  const saki = Math.min(moto * 0.98, Math.max(moto * 0.42, params?.sakiWidthMm ?? 24));
  const sakiRatio = saki / moto;
  const uYokote = 0.90; // Elegant Tachi kissaki (~10% of nagasa)

  if (u <= uYokote) {
    // Authentic fumbari curve (exponent 0.78 gives pronounced graceful taper from wide moto-haba)
    return 1.0 - (1.0 - sakiRatio) * Math.pow(u / uYokote, 0.78);
  }
  const t = (u - uYokote) / (1.0 - uYokote); // 0 -> 1 inside kissaki
  return sakiRatio * Math.pow(Math.max(0.002, 1.0 - Math.pow(t, 1.88) * 0.996), 0.56);
}

/**
 * Longitudinal spine thickness ratio t(u) where u in [0, 1].
 * Tapers smoothly from moto-kasane (7.0mm) to saki-kasane (5.0mm) at yokote, then into kissaki tip.
 */
export function bladeThicknessRatio(u, params = DEFAULT_PARAMS) {
  const moto = params?.thicknessMm ?? 7.0;
  const saki = Math.min(moto * 0.98, Math.max(moto * 0.35, params?.sakiThicknessMm ?? 5.0));
  const sakiRatio = saki / moto;
  const uYokote = 0.90;

  if (u <= uYokote) {
    return 1.0 - (1.0 - sakiRatio) * Math.pow(u / uYokote, 0.90);
  }
  const t = (u - uYokote) / (1.0 - uYokote);
  return sakiRatio * (1.0 - 0.74 * Math.pow(t, 1.28));
}

/**
 * Tachi koshi-zori (腰反り) longitudinal curvature weight: deeper curve in lower blade, gentler near kissaki.
 * Mean value over u in [0, 1] is exactly 1.0.
 */
export function tachiKoshiZoriWeight(u) {
  return 1.42 - 0.84 * u;
}

/**
 * Cross-sectional normalized thickness profile h(v) in [0, 1]
 * where v = 0 is cutting edge (刃先), v = 1 is spine (棟).
 * Returns fraction of local max kasane (thickness).
 */
export function crossSectionThicknessFactor(v, tsukurikomi) {
  const vc = Math.max(0, Math.min(1, v));
  if (tsukurikomi === 'hira') {
    // Triangular / subtle convex hamaguri wedge from sharp edge to thickest spine
    return 0.04 + 0.96 * Math.pow(vc, 0.82);
  }
  if (tsukurikomi === 'shobu') {
    // Smooth convex swelling to ridge near v=0.72, gently tapering to mune
    if (vc < 0.72) {
      return 0.04 + 0.96 * Math.pow(vc / 0.72, 0.75);
    }
    const r = (vc - 0.72) / 0.28;
    return 1.0 - 0.26 * r * r;
  }
  if (tsukurikomi === 'kiriha') {
    // Steep bevel from edge up to v=0.35 (kiriha ridge), then almost flat thick blade body to spine
    if (vc < 0.36) {
      return 0.04 + 0.88 * Math.pow(vc / 0.36, 0.72);
    }
    const r = (vc - 0.36) / 0.64;
    return 0.92 + 0.08 * Math.sin(r * Math.PI * 0.65) - 0.14 * r * r;
  }
  // Default: 'shinogi' (鎬造り)
  // Edge (0) -> convex hamaguri bevel to shinogi ridge (v=0.68, thickness=1.0) -> tapers to mune (v=0.92, 0.72) -> iori-mune bevel to tip
  if (vc < 0.68) {
    return 0.035 + 0.965 * Math.pow(vc / 0.68, 0.78);
  }
  if (vc < 0.93) {
    const r = (vc - 0.68) / 0.25;
    return 1.0 - 0.28 * r;
  }
  const r = (vc - 0.93) / 0.07;
  return 0.72 * (1.0 - 0.45 * r);
}

/**
 * Local clay thickness (mm) at longitudinal fraction u and width fraction v (0=edge, 1=spine)
 */
export function getClayThicknessMm(u, v, params) {
  if (!params.useClay) return 0.0;

  // Determine hamon boundary height vLine(u) based on pattern
  let vLine = 0.28;
  if (params.hamonPattern === 'suguha') {
    vLine = 0.26 + 0.02 * Math.sin(u * Math.PI);
  } else if (params.hamonPattern === 'gunome') {
    vLine = 0.25 + 0.085 * Math.sin(u * Math.PI * 16.0) + 0.03 * Math.cos(u * Math.PI * 7.0);
  } else if (params.hamonPattern === 'choji') {
    const wave = Math.sin(u * Math.PI * 19.0) + 0.55 * Math.sin(u * Math.PI * 38.0 + 0.7);
    vLine = 0.26 + 0.095 * wave;
  } else if (params.hamonPattern === 'hitatsura') {
    // Hitatsura has islands of thin clay even high on the ji (tobiyaki / muneyaki)
    const island = Math.sin(u * Math.PI * 14.0) * Math.sin(v * Math.PI * 3.5);
    if (v > 0.78 || island > 0.48) {
      return params.clayEdgeMm * 1.15;
    }
    vLine = 0.30 + 0.08 * Math.sin(u * Math.PI * 11.0);
  }

  // Boshi (kissaki turnback) keeps thin clay near tip
  if (u > 0.87 && v < 0.58) {
    vLine = Math.max(vLine, 0.46);
  }

  // Smooth transition (ashikiri / transition width ~ 0.07)
  const s = 1.0 / (1.0 + Math.exp(-(v - vLine) / 0.032));
  return params.clayEdgeMm + (params.claySpineMm - params.clayEdgeMm) * s;
}

/**
 * Local carbon content (wt.% C) at width fraction v (0=edge, 1=spine) and depth fraction w (0=centerline, 1=surface)
 */
export function getLocalCarbon(v, w, params) {
  const cEdge = params.carbonEdge;
  const cCore = params.carbonCore;
  if (params.structure === 'maru') {
    return cEdge;
  }
  if (params.structure === 'kobuse') {
    // High-C kawagane jacket wraps edge (v < 0.25) and outer skin (w > 0.48); low-C shingane inside spine core
    if (v < 0.24) return cEdge;
    const coreFactor = smoothstep(0.22, 0.34, v) * (1.0 - smoothstep(0.45, 0.65, w));
    return cEdge * (1.0 - coreFactor) + cCore * coreFactor;
  }
  if (params.structure === 'sanmai') {
    // High-C hagane in center (w < 0.45) and exposed at edge (v < 0.28); medium-C kawagane on sides
    const cSide = cCore + 0.35 * (cEdge - cCore);
    if (v < 0.26) return cEdge;
    const sideFactor = smoothstep(0.24, 0.36, v) * smoothstep(0.38, 0.56, w);
    return cEdge * (1.0 - sideFactor) + cSide * sideFactor;
  }
  // honsanmai: hagane at edge (v < 0.28), soft shingane inside upper core, medium side plates
  const cSide = cCore + 0.42 * (cEdge - cCore);
  if (v < 0.26) return cEdge;
  const sideFactor = smoothstep(0.42, 0.62, w);
  const upperFactor = smoothstep(0.24, 0.38, v);
  const innerC = cEdge * (1.0 - upperFactor) + cCore * upperFactor;
  return innerC * (1.0 - sideFactor) + cSide * sideFactor;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// ============================================================
// Boiling Heat Transfer & Thermal Property Models
// ============================================================

/**
 * Returns { h (W/m^2K), q (W/m^2), regime (0=conv, 1=nucleate, 2=transition, 3=film) }
 * for steel surface temperature T_surf (°C), clay thickness (mm), and optional edgeSharpness (0=flat/spine, 1=sharp edge).
 * Physically, a sharp cutting edge sheds the Leidenfrost vapor blanket much earlier than a wide flat face!
 */
export function computeSurfaceHeatTransfer(Tsurf, clayMm, params, edgeSharpness = 0.0) {
  const med = QUENCH_MEDIA[params.medium] || QUENCH_MEDIA.water;
  const surf = SURFACE_STATES[params.surfaceState] || SURFACE_STATES.oxide_scale;
  const Tbath = params.bathTemp;
  const dT = Math.max(0.0, Tsurf - Tbath);
  if (dT <= 0.1) {
    return { h: med.hConvBase, q: med.hConvBase * dT, regime: 0 };
  }

  // Water temperature (湯加減) strongly governs subcooling & vapor film persistence.
  const subcooling = Math.max(8, med.tSat - Tbath);
  const subcoolingRef = Math.max(10, med.tSat - 25);
  const subcoolRatio = subcooling / subcoolingRef;

  const agit = params.agitation;
  const hasClay = clayMm > 0.04;

  // Sharp blade edge (high curvature) destabilizes vapor film compared to flat shinogi-ji/mune
  const edgeTLBoost = edgeSharpness * 145 * med.vaporStability;
  const edgeFilmBoost = 1.0 + edgeSharpness * 0.95;

  let tL = hasClay
    ? med.tLeidenfrostClay + edgeSharpness * 35
    : (med.tLeidenfrostBare + surf.tLShift + edgeTLBoost);

  // Subcooling & agitation shift Leidenfrost collapse temperature
  tL += (subcoolRatio - 1.0) * 165 * med.vaporStability;
  tL += agit * 115 * med.vaporStability;
  tL = Math.max(med.tChf + 55, Math.min(860, tL));

  const tChf = med.tChf + (subcoolRatio - 1.0) * 20;
  const tOnb = med.tSat + 12;

  // Base HTC values adjusted by subcooling, agitation, surface, and edge curvature
  const hFilm = med.hFilmBase
    * (hasClay ? 1.45 : surf.filmFactor)
    * edgeFilmBoost
    * (0.50 + 0.50 * subcoolRatio)
    * (1.0 + 0.90 * agit);

  const hChf = med.hChfBase
    * (0.65 + 0.35 * subcoolRatio)
    * (1.0 + 0.28 * agit);

  const hConv = med.hConvBase * (1.0 + 0.85 * agit);

  let hSurf;
  let regime;

  if (Tsurf >= tL) {
    const T_K = Tsurf + 273.15;
    const hRad = 0.82 * 5.67e-8 * (Math.pow(T_K, 4) - Math.pow(Tbath + 273.15, 4)) / Math.max(1, dT);
    hSurf = hFilm + hRad;
    regime = 3;
  } else if (Tsurf > tChf) {
    const frac = (Tsurf - tChf) / Math.max(1, tL - tChf);
    hSurf = Math.exp(Math.log(hChf) * (1 - frac) + Math.log(hFilm) * frac);
    regime = 2;
  } else if (Tsurf > tOnb) {
    const frac = (Tsurf - tOnb) / Math.max(1, tChf - tOnb);
    hSurf = hConv + (hChf - hConv) * Math.pow(frac, 1.65);
    regime = 1;
  } else {
    hSurf = hConv;
    regime = 0;
  }

  // Effective thermal resistance through clay coat:
  // Thin porous yakibatsuchi (<=0.25mm on edge) allows water penetration & capillary nucleate boiling (Inoue effect),
  // whereas thick wet/micro-cracked yakibatsuchi (>0.5mm on spine) has effective k_clay ≈ 1.45 W/(m·K).
  const kClay = 2.4;
  const effInsulMm = hasClay ? Math.max(0.0, clayMm - 0.24) * (clayMm > 0.45 ? 1.0 : 0.18) : 0.0;
  const Rcoat = hasClay ? (effInsulMm * 1e-3) / kClay : surf.clayResistance;

  const hEff = 1.0 / (1.0 / hSurf + Rcoat);
  return { h: hEff, q: hEff * dT, regime, tL, tChf };
}

/**
 * Steel thermal conductivity k(T) in W/(m·K)
 */
function steelK(T) {
  return Math.max(24.0, 46.0 - 0.025 * Math.min(850, T));
}

/**
 * Steel specific heat cp(T) in J/(kg·K)
 */
function steelCp(T) {
  if (T < 700) return 460 + 0.30 * T;
  return 670 - 0.08 * Math.min(250, T - 700);
}

// ============================================================
// Metallurgy: Critical Temps, CCT Curves, Phase Kinetics & HRC
// ============================================================

export function getCriticalTemps(carbon) {
  const C = Math.max(0.1, Math.min(1.2, carbon));
  const Ac1 = 727;
  const Ac3 = C < 0.77 ? (910 - 203 * Math.sqrt(C)) : (727 + 210 * (C - 0.77));
  const Bs = 656 - 58 * C;
  const Ms = Math.max(110, 539 - 423 * C);
  const Mf = Ms - 215;
  return { Ac1, Ac3, Bs, Ms, Mf };
}

/**
 * Pearlite/Troostite incubation time tau_P(T) in seconds (C-curve nose around 580°C)
 * Calibrated for pure Fe-C tamahagane (~1.1s at 0.75%C, ~0.35s at 0.25%C soft core)
 */
export function pearliteIncubationTime(T, carbon, hardenabilityId, grainFactor = 1.0) {
  const { Ac1 } = getCriticalTemps(carbon);
  if (T >= Ac1 - 8 || T <= 380) return 1e9;
  const grade = HARDENABILITY_GRADES[hardenabilityId] || HARDENABILITY_GRADES.tamahagane;
  // Low-carbon shingane (0.25%C) transforms to ferrite/pearlite much faster than 0.75%C eutectoid kawagane
  const cFactor = 0.28 + 1.05 * Math.exp(-Math.pow((carbon - 0.80) / 0.30, 2));
  const tauMin = 1.15 * cFactor * grade.cctScale * grainFactor;
  const Tnose = 580 - 22 * (carbon - 0.7);
  const undercool = Math.max(5, Ac1 - T);
  const delta = (T - Tnose) / 86;
  return tauMin * Math.exp(delta * delta * 1.48) * (1.0 + 420 / (undercool * undercool));
}

/**
 * Bainite incubation time tau_B(T) in seconds (C-curve nose around 435°C)
 */
export function bainiteIncubationTime(T, carbon, hardenabilityId, grainFactor = 1.0) {
  const { Bs, Ms } = getCriticalTemps(carbon);
  if (T >= Bs - 5 || T <= Ms - 15) return 1e9;
  const grade = HARDENABILITY_GRADES[hardenabilityId] || HARDENABILITY_GRADES.tamahagane;
  const cFactor = 0.35 + 1.05 * carbon;
  const tauMin = 1.75 * cFactor * grade.cctScale * grainFactor;
  const Tnose = Math.max(Ms + 68, 435 - 38 * (carbon - 0.7));
  const delta = (T - Tnose) / 84;
  return tauMin * Math.exp(delta * delta * 1.55);
}

/**
 * Computes Rockwell C Hardness (HRC) from phase fractions & carbon
 */
export function computeHRC(fM, fB, fP, fA, carbon) {
  const C = Math.max(0.12, Math.min(1.1, carbon));
  const hM = Math.min(66.5, 20.5 + 52.0 * Math.sqrt(C));
  const hB = Math.min(50.0, 22.0 + 28.0 * C);
  const hP = Math.min(32.0, 10.0 + 24.0 * C);
  const hA = 20.0;
  return fM * hM + fB * hB + fP * hP + fA * hA;
}

/**
 * Generates CCT diagram curve points for plotting
 */
export function generateCCTDiagram(params) {
  const C = params.carbonEdge;
  const { Ac1, Ac3, Bs, Ms, Mf } = getCriticalTemps(C);
  const grainFactor = 1.0 + Math.max(0, params.quenchTemp - 820) / 280;

  const pearliteStart = [];
  const pearliteFinish = [];
  for (let T = Ac1 - 15; T >= 420; T -= 8) {
    const tS = pearliteIncubationTime(T, C, params.hardenability, grainFactor);
    if (tS < 1500) {
      pearliteStart.push({ t: tS, T });
      pearliteFinish.push({ t: tS * 4.8, T });
    }
  }

  const bainiteStart = [];
  const bainiteFinish = [];
  for (let T = Bs - 12; T >= Ms + 10; T -= 8) {
    const tS = bainiteIncubationTime(T, C, params.hardenability, grainFactor);
    if (tS < 1500) {
      bainiteStart.push({ t: tS, T });
      bainiteFinish.push({ t: tS * 5.2, T });
    }
  }

  return { Ac1, Ac3, Bs, Ms, Mf, pearliteStart, pearliteFinish, bainiteStart, bainiteFinish };
}

/**
 * Generates Nukiyama boiling curve data for plotting (bare vs clay comparison)
 */
export function generateBoilingCurveData(params) {
  const bareCurve = [];
  const bareEdgeCurve = [];
  const clayEdgeCurve = [];
  const claySpineCurve = [];

  for (let T = params.bathTemp + 2; T <= 900; T += 8) {
    const dT = T - params.bathTemp;
    const b = computeSurfaceHeatTransfer(T, 0.0, { ...params, useClay: false }, 0.0);
    const be = computeSurfaceHeatTransfer(T, 0.0, { ...params, useClay: false }, 0.85);
    const ce = computeSurfaceHeatTransfer(T, params.clayEdgeMm, { ...params, useClay: true }, 0.85);
    const cs = computeSurfaceHeatTransfer(T, params.claySpineMm, { ...params, useClay: true }, 0.0);
    bareCurve.push({ T, dT, h: b.h, q: b.q, regime: b.regime });
    bareEdgeCurve.push({ T, dT, h: be.h, q: be.q, regime: be.regime });
    clayEdgeCurve.push({ T, dT, h: ce.h, q: ce.q, regime: ce.regime });
    claySpineCurve.push({ T, dT, h: cs.h, q: cs.q, regime: cs.regime });
  }
  return { bareCurve, bareEdgeCurve, clayEdgeCurve, claySpineCurve };
}

// ============================================================
// Blackbody Color Utility (火色)
// ============================================================

export function blackbodyColor(T) {
  if (T < 480) return [0, 0, 0];
  const t = Math.max(0, Math.min(1, (T - 480) / 480));
  const r = Math.min(1.0, Math.pow(t * 1.45, 0.72));
  const g = Math.min(1.0, Math.max(0, Math.pow((t - 0.28) / 0.72, 1.55)) * 0.92);
  const b = Math.min(1.0, Math.max(0, Math.pow((t - 0.62) / 0.38, 2.2)) * 0.68);
  const intensity = Math.min(1.4, Math.pow(t, 1.15) * 1.35);
  return [r * intensity, g * intensity, b * intensity];
}

// ============================================================
// Single Blade Coupled Simulation Instance
// ============================================================

export class BladeSimulation {
  constructor(params) {
    this.params = { ...DEFAULT_PARAMS, ...params };
    this.NX = 32;
    this.NY = 14;
    this.CS_NY = 24;
    this.CS_NZ = 7;

    this.sliceIndex = Math.floor(this.NX * 0.45);
    this.reset();
  }

  reset(newParams) {
    if (newParams) {
      this.params = { ...this.params, ...newParams };
    }
    const p = this.params;
    this.time = 0.0;
    this.finished = false;
    this.immersionProgress = 0.0;

    const N = this.NX * this.NY;
    this.T = new Float32Array(N);
    this.Tsurf = new Float32Array(N);
    this.carbon = new Float32Array(N);
    this.thickness = new Float32Array(N);
    this.clay = new Float32Array(N);
    this.fA = new Float32Array(N);
    this.fP = new Float32Array(N);
    this.fB = new Float32Array(N);
    this.fM = new Float32Array(N);
    this.fPinit = new Float32Array(N);
    this.scheilP = new Float32Array(N);
    this.scheilB = new Float32Array(N);
    this.hrc = new Float32Array(N);
    this.regime = new Uint8Array(N);
    this.stress = new Float32Array(N);
    this.epsTh = new Float32Array(N);    // Incrementally integrated thermal strain!
    this.epsPl = new Float32Array(N);    // Accumulated plastic strain
    this.peakTension = new Float32Array(N);
    this.submerged = new Uint8Array(N);
    this.nieIntensity = new Float32Array(N);
    this.utsuriIntensity = new Float32Array(N);
    this.coolRate = new Float32Array(N);

    this.kappa = new Float32Array(this.NX);
    this.initialKappa = (8.0 * (p.initialSoriMm * 1e-3)) / Math.pow(p.lengthCm * 1e-2, 2);
    this.grainFactor = 1.0 + Math.max(0, p.quenchTemp - 820) / 260;

    for (let ix = 0; ix < this.NX; ix++) {
      const u = ix / (this.NX - 1);
      const tRatio = bladeThicknessRatio(u, p);
      const localMaxT = (p.thicknessMm * 1e-3) * tRatio;
      this.kappa[ix] = this.initialKappa * tachiKoshiZoriWeight(u);

      for (let iy = 0; iy < this.NY; iy++) {
        const v = iy / (this.NY - 1);
        const idx = ix * this.NY + iy;

        const hLocal = Math.max(0.00035, localMaxT * crossSectionThicknessFactor(v, p.tsukurikomi));
        this.thickness[idx] = hLocal;
        this.clay[idx] = getClayThicknessMm(u, v, p);

        const cAvg = 0.55 * getLocalCarbon(v, 0.78, p) + 0.45 * getLocalCarbon(v, 0.22, p);
        this.carbon[idx] = cAvg;

        const Tinit = p.quenchTemp + p.edgeTempBias * (1.0 - v) + 12.0 * Math.pow(u, 2.2) - 18.0 * Math.pow(1.0 - u, 3.0);
        this.T[idx] = Tinit;
        this.Tsurf[idx] = Tinit;

        const { Ac1, Ac3 } = getCriticalTemps(cAvg);
        let aust = 0;
        if (Tinit >= Ac3) aust = 1.0;
        else if (Tinit > Ac1) aust = (Tinit - Ac1) / Math.max(10, Ac3 - Ac1);

        this.fA[idx] = aust;
        this.fP[idx] = 1.0 - aust;
        this.fPinit[idx] = 1.0 - aust;
        this.fB[idx] = 0;
        this.fM[idx] = 0;
        this.hrc[idx] = computeHRC(0, 0, 1 - aust, aust, cAvg);
        this.regime[idx] = 3;
        this.stress[idx] = 0;
        this.epsTh[idx] = 0;
        this.epsPl[idx] = 0;
        this.peakTension[idx] = 0;
        this.submerged[idx] = 0;
      }
    }

    const CSN = this.CS_NY * this.CS_NZ;
    this.csT = new Float32Array(CSN);
    this.csCarbon = new Float32Array(CSN);
    this.csFA = new Float32Array(CSN);
    this.csFP = new Float32Array(CSN);
    this.csFB = new Float32Array(CSN);
    this.csFM = new Float32Array(CSN);
    this.csScheilP = new Float32Array(CSN);
    this.csScheilB = new Float32Array(CSN);
    this.csHRC = new Float32Array(CSN);
    this.csRegime = new Uint8Array(this.CS_NY);
    this.csClay = new Float32Array(this.CS_NY);
    this.csHalfH = new Float32Array(this.CS_NY);

    const uSlice = this.sliceIndex / (this.NX - 1);
    const sliceMaxT = (p.thicknessMm * 1e-3) * bladeThicknessRatio(uSlice, p);

    for (let iy = 0; iy < this.CS_NY; iy++) {
      const v = iy / (this.CS_NY - 1);
      this.csHalfH[iy] = Math.max(0.00018, 0.5 * sliceMaxT * crossSectionThicknessFactor(v, p.tsukurikomi));
      this.csClay[iy] = getClayThicknessMm(uSlice, v, p);
      this.csRegime[iy] = 3;

      const Tinit = p.quenchTemp + p.edgeTempBias * (1.0 - v);
      for (let iz = 0; iz < this.CS_NZ; iz++) {
        const w = iz / (this.CS_NZ - 1);
        const idx = iy * this.CS_NZ + iz;
        const c = getLocalCarbon(v, w, p);
        this.csCarbon[idx] = c;
        this.csT[idx] = Tinit;
        const { Ac1, Ac3 } = getCriticalTemps(c);
        let aust = 0;
        if (Tinit >= Ac3) aust = 1.0;
        else if (Tinit > Ac1) aust = (Tinit - Ac1) / Math.max(10, Ac3 - Ac1);
        this.csFA[idx] = aust;
        this.csFP[idx] = 1.0 - aust;
        this.csFB[idx] = 0;
        this.csFM[idx] = 0;
        this.csHRC[idx] = computeHRC(0, 0, 1 - aust, aust, c);
      }
    }

    this.soriMm = p.initialSoriMm;
    this.deltaSoriMm = 0.0;
    this.minDeltaSoriMm = 0.0;
    this.maxDeltaSoriMm = 0.0;
    this.hagireRisk = 0.0;
    this.hagireOccurred = false;
    this.hagireLocationU = -1;
    this.maxTensileStressMPa = 0;

    this.history = [];
    this.snapshots = [];
    this._lastHistTime = -1;
    this._lastSnapTime = -1;
    this._recordHistory();
    this._recordSnapshot();
  }

  step(dtSeconds) {
    if (this.finished) return;
    const maxSimTime = 20.0;
    const targetTime = Math.min(maxSimTime, this.time + dtSeconds);
    const subDt = 0.015; // 15ms unconditionally-stable semi-implicit substeps

    while (this.time < targetTime - 1e-6) {
      const dt = Math.min(subDt, targetTime - this.time);
      this._substep(dt);
      this.time += dt;

      if (this.time - this._lastHistTime >= 0.045) {
        this._recordHistory();
      }
      if (this.time - this._lastSnapTime >= 0.16) {
        this._recordSnapshot();
      }
    }

    if (this.time >= maxSimTime - 1e-4) {
      this.finished = true;
      this._recordHistory();
      this._recordSnapshot();
    }
  }

  _substep(dt) {
    const p = this.params;
    const NX = this.NX;
    const NY = this.NY;
    const rho = 7850;
    const L = p.lengthCm * 1e-2;
    const dx = L / (NX - 1);
    const W0 = p.widthMm * 1e-3;

    const entryDuration = Math.max(0.08, (p.entryMode === 'tip_first' ? L * 0.65 : W0 * 2.2) / Math.max(0.15, p.entrySpeed));
    this.immersionProgress = Math.min(1.0, this.time / entryDuration);

    const Tnew = new Float32Array(NX * NY);

    for (let ix = 0; ix < NX; ix++) {
      const u = ix / (NX - 1);
      const localW = W0 * bladeWidthRatio(u, p);
      const dy = Math.max(0.0005, localW / (NY - 1));

      for (let iy = 0; iy < NY; iy++) {
        const v = iy / (NY - 1);
        const idx = ix * NY + iy;
        const T = this.T[idx];
        const hThick = this.thickness[idx];

        let subTime;
        if (p.entryMode === 'edge_first') {
          subTime = v * entryDuration;
        } else if (p.entryMode === 'spine_first') {
          subTime = (1.0 - v) * entryDuration;
        } else {
          subTime = ((1.0 - u) * 0.85 + v * 0.15) * entryDuration;
        }
        const isSub = this.time >= subTime;
        this.submerged[idx] = isSub ? 1 : 0;

        const k = steelK(T);
        const cp = steelCp(T);

        // Edge curvature factor: vapor blanket breaks much more easily near razor edge (v -> 0) and kissaki tip (u -> 1)
        const edgeSharp = Math.max(Math.pow(1.0 - v, 2.2), Math.pow(u, 4.0) * 0.65);

        let hEff, regime;
        if (!isSub) {
          hEff = 38.0;
          regime = 3;
          this.Tsurf[idx] = T;
        } else {
          const prevTsurf = this.Tsurf[idx];
          const ht = computeSurfaceHeatTransfer(prevTsurf, this.clay[idx], p, edgeSharp);
          const Rint = (hThick * 0.5) / (3.0 * k);
          const TsurfEst = (T + ht.h * Rint * p.bathTemp) / (1.0 + ht.h * Rint);
          this.Tsurf[idx] = TsurfEst;
          const ht2 = computeSurfaceHeatTransfer(TsurfEst, this.clay[idx], p, edgeSharp);
          hEff = 1.0 / (1.0 / ht2.h + Rint);
          regime = ht2.regime;
        }
        this.regime[idx] = regime;

        let condTerm = 0.0;
        const alphaDiff = k / (rho * cp);

        if (iy > 0) {
          const hMid = 0.5 * (hThick + this.thickness[idx - 1]);
          condTerm += (hMid / hThick) * (this.T[idx - 1] - T) / (dy * dy);
        }
        if (iy < NY - 1) {
          const hMid = 0.5 * (hThick + this.thickness[idx + 1]);
          condTerm += (hMid / hThick) * (this.T[idx + 1] - T) / (dy * dy);
        }
        if (ix > 0) {
          const hMid = 0.5 * (hThick + this.thickness[idx - NY]);
          condTerm += (hMid / hThick) * (this.T[idx - NY] - T) / (dx * dx);
        }
        if (ix < NX - 1) {
          const hMid = 0.5 * (hThick + this.thickness[idx + NY]);
          condTerm += (hMid / hThick) * (this.T[idx + NY] - T) / (dx * dx);
        }

        const dTcond = Math.max(-28, Math.min(28, alphaDiff * condTerm * dt));

        let areaPerVol = 2.0 / hThick;
        if (iy === 0) areaPerVol += 1.0 / dy;
        if (iy === NY - 1) areaPerVol += 0.9 / dy;
        const coolCoeff = (hEff * areaPerVol) / (rho * cp);

        const Tpred = (T + dTcond + coolCoeff * dt * p.bathTemp) / (1.0 + coolCoeff * dt);

        const dLatent = this._updatePhaseCell(idx, Tpred, dt);
        const Tfinal = Math.max(p.bathTemp, Tpred + dLatent);

        // Incremental thermal strain: d(epsTh) = alpha(phase) * dT
        const alphaLocal = this.fA[idx] * 21.5e-6 + (1.0 - this.fA[idx]) * 12.0e-6;
        this.epsTh[idx] += alphaLocal * (Tfinal - T);
        this.coolRate[idx] = Math.max(0, (T - Tfinal) / dt);

        Tnew[idx] = Tfinal;
      }
    }
    this.T.set(Tnew);

    this._stepCrossSection(dt, entryDuration);
    this._updateMechanics(dt);
  }

  _updatePhaseCell(idx, T, dt) {
    const fA = this.fA[idx];
    if (fA <= 1e-4) return 0.0;

    const p = this.params;
    const C = this.carbon[idx];
    const { Ac1, Bs, Ms } = getCriticalTemps(C);
    let dP = 0, dB = 0, dM = 0;

    if (T < Ac1 - 8 && T > 380) {
      const tauP = pearliteIncubationTime(T, C, p.hardenability, this.grainFactor);
      this.scheilP[idx] += dt / tauP;
      if (this.scheilP[idx] >= 1.0) {
        const rate = (1.45 / Math.max(0.22, tauP)) * dt;
        dP = fA * (1.0 - Math.exp(-rate));
      }
    }

    const fA1 = Math.max(0, fA - dP);
    if (fA1 > 1e-4 && T < Bs - 8 && T > Ms - 10) {
      const tauB = bainiteIncubationTime(T, C, p.hardenability, this.grainFactor);
      this.scheilB[idx] += dt / tauB;
      if (this.scheilB[idx] >= 1.0) {
        const rate = (1.25 / Math.max(0.28, tauB)) * dt;
        dB = fA1 * (1.0 - Math.exp(-rate));
      }
    }

    const fA2 = Math.max(0, fA1 - dB);
    if (fA2 > 1e-4 && T < Ms) {
      const kmFrac = 1.0 - Math.exp(-0.0115 * (Ms - T));
      const totalAvailableForM = fA2 + this.fM[idx];
      const targetM = totalAvailableForM * kmFrac;
      if (targetM > this.fM[idx]) {
        dM = Math.min(fA2, targetM - this.fM[idx]);
      }
    }

    this.fP[idx] += dP;
    this.fB[idx] += dB;
    this.fM[idx] += dM;
    this.fA[idx] = Math.max(0, 1.0 - this.fP[idx] - this.fB[idx] - this.fM[idx]);

    this.hrc[idx] = computeHRC(this.fM[idx], this.fB[idx], this.fP[idx], this.fA[idx], C);

    if (dM > 0) {
      const nieGain = dM * Math.max(0.2, (p.quenchTemp - 745) / 140) * (this.fM[idx] > 0.45 ? 1.2 : 0.5);
      this.nieIntensity[idx] = Math.min(1.0, this.nieIntensity[idx] + nieGain);
    }
    // Utsuri (映り): optical contrast in ji formed by fine pearlite/troostite/bainite transition
    // near critical cooling rate (classic in warm-water bare/thin-clay Bizen quenching!)
    const scheilBorder = Math.exp(-Math.pow((this.scheilP[idx] - 1.35) / 0.85, 2));
    const mixUts = Math.min(1.0, this.fB[idx] * 2.1 + scheilBorder * 0.65) * (1.0 - this.fM[idx] * 0.72);
    this.utsuriIntensity[idx] = Math.max(this.utsuriIntensity[idx] * 0.98, Math.max(0, Math.min(1, mixUts)));

    const cp = steelCp(T);
    return (dP * 76000 + dB * 69000 + dM * 64000) / cp;
  }

  _stepCrossSection(dt, entryDuration) {
    const p = this.params;
    const NY = this.CS_NY;
    const NZ = this.CS_NZ;
    const rho = 7850;
    const uSlice = this.sliceIndex / (this.NX - 1);
    const localW = (p.widthMm * 1e-3) * bladeWidthRatio(uSlice, p);
    const dy = localW / (NY - 1);

    const Tnew = new Float32Array(NY * NZ);
    // Thomas algorithm scratch buffers (size NZ = 7)
    const aDiag = new Float64Array(NZ);
    const bDiag = new Float64Array(NZ);
    const cDiag = new Float64Array(NZ);
    const rhs = new Float64Array(NZ);
    const sol = new Float64Array(NZ);

    for (let iy = 0; iy < NY; iy++) {
      const v = iy / (NY - 1);
      const halfH = this.csHalfH[iy];
      const dz = Math.max(0.00003, halfH / (NZ - 1));

      let subTime;
      if (p.entryMode === 'edge_first') subTime = v * entryDuration;
      else if (p.entryMode === 'spine_first') subTime = (1.0 - v) * entryDuration;
      else subTime = ((1.0 - uSlice) * 0.85 + v * 0.15) * entryDuration;
      const isSub = this.time >= subTime;

      const edgeSharp = Math.max(Math.pow(1.0 - v, 2.2), Math.pow(uSlice, 4.0) * 0.65);
      const surfIdx = iy * NZ + (NZ - 1);
      const Tsurf = this.csT[surfIdx];
      let hEff = 38.0;
      let reg = 3;
      if (isSub) {
        const ht = computeSurfaceHeatTransfer(Tsurf, this.csClay[iy], p, edgeSharp);
        hEff = ht.h;
        reg = ht.regime;
      }
      this.csRegime[iy] = reg;

      // Build implicit 1D tridiagonal system across half-thickness z (0=centerline symmetry, NZ-1=surface Robin BC)
      for (let iz = 0; iz < NZ; iz++) {
        const idx = iy * NZ + iz;
        const T = this.csT[idx];
        const k = steelK(T);
        const cp = steelCp(T);
        const alpha = k / (rho * cp);
        const rZ = (alpha * dt) / (dz * dz);

        // Lateral conduction in y (explicitly clamped for stability)
        let dTy = 0;
        const rY = Math.min(0.32, (alpha * dt) / (dy * dy));
        if (iy > 0) dTy += rY * (this.csT[idx - NZ] - T);
        if (iy < NY - 1) dTy += rY * (this.csT[idx + NZ] - T);

        // Edge tip / spine back face extra cooling
        let extraCool = 0;
        if (iy === 0 && isSub) extraCool = (hEff * dt * 1.0) / (rho * cp * dy);
        else if (iy === NY - 1 && isSub) extraCool = (hEff * dt * 0.9) / (rho * cp * dy);

        if (iz === 0) {
          // Symmetry plane (dT/dz = 0)
          aDiag[0] = 0;
          bDiag[0] = 1.0 + 2.0 * rZ + extraCool;
          cDiag[0] = -2.0 * rZ;
          rhs[0] = T + dTy + extraCool * p.bathTemp;
        } else if (iz < NZ - 1) {
          aDiag[iz] = -rZ;
          bDiag[iz] = 1.0 + 2.0 * rZ + extraCool;
          cDiag[iz] = -rZ;
          rhs[iz] = T + dTy + extraCool * p.bathTemp;
        } else {
          // Outer surface node (half control volume dz/2): energy balance gives 2 * hEff / (rho * cp * dz)
          const surfCool = (2.0 * hEff * dt) / (rho * cp * dz);
          aDiag[iz] = -2.0 * rZ;
          bDiag[iz] = 1.0 + 2.0 * rZ + surfCool + extraCool;
          cDiag[iz] = 0;
          rhs[iz] = T + dTy + (surfCool + extraCool) * p.bathTemp;
        }
      }

      // Forward sweep (Thomas algorithm)
      for (let iz = 1; iz < NZ; iz++) {
        const m = aDiag[iz] / bDiag[iz - 1];
        bDiag[iz] -= m * cDiag[iz - 1];
        rhs[iz] -= m * rhs[iz - 1];
      }
      // Back substitution
      sol[NZ - 1] = rhs[NZ - 1] / bDiag[NZ - 1];
      for (let iz = NZ - 2; iz >= 0; iz--) {
        sol[iz] = (rhs[iz] - cDiag[iz] * sol[iz + 1]) / bDiag[iz];
      }

      for (let iz = 0; iz < NZ; iz++) {
        const idx = iy * NZ + iz;
        const Tpred = Math.max(p.bathTemp, sol[iz]);
        const cp = steelCp(Tpred);

        const fA = this.csFA[idx];
        let dLatent = 0;
        if (fA > 1e-4) {
          const C = this.csCarbon[idx];
          const { Ac1, Bs, Ms } = getCriticalTemps(C);
          let dP = 0, dB = 0, dM = 0;
          if (Tpred < Ac1 - 8 && Tpred > 380) {
            const tauP = pearliteIncubationTime(Tpred, C, p.hardenability, this.grainFactor);
            this.csScheilP[idx] += dt / tauP;
            if (this.csScheilP[idx] >= 1.0) dP = fA * (1.0 - Math.exp(-(1.45 / Math.max(0.22, tauP)) * dt));
          }
          const fA1 = Math.max(0, fA - dP);
          if (fA1 > 1e-4 && Tpred < Bs - 8 && Tpred > Ms - 10) {
            const tauB = bainiteIncubationTime(Tpred, C, p.hardenability, this.grainFactor);
            this.csScheilB[idx] += dt / tauB;
            if (this.csScheilB[idx] >= 1.0) dB = fA1 * (1.0 - Math.exp(-(1.25 / Math.max(0.28, tauB)) * dt));
          }
          const fA2 = Math.max(0, fA1 - dB);
          if (fA2 > 1e-4 && Tpred < Ms) {
            const kmFrac = 1.0 - Math.exp(-0.0115 * (Ms - Tpred));
            const targetM = (fA2 + this.csFM[idx]) * kmFrac;
            if (targetM > this.csFM[idx]) dM = Math.min(fA2, targetM - this.csFM[idx]);
          }
          this.csFP[idx] += dP;
          this.csFB[idx] += dB;
          this.csFM[idx] += dM;
          this.csFA[idx] = Math.max(0, 1.0 - this.csFP[idx] - this.csFB[idx] - this.csFM[idx]);
          this.csHRC[idx] = computeHRC(this.csFM[idx], this.csFB[idx], this.csFP[idx], this.csFA[idx], C);
          dLatent = (dP * 76000 + dB * 69000 + dM * 64000) / cp;
        }

        Tnew[idx] = Math.max(p.bathTemp, Tpred + dLatent);
      }
    }
    this.csT.set(Tnew);
  }

  _updateMechanics(dt) {
    const p = this.params;
    const NX = this.NX;
    const NY = this.NY;
    const L = p.lengthCm * 1e-2;
    const W0 = p.widthMm * 1e-3;
    const grade = HARDENABILITY_GRADES[p.hardenability] || HARDENABILITY_GRADES.tamahagane;

    let kappaSum = 0;
    let kappaWeightSum = 0;
    let maxRisk = this.hagireRisk;
    let maxStress = 0;

    for (let ix = 0; ix < NX; ix++) {
      const u = ix / (NX - 1);
      const localW = W0 * bladeWidthRatio(u, p);
      const dy = localW / (NY - 1);

      let sumEA = 0, sumEAy = 0, sumEAy2 = 0;
      let sumEAeps = 0, sumEAyeps = 0;

      const epsTotalFree = new Float32Array(NY);
      const Earr = new Float32Array(NY);
      const yArr = new Float32Array(NY);

      for (let iy = 0; iy < NY; iy++) {
        const idx = ix * NY + iy;
        const T = this.T[idx];
        const C = this.carbon[idx];
        const y = (iy / (NY - 1)) * localW;
        const dA = this.thickness[idx] * dy;

        const E = Math.max(95000, 210000 - 115 * Math.max(0, T - 20));

        const dP = Math.max(0, this.fP[idx] - this.fPinit[idx]);
        const epsTr = dP * 0.0042 + this.fB[idx] * 0.0068 + this.fM[idx] * (0.0115 + 0.0036 * C);

        const epsFree = this.epsTh[idx] + epsTr + this.epsPl[idx];

        epsTotalFree[iy] = epsFree;
        Earr[iy] = E;
        yArr[iy] = y;

        const EA = E * dA;
        sumEA += EA;
        sumEAy += EA * y;
        sumEAy2 += EA * y * y;
        sumEAeps += EA * epsFree;
        sumEAyeps += EA * y * epsFree;
      }

      const det = Math.max(1e-18, sumEA * sumEAy2 - sumEAy * sumEAy);
      const eps0 = (sumEAy2 * sumEAeps - sumEAy * sumEAyeps) / det;
      const slope = (sumEA * sumEAyeps - sumEAy * sumEAeps) / det;
      const dKappa = -slope;

      this.kappa[ix] = this.initialKappa * tachiKoshiZoriWeight(u) + dKappa;
      const weight = Math.sin(u * Math.PI);
      kappaSum += dKappa * weight;
      kappaWeightSum += weight;

      for (let iy = 0; iy < NY; iy++) {
        const idx = ix * NY + iy;
        const T = this.T[idx];
        const C = this.carbon[idx];
        const epsActual = eps0 + slope * yArr[iy];
        let sig = Earr[iy] * (epsActual - epsTotalFree[iy]);

        const syHot = Math.max(55, 360 - 0.36 * T);
        const syCold = 340 + 1100 * this.fM[idx] + 450 * this.fB[idx] + 200 * this.fP[idx];
        const sy = Math.min(syCold, syHot * (1.0 + 2.8 * this.fM[idx]));

        if (Math.abs(sig) > sy) {
          const excess = Math.sign(sig) * (Math.abs(sig) - sy);
          const tauRelax = T > 480 ? 0.28 : 1.6;
          const relaxFrac = 1.0 - Math.exp(-dt / tauRelax);
          const dEpsPl = (excess / Earr[iy]) * relaxFrac;
          this.epsPl[idx] += dEpsPl;
          sig -= excess * relaxFrac;
        }

        this.stress[idx] = sig;
        if (sig > this.peakTension[idx]) this.peakTension[idx] = sig;
        if (sig > maxStress) maxStress = sig;

        // Hagire (刃切れ) fracture risk assessment:
        // Driven by martensite transformation cooling-rate shock (|dT/dt| through Ms..Mf),
        // quenched tensile stress, coarse austenite grain (overheating), high carbon brittleness,
        // and lack of ductile shingane/clay thermal buffering.
        if (iy <= 4 && this.fM[idx] > 0.35 && T < 260) {
          const grainPenalty = 1.0 + Math.max(0, p.quenchTemp - 795) / 145;
          const carbonPenalty = 1.0 + Math.max(0, C - 0.60) * 1.95;
          const maruPenalty = p.structure === 'maru' ? 1.24 : 1.0;
          const clayShield = p.useClay ? 0.58 : 1.0;
          const bathWarmthFactor = Math.max(0.55, 1.0 - Math.max(0, p.bathTemp - 22) * 0.015);
          const medSeverity = Math.pow((QUENCH_MEDIA[p.medium]?.hChfBase || 17500) / 17500, 0.85);

          const cr = this.coolRate[idx]; // °C/s during martensite transformation
          const coolShockMPa = 275 * Math.pow(Math.min(1800, cr) / 360, 0.68) * this.fM[idx];
          const tGrad = iy < NY - 1 ? Math.abs(this.T[idx + 1] - T) / 180 : 0;
          const axialTensionMPa = Math.min(480, Math.max(0, sig) * 0.32) * (1.0 + 0.35 * tGrad);

          const effectiveDrive = (coolShockMPa + axialTensionMPa)
            * medSeverity * grainPenalty * carbonPenalty * maruPenalty * clayShield * bathWarmthFactor;

          const fractureLimit = 1140 * grade.toughnessFactor;
          const riskPct = (effectiveDrive / fractureLimit) * 100.0;

          if (riskPct > maxRisk) {
            maxRisk = riskPct;
            if (riskPct >= 100 && !this.hagireOccurred) {
              this.hagireOccurred = true;
              this.hagireLocationU = u;
            }
          }
        }
      }
    }

    const avgDKappa = kappaWeightSum > 0 ? kappaSum / kappaWeightSum : 0;
    this.deltaSoriMm = (avgDKappa * L * L / 8.0) * 1000.0;
    this.soriMm = p.initialSoriMm + this.deltaSoriMm;
    if (this.deltaSoriMm < this.minDeltaSoriMm) this.minDeltaSoriMm = this.deltaSoriMm;
    if (this.deltaSoriMm > this.maxDeltaSoriMm) this.maxDeltaSoriMm = this.deltaSoriMm;
    this.hagireRisk = Math.min(145, maxRisk);
    this.maxTensileStressMPa = maxStress;
  }

  _recordHistory() {
    this._lastHistTime = this.time;
    const ix = this.sliceIndex;
    const idxEdge = ix * this.NY + 0;
    const idxMid = ix * this.NY + Math.floor(this.NY * 0.42);
    const idxSpine = ix * this.NY + (this.NY - 1);

    this.history.push({
      t: this.time,
      tEdge: this.T[idxEdge],
      tMid: this.T[idxMid],
      tSpine: this.T[idxSpine],
      tSurfEdge: this.Tsurf[idxEdge],
      tSurfSpine: this.Tsurf[idxSpine],
      regimeEdge: this.regime[idxEdge],
      regimeSpine: this.regime[idxSpine],
      soriMm: this.soriMm,
      deltaSoriMm: this.deltaSoriMm,
      stressEdge: this.stress[idxEdge],
      stressMid: this.stress[idxMid],
      stressSpine: this.stress[idxSpine],
      hrcEdge: this.hrc[idxEdge],
      hrcSpine: this.hrc[idxSpine],
      fMEdge: this.fM[idxEdge],
      fMSpine: this.fM[idxSpine],
      hagireRisk: this.hagireRisk,
    });
  }

  _recordSnapshot() {
    this._lastSnapTime = this.time;
    this.snapshots.push({
      time: this.time,
      immersionProgress: this.immersionProgress,
      soriMm: this.soriMm,
      deltaSoriMm: this.deltaSoriMm,
      hagireRisk: this.hagireRisk,
      hagireOccurred: this.hagireOccurred,
      hagireLocationU: this.hagireLocationU,
      T: new Float32Array(this.T),
      fA: new Float32Array(this.fA),
      fP: new Float32Array(this.fP),
      fB: new Float32Array(this.fB),
      fM: new Float32Array(this.fM),
      hrc: new Float32Array(this.hrc),
      stress: new Float32Array(this.stress),
      regime: new Uint8Array(this.regime),
      submerged: new Uint8Array(this.submerged),
      kappa: new Float32Array(this.kappa),
      nieIntensity: new Float32Array(this.nieIntensity),
      utsuriIntensity: new Float32Array(this.utsuriIntensity),
      csT: new Float32Array(this.csT),
      csFA: new Float32Array(this.csFA),
      csFP: new Float32Array(this.csFP),
      csFB: new Float32Array(this.csFB),
      csFM: new Float32Array(this.csFM),
      csHRC: new Float32Array(this.csHRC),
      csRegime: new Uint8Array(this.csRegime),
    });
  }

  /**
   * Returns current live state or a historical snapshot for scrubbing
   */
  getViewState(snapshotIndex = -1) {
    if (snapshotIndex >= 0 && snapshotIndex < this.snapshots.length) {
      return this.snapshots[snapshotIndex];
    }
    return {
      time: this.time,
      immersionProgress: this.immersionProgress,
      soriMm: this.soriMm,
      deltaSoriMm: this.deltaSoriMm,
      hagireRisk: this.hagireRisk,
      hagireOccurred: this.hagireOccurred,
      hagireLocationU: this.hagireLocationU,
      T: this.T,
      fA: this.fA,
      fP: this.fP,
      fB: this.fB,
      fM: this.fM,
      hrc: this.hrc,
      stress: this.stress,
      regime: this.regime,
      submerged: this.submerged,
      kappa: this.kappa,
      nieIntensity: this.nieIntensity,
      utsuriIntensity: this.utsuriIntensity,
      csT: this.csT,
      csFA: this.csFA,
      csFP: this.csFP,
      csFB: this.csFB,
      csFM: this.csFM,
      csHRC: this.csHRC,
      csRegime: this.csRegime,
    };
  }

  /**
   * Computes high-level metallurgical appraisal summary (鑑定評価)
   */
  getSummary() {
    let edgeHrcSum = 0, spineHrcSum = 0;
    let edgeMSum = 0, spineMSum = 0, midUtsuriSum = 0;
    let yakibaWidthFracSum = 0;
    let totalCount = 0;

    for (let ix = 3; ix < this.NX - 3; ix++) {
      totalCount++;
      edgeHrcSum += this.hrc[ix * this.NY + 0];
      spineHrcSum += this.hrc[ix * this.NY + (this.NY - 1)];
      edgeMSum += this.fM[ix * this.NY + 0];
      spineMSum += this.fM[ix * this.NY + (this.NY - 1)];

      // Peak utsuri intensity across the ji band (mid-blade between yakiba and shinogi)
      let maxUts = 0;
      for (let iy = 3; iy < this.NY - 3; iy++) {
        const uVal = this.utsuriIntensity[ix * this.NY + iy];
        if (uVal > maxUts) maxUts = uVal;
      }
      midUtsuriSum += maxUts;

      let yk = 0;
      for (let iy = 0; iy < this.NY; iy++) {
        if (this.fM[ix * this.NY + iy] > 0.50) yk++;
      }
      yakibaWidthFracSum += yk / this.NY;
    }

    const avgEdgeHrc = edgeHrcSum / totalCount;
    const avgSpineHrc = spineHrcSum / totalCount;
    const avgEdgeM = (edgeMSum / totalCount) * 100;
    const avgSpineM = (spineMSum / totalCount) * 100;
    const yakibaRatio = yakibaWidthFracSum / totalCount;
    const utsuriScore = Math.min(100, (midUtsuriSum / totalCount) * 105);

    // Classify hamon / quenching result
    let hamonGrade = '直刃出来（良好）';
    if (this.hagireOccurred) {
      hamonGrade = '刃切れ発生（焼割れ）';
    } else if (avgEdgeM < 30) {
      hamonGrade = '焼き甘・生刃（マルテンサイト不足）';
    } else if (yakibaRatio > 0.72) {
      hamonGrade = '皆焼 / 全面焼入れ（棟まで硬化）';
    } else if (this.params.useClay) {
      const pNames = { suguha: '直刃', gunome: '互の目乱れ', choji: '丁子乱れ', hitatsura: '皆焼' };
      hamonGrade = `${pNames[this.params.hamonPattern] || '乱れ刃'}（土置き）`;
    } else if (yakibaRatio > 0.45) {
      hamonGrade = '広直刃・沸出来（裸焼き）';
    } else if (utsuriScore > 48) {
      hamonGrade = '細直刃＋鮮明な映り（湯加減裸焼き）';
    } else {
      hamonGrade = '自然直刃（肉厚差による裸焼き）';
    }

    const differentialHardness = avgEdgeHrc - avgSpineHrc;

    return {
      edgeHrc: avgEdgeHrc,
      spineHrc: avgSpineHrc,
      differentialHardness,
      edgeMartensitePct: avgEdgeM,
      spineMartensitePct: avgSpineM,
      yakibaRatioPct: yakibaRatio * 100,
      utsuriScore,
      soriMm: this.soriMm,
      deltaSoriMm: this.deltaSoriMm,
      minDeltaSoriMm: this.minDeltaSoriMm,
      hagireRisk: this.hagireRisk,
      hagireOccurred: this.hagireOccurred,
      hamonGrade,
    };
  }

  /**
   * Generates CSV text of full quench history for download/export
   */
  exportCSV() {
    const header = [
      'time_s', 'edge_temp_C', 'mid_temp_C', 'spine_temp_C',
      'sori_mm', 'delta_sori_mm',
      'edge_HRC', 'spine_HRC', 'edge_martensite', 'spine_martensite',
      'edge_stress_MPa', 'spine_stress_MPa', 'hagire_risk_pct',
      'edge_boiling_regime', 'spine_boiling_regime'
    ].join(',');
    const rows = this.history.map(h => [
      h.t.toFixed(3), h.tEdge.toFixed(1), h.tMid.toFixed(1), h.tSpine.toFixed(1),
      h.soriMm.toFixed(2), h.deltaSoriMm.toFixed(2),
      h.hrcEdge.toFixed(1), h.hrcSpine.toFixed(1),
      (h.fMEdge * 100).toFixed(1), (h.fMSpine * 100).toFixed(1),
      h.stressEdge.toFixed(1), h.stressSpine.toFixed(1), h.hagireRisk.toFixed(1),
      h.regimeEdge, h.regimeSpine
    ].join(','));
    return [header, ...rows].join('\n');
  }
}
