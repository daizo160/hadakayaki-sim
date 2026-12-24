/**
 * Scientific 2D Metallurgy & Heat Transfer Visualizers
 * Adapts automatically to Light & Dark theme CSS variables.
 *
 * Charts:
 * 1. Cross-Section Microstructure / Thermal / HRC / Carbon Inspector (true blade geometry + boiling sheath / clay)
 * 2. Polished Blade Longitudinal Hamon & Utsuri Strip (with optional Bare vs Clay stacked comparison)
 * 3. Dynamic CCT Transformation Diagram with live Edge / Mid / Spine cooling trajectories
 * 4. Nukiyama Boiling Heat Transfer Curve (Bare flat vs Bare edge vs Thin clay vs Thick clay + live dots)
 * 5. Sori (逆反り → 正反り) & Residual Stress / Hagire Risk Dual Time-Series
 */

import {
  bladeWidthRatio,
  generateCCTDiagram,
  generateBoilingCurveData,
  computeSurfaceHeatTransfer,
} from './physics.js';

function getThemeColors() {
  const cs = getComputedStyle(document.documentElement);
  const fg = cs.getPropertyValue('--foreground').trim() || '#e5e7eb';
  const muted = cs.getPropertyValue('--muted-foreground').trim() || '#94a3b8';
  const border = cs.getPropertyValue('--border').trim() || 'rgba(148,163,184,0.22)';
  const isLight = document.documentElement.classList.contains('light');
  return {
    fg,
    muted,
    border,
    isLight,
    grid: isLight ? 'rgba(15, 23, 42, 0.09)' : 'rgba(148, 163, 184, 0.14)',
    panelBg: isLight ? 'rgba(241, 245, 249, 0.7)' : 'rgba(15, 23, 42, 0.45)',
    labelBg: isLight ? 'rgba(255, 255, 255, 0.88)' : 'rgba(15, 23, 42, 0.84)',
  };
}

function setupCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(120, Math.floor(rect.width * dpr));
  const h = Math.max(100, Math.floor(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: rect.width, h: rect.height };
}

function tempToRGB(T) {
  const t = Math.max(0, Math.min(1, (T - 20) / 880));
  const stops = [
    [0.0, [22, 32, 74]],
    [0.25, [70, 38, 146]],
    [0.52, [196, 48, 86]],
    [0.80, [246, 134, 30]],
    [1.0, [255, 245, 190]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    if (t <= stops[i + 1][0]) {
      const f = (t - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
      const a = stops[i][1], b = stops[i + 1][1];
      return `rgb(${Math.round(a[0] + (b[0] - a[0]) * f)},${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)})`;
    }
  }
  return 'rgb(255,245,190)';
}

function hrcToRGB(hrc) {
  const t = Math.max(0, Math.min(1, (hrc - 18) / 48));
  const stops = [
    [0.0, [36, 62, 108]],
    [0.40, [36, 150, 150]],
    [0.75, [226, 184, 56]],
    [1.0, [250, 246, 224]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    if (t <= stops[i + 1][0]) {
      const f = (t - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
      const a = stops[i][1], b = stops[i + 1][1];
      return `rgb(${Math.round(a[0] + (b[0] - a[0]) * f)},${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)})`;
    }
  }
  return 'rgb(250,246,224)';
}

function phaseToRGB(fM, fB, fP, fA) {
  const r = Math.round(215 * fM + 242 * fB + 62 * fP + 245 * fA);
  const g = Math.round(245 * fM + 184 * fB + 108 * fP + 88 * fA);
  const b = Math.round(255 * fM + 58 * fB + 174 * fP + 42 * fA);
  return `rgb(${Math.min(255, r)},${Math.min(255, g)},${Math.min(255, b)})`;
}

function carbonToRGB(c) {
  const t = Math.max(0, Math.min(1, (c - 0.15) / 0.85));
  const r = Math.round(58 + 185 * t);
  const g = Math.round(130 + 50 * (1 - Math.abs(t - 0.5) * 2) - 45 * t);
  const b = Math.round(196 - 140 * t);
  return `rgb(${r},${g},${b})`;
}

// ============================================================
// 1. High-Res Cross-Section Inspector (2D Blade Slice)
// ============================================================

export function drawCrossSection(canvas, sim, viewState, fieldMode = 'phase') {
  const { ctx, w, h } = setupCanvas(canvas);
  const th = getThemeColors();
  ctx.clearRect(0, 0, w, h);

  const NY = sim.CS_NY;
  const NZ = sim.CS_NZ;
  const cx = w * 0.44;
  const topY = 26;
  const botY = h - 26;
  const bladeH = Math.max(80, botY - topY);

  // Compute physical aspect scale (amplify thickness 2.4x so interior shingane/kawagane layers are clearly legible!)
  const maxHalfH = Math.max(...sim.csHalfH);
  const halfScaleX = Math.min(w * 0.24, bladeH * 0.26) / Math.max(0.0005, maxHalfH);

  // Draw boiling regime halo / clay outer layer along the blade perimeter
  for (let iy = 0; iy < NY - 1; iy++) {
    const v0 = iy / (NY - 1);
    const v1 = (iy + 1) / (NY - 1);
    // y goes from bottom (刃先 v=0) to top (棟 v=1)
    const y0 = botY - v0 * bladeH;
    const y1 = botY - v1 * bladeH;
    const x0 = sim.csHalfH[iy] * halfScaleX;
    const x1 = sim.csHalfH[iy + 1] * halfScaleX;

    // Clay layer visual (if clay > 0.05mm)
    const clayMm = sim.csClay[iy];
    if (clayMm > 0.05) {
      const cOff0 = Math.min(26, clayMm * 5.2);
      const cOff1 = Math.min(26, sim.csClay[iy + 1] * 5.2);
      ctx.fillStyle = 'rgba(176, 148, 108, 0.58)';
      // Right side clay
      ctx.beginPath();
      ctx.moveTo(cx + x0, y0); ctx.lineTo(cx + x0 + cOff0, y0);
      ctx.lineTo(cx + x1 + cOff1, y1); ctx.lineTo(cx + x1, y1);
      ctx.closePath(); ctx.fill();
      // Left side clay
      ctx.beginPath();
      ctx.moveTo(cx - x0, y0); ctx.lineTo(cx - x0 - cOff0, y0);
      ctx.lineTo(cx - x1 - cOff1, y1); ctx.lineTo(cx - x1, y1);
      ctx.closePath(); ctx.fill();
    }

    // Boiling boundary layer indicator outside surface
    const reg = viewState.csRegime[iy];
    const Tsurf = viewState.csT[iy * NZ + (NZ - 1)];
    if (Tsurf > sim.params.bathTemp + 25 && viewState.immersionProgress > 0.05) {
      const padBase = clayMm > 0.05 ? Math.min(26, clayMm * 5.2) : 0;
      const bThick = reg === 3 ? 11 : (reg === 2 ? 9 : (reg === 1 ? 8 : 4));
      const bCol = reg === 3 ? 'rgba(186, 168, 245, 0.36)'
        : (reg === 2 ? 'rgba(250, 168, 46, 0.45)'
        : (reg === 1 ? 'rgba(36, 214, 235, 0.48)' : 'rgba(56, 130, 210, 0.20)'));
      ctx.fillStyle = bCol;
      for (const sgn of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + sgn * (x0 + padBase), y0);
        ctx.lineTo(cx + sgn * (x0 + padBase + bThick), y0);
        ctx.lineTo(cx + sgn * (x1 + padBase + bThick), y1);
        ctx.lineTo(cx + sgn * (x1 + padBase), y1);
        ctx.closePath(); ctx.fill();
      }
    }
  }

  // Draw steel interior grid cells mirrored left & right
  for (let iy = 0; iy < NY - 1; iy++) {
    const v0 = iy / (NY - 1);
    const v1 = (iy + 1) / (NY - 1);
    const y0 = botY - v0 * bladeH;
    const y1 = botY - v1 * bladeH;
    const hw0 = sim.csHalfH[iy] * halfScaleX;
    const hw1 = sim.csHalfH[iy + 1] * halfScaleX;

    for (let iz = 0; iz < NZ - 1; iz++) {
      const w0 = iz / (NZ - 1);
      const w1 = (iz + 1) / (NZ - 1);
      const idx = iy * NZ + iz;

      let col;
      if (fieldMode === 'temp') {
        col = tempToRGB(viewState.csT[idx]);
      } else if (fieldMode === 'hrc') {
        col = hrcToRGB(viewState.csHRC[idx]);
      } else if (fieldMode === 'carbon') {
        col = carbonToRGB(sim.csCarbon[idx]);
      } else {
        col = phaseToRGB(viewState.csFM[idx], viewState.csFB[idx], viewState.csFP[idx], viewState.csFA[idx]);
      }

      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      ctx.lineWidth = 0.8;
      for (const sgn of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + sgn * hw0 * w0, y0);
        ctx.lineTo(cx + sgn * hw0 * w1, y0);
        ctx.lineTo(cx + sgn * hw1 * w1, y1);
        ctx.lineTo(cx + sgn * hw1 * w0, y1);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  // Crisp steel outline
  ctx.strokeStyle = th.fg;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let iy = 0; iy < NY; iy++) {
    const y = botY - (iy / (NY - 1)) * bladeH;
    const x = cx + sim.csHalfH[iy] * halfScaleX;
    if (iy === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  for (let iy = NY - 1; iy >= 0; iy--) {
    const y = botY - (iy / (NY - 1)) * bladeH;
    const x = cx - sim.csHalfH[iy] * halfScaleX;
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();

  // Annotations on right side
  const infoX = Math.max(cx + maxHalfH * halfScaleX + 34, w * 0.64);
  ctx.font = '600 11px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';

  const regNames = ['対流', '核沸騰', '遷移沸騰', '膜沸騰'];
  const edgeIdx = 0;
  const midIdx = Math.floor(NY * 0.5) * NZ + (NZ - 1);
  const spineIdx = (NY - 1) * NZ + 0;

  const drawCallout = (label, yPos, valStr, subStr, accent) => {
    ctx.strokeStyle = th.grid;
    ctx.beginPath();
    ctx.moveTo(cx + maxHalfH * halfScaleX + 8, yPos);
    ctx.lineTo(infoX - 6, yPos);
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.fillText(label, infoX, yPos - 2);
    ctx.fillStyle = th.fg;
    ctx.font = '700 11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(valStr, infoX, yPos + 12);
    ctx.fillStyle = th.muted;
    ctx.font = '500 10px system-ui, sans-serif';
    ctx.fillText(subStr, infoX, yPos + 24);
    ctx.font = '600 11px system-ui, -apple-system, sans-serif';
  };

  drawCallout(
    '棟（背側）',
    topY + 12,
    `${viewState.csT[spineIdx].toFixed(0)}°C / ${viewState.csHRC[spineIdx].toFixed(1)} HRC`,
    `M ${(viewState.csFM[spineIdx] * 100).toFixed(0)}% · ${regNames[viewState.csRegime[NY - 1]]}`,
    '#60a5fa'
  );

  drawCallout(
    '平地（鎬付近）',
    topY + bladeH * 0.45,
    `${viewState.csT[midIdx].toFixed(0)}°C / ${viewState.csHRC[midIdx].toFixed(1)} HRC`,
    `C ${(sim.csCarbon[Math.floor(NY * 0.5) * NZ] * 100 / 100).toFixed(2)}% · ${regNames[viewState.csRegime[Math.floor(NY * 0.5)]]}`,
    '#f59e0b'
  );

  drawCallout(
    '刃先（切刃）',
    botY - 18,
    `${viewState.csT[edgeIdx].toFixed(0)}°C / ${viewState.csHRC[edgeIdx].toFixed(1)} HRC`,
    `M ${(viewState.csFM[edgeIdx] * 100).toFixed(0)}% · ${regNames[viewState.csRegime[0]]}`,
    '#f97316'
  );

  // Header & legend
  ctx.fillStyle = th.muted;
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'left';
  const modeLabel = { phase: '金属組織 (M/B/P/γ)', temp: '断面温度分布 (°C)', hrc: '断面硬度 (HRC)', carbon: '炭素量・鍛え構造 (%C)' }[fieldMode];
  ctx.fillText(`断面: ${modeLabel}`, 10, 15);
}

// ============================================================
// 2. Longitudinal Polished Hamon & Utsuri Strip
// ============================================================

export function drawHamonStrip(canvas, sim, viewState, compareSim = null, compareView = null) {
  const { ctx, w, h } = setupCanvas(canvas);
  const th = getThemeColors();
  ctx.clearRect(0, 0, w, h);

  const items = compareSim && compareView
    ? [{ label: '① 裸焼き（研ぎ上がり予測）', sim, vs: viewState }, { label: '② 土置き（研ぎ上がり予測）', sim: compareSim, vs: compareView }]
    : [{ label: sim.params.useClay ? '研ぎ上がり刃文予測（土置き）' : '研ぎ上がり刃文予測（裸焼き）', sim, vs: viewState }];

  const padX = 16;
  const usableW = w - padX * 2;
  const rowH = h / items.length;

  items.forEach((item, rIdx) => {
    const { sim: s, vs } = item;
    const topY = rIdx * rowH + 22;
    const stripH = Math.max(36, rowH - 34);

    ctx.fillStyle = th.muted;
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(item.label, padX, topY - 7);

    // Draw blade silhouette filled with realistic polished steel + hamon + nioi-guchi + utsuri
    const NX = s.NX;
    const NY = s.NY;
    for (let ix = 0; ix < NX - 1; ix++) {
      const u0 = ix / (NX - 1);
      const u1 = (ix + 1) / (NX - 1);
      const x0 = padX + u0 * usableW;
      const x1 = padX + u1 * usableW;
      const wRat0 = bladeWidthRatio(u0, s.params);
      const wRat1 = bladeWidthRatio(u1, s.params);

      for (let iy = 0; iy < NY - 1; iy++) {
        const v0 = iy / (NY - 1);
        const v1 = (iy + 1) / (NY - 1);
        const idx = ix * NY + iy;

        const fM = vs.fM[idx];
        const uts = vs.utsuriIntensity[idx];
        const nie = vs.nieIntensity[idx];

        // Visual polish tone: dark blue-grey ji (68..95), bright frosty white yakiba (195..238), smoky utsuri (+32)
        const hamon = Math.max(0, Math.min(1, (fM - 0.30) / 0.40));
        const nioi = Math.exp(-Math.pow((fM - 0.50) / 0.16, 2));
        const shinogi = v0 > 0.68 ? 1 : 0;

        let lum = 76 + hamon * 138 + nioi * 34 + uts * (1 - hamon) * (1 - shinogi * 0.7) * 44;
        if (shinogi) lum = lum * 0.65 + 148 * 0.35;
        // Subtle deterministic nie sparkle
        const hash = Math.abs(Math.sin(ix * 12.9898 + iy * 78.233) * 43758.5453) % 1;
        if (hash > 0.75 && nie > 0.2) lum += nie * 35;

        const cR = Math.min(250, Math.round(lum * 0.96));
        const cG = Math.min(252, Math.round(lum * 0.98));
        const cB = Math.min(255, Math.round(lum * 1.03));

        // Spine at top (v=1 -> topY), Edge at bottom (v=0 -> topY + stripH * wRat)
        const y0a = topY + (1 - v0) * stripH * wRat0;
        const y0b = topY + (1 - v1) * stripH * wRat0;
        const y1a = topY + (1 - v0) * stripH * wRat1;
        const y1b = topY + (1 - v1) * stripH * wRat1;

        ctx.fillStyle = `rgb(${cR},${cG},${cB})`;
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(x0, y0a); ctx.lineTo(x1, y1a);
        ctx.lineTo(x1, y1b); ctx.lineTo(x0, y0b);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // Shinogi ridge line
    if (s.params.tsukurikomi === 'shinogi') {
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let ix = 0; ix < NX; ix++) {
        const u = ix / (NX - 1);
        const x = padX + u * usableW;
        const y = topY + (1 - 0.68) * stripH * bladeWidthRatio(u, s.params);
        if (ix === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Slice position vertical marker
    const sliceX = padX + (s.sliceIndex / (NX - 1)) * usableW;
    ctx.strokeStyle = 'rgba(245, 185, 58, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(sliceX, topY - 2);
    ctx.lineTo(sliceX, topY + stripH + 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Hagire crack indicator
    if (vs.hagireOccurred && vs.hagireLocationU >= 0) {
      const cxCrack = padX + vs.hagireLocationU * usableW;
      const wRat = bladeWidthRatio(vs.hagireLocationU, s.params);
      const yEdge = topY + stripH * wRat;
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cxCrack, yEdge);
      ctx.lineTo(cxCrack - 3, yEdge - stripH * wRat * 0.36);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.fillText('刃切れ', cxCrack + 4, yEdge - 4);
    }
  });
}

// ============================================================
// 3. Dynamic CCT Diagram + Live Cooling Trajectories
// ============================================================

export function drawCCTDiagram(canvas, sim, currentTime, compareSim = null) {
  const { ctx, w, h } = setupCanvas(canvas);
  const th = getThemeColors();
  ctx.clearRect(0, 0, w, h);

  const pad = { l: 48, r: 18, t: 24, b: 32 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  const logTmin = Math.log10(0.08);
  const logTmax = Math.log10(60);
  const Tmin = 0, Tmax = 950;

  const xOf = (t) => pad.l + ((Math.log10(Math.max(0.08, t)) - logTmin) / (logTmax - logTmin)) * pw;
  const yOf = (T) => pad.t + (1 - (T - Tmin) / (Tmax - Tmin)) * ph;

  // Gridlines
  ctx.strokeStyle = th.grid;
  ctx.lineWidth = 1;
  ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
  ctx.fillStyle = th.muted;

  for (let T = 0; T <= 900; T += 150) {
    const y = yOf(T);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${T}°C`, pad.l - 6, y + 3);
  }
  for (const tTick of [0.1, 0.3, 1, 3, 10, 30]) {
    const x = xOf(tTick);
    ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillText(`${tTick}s`, x, h - pad.b + 14);
  }

  // Generate dynamic CCT curves
  const cct = generateCCTDiagram(sim.params);

  // Shaded Pearlite (P) nose region
  if (cct.pearliteStart.length > 2) {
    ctx.fillStyle = 'rgba(59, 130, 246, 0.14)';
    ctx.beginPath();
    cct.pearliteStart.forEach((pt, i) => {
      const x = Math.min(w - pad.r, xOf(pt.t)), y = yOf(pt.T);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    for (let i = cct.pearliteFinish.length - 1; i >= 0; i--) {
      const pt = cct.pearliteFinish[i];
      ctx.lineTo(Math.min(w - pad.r, xOf(pt.t)), yOf(pt.T));
    }
    ctx.closePath(); ctx.fill();

    ctx.strokeStyle = 'rgba(59, 130, 246, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    cct.pearliteStart.forEach((pt, i) => {
      const x = Math.min(w - pad.r, xOf(pt.t)), y = yOf(pt.T);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    const midP = cct.pearliteStart[Math.floor(cct.pearliteStart.length * 0.45)];
    ctx.fillStyle = '#3b82f6';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('P (パーライト)', Math.min(w - pad.r - 85, xOf(midP.t) + 6), yOf(midP.T));
  }

  // Shaded Bainite (B) region
  if (cct.bainiteStart.length > 2) {
    ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
    ctx.beginPath();
    cct.bainiteStart.forEach((pt, i) => {
      const x = Math.min(w - pad.r, xOf(pt.t)), y = yOf(pt.T);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    for (let i = cct.bainiteFinish.length - 1; i >= 0; i--) {
      const pt = cct.bainiteFinish[i];
      ctx.lineTo(Math.min(w - pad.r, xOf(pt.t)), yOf(pt.T));
    }
    ctx.closePath(); ctx.fill();

    ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    cct.bainiteStart.forEach((pt, i) => {
      const x = Math.min(w - pad.r, xOf(pt.t)), y = yOf(pt.T);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    const midB = cct.bainiteStart[Math.floor(cct.bainiteStart.length * 0.45)];
    ctx.fillStyle = '#f59e0b';
    ctx.fillText('B (ベイナイト)', Math.min(w - pad.r - 85, xOf(midB.t) + 6), yOf(midB.T));
  }

  // Critical temperature horizontal lines: Ac1, Ms, Mf
  const drawHLine = (T, label, color) => {
    if (T < 10 || T > 930) return;
    const y = yOf(T);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.font = '600 10px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${label} ${T.toFixed(0)}°C`, w - pad.r - 4, y - 3);
  };
  drawHLine(cct.Ac1, 'Ac1', 'rgba(248, 113, 113, 0.7)');
  drawHLine(cct.Ms, 'Ms (マルテンサイト開始)', 'rgba(34, 211, 238, 0.85)');
  if (cct.Mf > 10) drawHLine(cct.Mf, 'Mf', 'rgba(34, 211, 238, 0.5)');

  // Plot cooling curves up to currentTime
  const plotCooling = (hist, key, color, dashed = false) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = dashed ? 1.5 : 2.2;
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    let lastX = null, lastY = null;
    for (let i = 0; i < hist.length; i++) {
      const hPt = hist[i];
      if (hPt.t > currentTime + 0.05) break;
      const x = xOf(Math.max(0.08, hPt.t));
      const y = yOf(hPt[key]);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      lastX = x; lastY = y;
    }
    ctx.stroke();
    ctx.setLineDash([]);
    if (lastX !== null && !dashed) {
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(lastX, lastY, 4, 0, Math.PI * 2); ctx.fill();
    }
  };

  if (compareSim) {
    plotCooling(compareSim.history, 'tEdge', 'rgba(56, 189, 248, 0.65)', true);
    plotCooling(compareSim.history, 'tSpine', 'rgba(148, 163, 184, 0.65)', true);
  }
  plotCooling(sim.history, 'tEdge', '#f97316', false);
  plotCooling(sim.history, 'tMid', '#eab308', false);
  plotCooling(sim.history, 'tSpine', '#38bdf8', false);

  // Legend
  ctx.font = '600 10px system-ui, sans-serif';
  ctx.textAlign = 'left';
  const lx = pad.l + 6, ly = 14;
  ctx.fillStyle = '#f97316'; ctx.fillText('● 刃先', lx, ly);
  ctx.fillStyle = '#eab308'; ctx.fillText('● 平地', lx + 46, ly);
  ctx.fillStyle = '#38bdf8'; ctx.fillText('● 棟', lx + 92, ly);
  if (compareSim) {
    ctx.fillStyle = th.muted; ctx.fillText('--- 土置き比較', lx + 132, ly);
  }
  ctx.fillStyle = th.muted;
  ctx.textAlign = 'center';
  ctx.fillText('冷却時間 t (秒・対数軸)', pad.l + pw / 2, h - 4);
}

// ============================================================
// 4. Nukiyama Boiling Heat Transfer Curve
// ============================================================

export function drawBoilingCurve(canvas, sim, viewState, compareSim = null, compareView = null) {
  const { ctx, w, h } = setupCanvas(canvas);
  const th = getThemeColors();
  ctx.clearRect(0, 0, w, h);

  const pad = { l: 54, r: 16, t: 24, b: 32 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  const logDTmin = Math.log10(10);
  const logDTmax = Math.log10(950);
  const logHmin = Math.log10(180);
  const logHmax = Math.log10(32000);

  const xOf = (dT) => pad.l + ((Math.log10(Math.max(10, dT)) - logDTmin) / (logDTmax - logDTmin)) * pw;
  const yOf = (htc) => pad.t + (1 - (Math.log10(Math.max(180, htc)) - logHmin) / (logHmax - logHmin)) * ph;

  // Grid
  ctx.strokeStyle = th.grid;
  ctx.lineWidth = 1;
  ctx.font = '500 10px ui-monospace, monospace';
  ctx.fillStyle = th.muted;

  for (const hTick of [300, 1000, 3000, 10000, 25000]) {
    const y = yOf(hTick);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(hTick >= 1000 ? `${hTick / 1000}k` : `${hTick}`, pad.l - 6, y + 3);
  }
  for (const dtTick of [20, 50, 100, 250, 500, 800]) {
    const x = xOf(dtTick);
    ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillText(`${dtTick}K`, x, h - pad.b + 14);
  }

  // Subtle regime zone labels at bottom of plot
  const zones = [
    { dT: 32, lbl: '自然対流', col: 'rgba(59,130,246,0.10)' },
    { dT: 165, lbl: '核沸騰', col: 'rgba(34,211,238,0.10)' },
    { dT: 360, lbl: '遷移沸騰', col: 'rgba(245,158,11,0.10)' },
    { dT: 680, lbl: '膜沸騰(ライデンフロスト)', col: 'rgba(167,139,250,0.10)' },
  ];
  ctx.font = '600 9.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  zones.forEach((z) => {
    ctx.fillStyle = th.muted;
    ctx.fillText(z.lbl, xOf(z.dT), h - pad.b - 6);
  });

  // Generate curves
  const data = generateBoilingCurveData(sim.params);
  const drawCurve = (pts, color, width = 2, dashed = false) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    pts.forEach((pt, i) => {
      const x = xOf(pt.dT), y = yOf(pt.h);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  };

  drawCurve(data.claySpineCurve, 'rgba(148, 163, 184, 0.72)', 1.5, true);
  drawCurve(data.clayEdgeCurve, 'rgba(34, 211, 238, 0.75)', 1.7, true);
  drawCurve(data.bareCurve, '#a78bfa', 2.2, false);
  drawCurve(data.bareEdgeCurve, '#f97316', 2.4, false);

  // Live operating dots for Edge & Spine
  const ix = sim.sliceIndex;
  const drawDot = (Tsurf, clayMm, edgeSharp, label, color, paramsObj) => {
    const dT = Math.max(10, Tsurf - paramsObj.bathTemp);
    const ht = computeSurfaceHeatTransfer(Tsurf, clayMm, paramsObj, edgeSharp);
    const x = xOf(dT), y = yOf(ht.h);
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = th.fg;
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, Math.min(w - pad.r - 45, x + 8), y + 3);
  };

  const tEdge = viewState.T[ix * sim.NY + 0];
  const tSpine = viewState.T[ix * sim.NY + (sim.NY - 1)];
  drawDot(tEdge, sim.clay[ix * sim.NY + 0], 0.85, '刃先', '#f97316', sim.params);
  drawDot(tSpine, sim.clay[ix * sim.NY + (sim.NY - 1)], 0.0, '棟', '#a78bfa', sim.params);

  if (compareSim && compareView) {
    const tEdgeC = compareView.T[ix * compareSim.NY + 0];
    drawDot(tEdgeC, compareSim.clay[ix * compareSim.NY + 0], 0.85, '土・刃', '#22d3ee', compareSim.params);
  }

  // Legend
  ctx.font = '600 10px system-ui, sans-serif';
  ctx.textAlign = 'left';
  const ly = 14;
  ctx.fillStyle = '#f97316'; ctx.fillText('━ 裸・刃先', pad.l, ly);
  ctx.fillStyle = '#a78bfa'; ctx.fillText('━ 裸・平地/棟', pad.l + 68, ly);
  ctx.fillStyle = '#22d3ee'; ctx.fillText('┅ 土・刃先', pad.l + 152, ly);
  ctx.fillStyle = '#94a3b8'; ctx.fillText('┅ 土・棟(厚土)', pad.l + 218, ly);

  ctx.fillStyle = th.muted;
  ctx.textAlign = 'center';
  ctx.fillText('表面過熱度 ΔT = Tsurf − Tbath (K・対数軸)', pad.l + pw / 2, h - 4);
  ctx.save();
  ctx.translate(13, pad.t + ph / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('熱伝達率 h (W/m²K)', 0, 0);
  ctx.restore();
}

// ============================================================
// 5. Sori (逆反り → 正反り) & Stress / Hagire Time-Series
// ============================================================

export function drawSoriStressChart(canvas, sim, currentTime, compareSim = null) {
  const { ctx, w, h } = setupCanvas(canvas);
  const th = getThemeColors();
  ctx.clearRect(0, 0, w, h);

  const pad = { l: 48, r: 44, t: 20, b: 26 };
  const pw = w - pad.l - pad.r;
  const gap = 22;
  const topH = (h - pad.t - pad.b - gap) * 0.54;
  const botTop = pad.t + topH + gap;
  const botH = (h - pad.t - pad.b - gap) * 0.46;

  const maxT = 20.0;
  const xOf = (t) => pad.l + (Math.min(maxT, t) / maxT) * pw;

  // --- TOP PANEL: ΔSori (mm) ---
  const sMin = -28, sMax = 24;
  const ySori = (s) => pad.t + (1 - (Math.max(sMin, Math.min(sMax, s)) - sMin) / (sMax - sMin)) * topH;

  // Shaded 逆反り (negative) vs 正反り (positive) bands
  const yZero = ySori(0);
  ctx.fillStyle = 'rgba(59, 130, 246, 0.06)';
  ctx.fillRect(pad.l, yZero, pw, pad.t + topH - yZero);
  ctx.fillStyle = 'rgba(249, 115, 22, 0.06)';
  ctx.fillRect(pad.l, pad.t, pw, yZero - pad.t);

  ctx.strokeStyle = th.grid;
  ctx.lineWidth = 1;
  ctx.font = '500 10px ui-monospace, monospace';
  ctx.fillStyle = th.muted;
  for (const tick of [-20, -10, 0, 10, 20]) {
    const y = ySori(tick);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${tick > 0 ? '+' : ''}${tick}`, pad.l - 6, y + 3);
  }
  ctx.strokeStyle = th.muted;
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(pad.l, yZero); ctx.lineTo(w - pad.r, yZero); ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = '600 10px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f97316'; ctx.fillText('↑ 正反り (+mm)', pad.l + 6, pad.t + 12);
  ctx.fillStyle = '#60a5fa'; ctx.fillText('↓ 逆反り (-mm)', pad.l + 6, pad.t + topH - 4);

  const plotLine = (hist, fnY, color, width = 2, dashed = false) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (let i = 0; i < hist.length; i++) {
      const x = xOf(hist[i].t);
      const y = fnY(hist[i]);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  };

  if (compareSim) {
    plotLine(compareSim.history, (d) => ySori(d.deltaSoriMm), '#38bdf8', 1.8, true);
  }
  plotLine(sim.history, (d) => ySori(d.deltaSoriMm), '#f97316', 2.4, false);

  // --- BOTTOM PANEL: Hagire Risk (%) & Edge Stress ---
  const rMax = 140;
  const yRisk = (r) => botTop + (1 - Math.min(rMax, Math.max(0, r)) / rMax) * botH;

  ctx.strokeStyle = th.grid;
  for (const tick of [0, 50, 100]) {
    const y = yRisk(tick);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    ctx.fillStyle = th.muted;
    ctx.textAlign = 'right';
    ctx.fillText(`${tick}%`, pad.l - 6, y + 3);
  }
  // 100% Hagire fracture limit line
  const y100 = yRisk(100);
  ctx.strokeStyle = 'rgba(239, 68, 68, 0.78)';
  ctx.setLineDash([4, 3]);
  ctx.beginPath(); ctx.moveTo(pad.l, y100); ctx.lineTo(w - pad.r, y100); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#ef4444';
  ctx.textAlign = 'right';
  ctx.fillText('刃切れ限界 100%', w - pad.r - 4, y100 - 3);

  if (compareSim) {
    plotLine(compareSim.history, (d) => yRisk(d.hagireRisk), '#38bdf8', 1.6, true);
  }
  plotLine(sim.history, (d) => yRisk(d.hagireRisk), '#ef4444', 2.2, false);

  // Time axis labels
  ctx.fillStyle = th.muted;
  ctx.font = '500 10px ui-monospace, monospace';
  ctx.textAlign = 'center';
  for (let t = 0; t <= 20; t += 5) {
    ctx.fillText(`${t}s`, xOf(t), h - 8);
  }

  // Live cursor line
  const xCur = xOf(currentTime);
  ctx.strokeStyle = 'rgba(245, 185, 58, 0.85)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(xCur, pad.t);
  ctx.lineTo(xCur, botTop + botH);
  ctx.stroke();

  // Panel headers
  ctx.font = '600 10px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = th.fg;
  ctx.fillText('反り変化 ΔSori (mm)', pad.l, 13);
  ctx.fillText('刃切れリスク推移 (%)', pad.l, botTop - 6);
  if (compareSim) {
    ctx.fillStyle = '#38bdf8';
    ctx.textAlign = 'right';
    ctx.fillText('--- 土置き比較', w - pad.r, 13);
  }
}
