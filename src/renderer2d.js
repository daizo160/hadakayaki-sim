/**
 * High-Clarity 2D Side-Elevation Japanese Sword & Quench Tank Renderer
 * Pure Canvas 2D — razor-sharp, zero WebGL dependencies, works identically on every browser & mobile device.
 *
 * Features:
 * - True-scale 75cm Tachi profile (元幅35mm → 先幅24mm 踏ん張り, 鎬筋, 横手, 切先, 反り付き太刀茎)
 * - Live curvature bending (逆反り → 正反り) with horizontal reference chord & sori sagitta measurement arrow
 * - 6 visualization modes: Realistic (火色 glow / 焼刃土 / 研ぎ上がり刃文・匂口・沸・映り),
 *   Temperature, Microstructure Phase, HRC Hardness, Residual Stress, Boiling Regime
 * - Translucent quench tank (水舟), animated water ripples, Leidenfrost vapor shimmer, and boiling bubbles/steam
 * - Interactive 2D pan & zoom + focus presets (全体 / 刃先拡大 / 切先 / 反り計測)
 * - Stacked side-by-side Dual-Blade comparison mode (① 裸焼き vs ② 土置き)
 */

import {
  bladeWidthRatio,
  QUENCH_MEDIA,
} from './physics.js';

function fillRoundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
  ctx.fill();
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function blackbodyRGB(T) {
  if (T < 470) return [0, 0, 0];
  const t = clamp((T - 470) / 480, 0, 1);
  const r = clamp(Math.pow(Math.max(1e-5, t * 1.48), 0.72), 0, 1);
  const g = t > 0.27 ? clamp(Math.pow((t - 0.27) / 0.73, 1.55) * 0.94, 0, 1) : 0;
  const b = t > 0.60 ? clamp(Math.pow((t - 0.60) / 0.40, 2.2) * 0.72, 0, 1) : 0;
  const inten = Math.pow(Math.max(1e-5, t), 1.10) * 1.50;
  return [r * inten, g * inten, b * inten];
}

function thermalRGB(T) {
  const t = clamp((T - 20) / 880, 0, 1);
  const stops = [
    [0.00, [20, 28, 72]],
    [0.25, [66, 36, 144]],
    [0.50, [192, 46, 86]],
    [0.78, [246, 134, 30]],
    [1.00, [255, 245, 190]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    if (t <= stops[i + 1][0]) {
      const f = (t - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
      const a = stops[i][1], b = stops[i + 1][1];
      return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
    }
  }
  return [255, 245, 190];
}

function hrcRGB(hrc) {
  const t = clamp((hrc - 18) / 48, 0, 1);
  const stops = [
    [0.00, [36, 62, 108]],
    [0.38, [36, 148, 148]],
    [0.75, [224, 184, 56]],
    [1.00, [250, 245, 224]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    if (t <= stops[i + 1][0]) {
      const f = (t - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
      const a = stops[i][1], b = stops[i + 1][1];
      return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
    }
  }
  return [250, 245, 224];
}

function stressRGB(sig) {
  const t = clamp(sig / 520, -1, 1);
  if (t < 0) {
    const a = -t;
    return [lerp(62, 32, a), lerp(68, 132, a), lerp(78, 242, a)];
  }
  return [lerp(62, 245, t), lerp(68, 50, t), lerp(78, 46, t)];
}

function boilingRGB(reg) {
  if (reg > 2.5) return [194, 174, 245]; // 膜沸騰
  if (reg > 1.5) return [250, 168, 46];  // 遷移沸騰
  if (reg > 0.5) return [36, 214, 235];  // 核沸騰
  return [38, 92, 168];                  // 自然対流
}

export class SwordRenderer2D {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');

    this.viewMode = 0; // 0=realistic, 1=temp, 2=phase, 3=hrc, 4=stress, 5=boiling
    this.polishFactor = 0.0;
    this.showTank = true;
    this.animTime = 0;

    // 2D Camera (zoom & normalized pan offset)
    this.zoom = 1.0;
    this.panX = 0.0; // in pixels at zoom=1
    this.panY = 0.0;
    this.showSoriGuide = true;

    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;

    // Boiling bubbles & rising steam particle pool (in normalized blade-stage coords)
    this.MAX_PARTICLES = 280;
    this.particles = [];
    for (let i = 0; i < this.MAX_PARTICLES; i++) {
      this.particles.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 4, kind: 0 });
    }

    this._bindControls();
  }

  _bindControls() {
    const el = this.canvas;
    const onDown = (e) => {
      this._dragging = true;
      const pt = e.touches ? e.touches[0] : e;
      this._lastX = pt.clientX;
      this._lastY = pt.clientY;
    };
    const onMove = (e) => {
      if (!this._dragging) return;
      const pt = e.touches ? e.touches[0] : e;
      const dx = pt.clientX - this._lastX;
      const dy = pt.clientY - this._lastY;
      this._lastX = pt.clientX;
      this._lastY = pt.clientY;
      this.panX = clamp(this.panX + dx / this.zoom, -420, 420);
      this.panY = clamp(this.panY + dy / this.zoom, -220, 220);
    };
    const onUp = () => { this._dragging = false; };
    const onWheel = (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      this.zoom = clamp(this.zoom * factor, 0.85, 4.2);
      if (this.zoom <= 1.02) {
        this.panX *= 0.85;
        this.panY *= 0.85;
      }
    };

    el.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onDown, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onUp);
  }

  setCameraPreset(preset) {
    if (preset === 'full') {
      this.zoom = 1.0; this.panX = 0; this.panY = 0; this.showSoriGuide = true;
    } else if (preset === 'edge') {
      this.zoom = 2.4; this.panX = -35; this.panY = -14; this.showSoriGuide = false;
    } else if (preset === 'kissaki') {
      this.zoom = 2.8; this.panX = -255; this.panY = 10; this.showSoriGuide = false;
    } else if (preset === 'profile') {
      this.zoom = 1.08; this.panX = 0; this.panY = 0; this.showSoriGuide = true;
    }
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(120, Math.floor(rect.width * dpr));
    const h = Math.max(100, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    return { dpr, w: rect.width, h: rect.height };
  }

  /**
   * Computes exact 2D centerline (cx, cy, angle) & width geometry in screen coordinates (before pan/zoom)
   */
  _computeBlade2D(sim, viewState, centerX, centerY, pxPerMeter, isCompare) {
    const p = sim.params;
    const NX = sim.NX;
    const Lphys = p.lengthCm * 1e-2;
    const dxPhys = Lphys / (NX - 1);

    // Slight vertical visual width boost (1.45x) so 35mm -> 24mm fumbari, shinogi, hamon & utsuri are effortlessly legible
    const widthBoost = isCompare ? 1.32 : 1.55;
    const soriBoost = 1.35; // gentle readability amplification while keeping exact numeric readout in mm

    const cx = new Float64Array(NX);
    const cy = new Float64Array(NX);
    const ang = new Float64Array(NX);

    let theta = 0;
    cx[0] = 0; cy[0] = 0; ang[0] = 0;
    for (let ix = 1; ix < NX; ix++) {
      const kMid = 0.5 * (viewState.kappa[ix - 1] + viewState.kappa[ix]) * soriBoost;
      theta += kMid * dxPhys;
      ang[ix] = theta;
      cx[ix] = cx[ix - 1] + Math.cos(theta) * dxPhys * pxPerMeter;
      // Screen Y is downward, so positive curvature (curving UP toward spine) decreases screen Y!
      cy[ix] = cy[ix - 1] - Math.sin(theta) * dxPhys * pxPerMeter;
    }

    // Level the chord horizontally between moto (ix=0) and tip (ix=NX-1)
    const chordAngle = Math.atan2(cy[NX - 1] - cy[0], cx[NX - 1] - cx[0]);
    const cosC = Math.cos(-chordAngle);
    const sinC = Math.sin(-chordAngle);
    const midX = 0.5 * (cx[0] + cx[NX - 1]);
    const midY = 0.5 * (cy[0] + cy[NX - 1]);

    // Plunge drop into quench tank at start of quench
    const plungeDrop = (1.0 - viewState.immersionProgress) * (isCompare ? 42 : 58);
    const entryTilt = (1.0 - viewState.immersionProgress) * (p.entryMode === 'tip_first' ? 0.24 : 0.0);
    const cosE = Math.cos(entryTilt);
    const sinE = Math.sin(entryTilt);

    const sx = new Float64Array(NX);
    const sy = new Float64Array(NX);
    const sAng = new Float64Array(NX);

    // Shift blade right slightly to leave room on the left for the curved Tachi nakago tang
    const tangShiftX = Lphys * pxPerMeter * 0.10;

    for (let ix = 0; ix < NX; ix++) {
      const rx = (cx[ix] - midX) * cosC - (cy[ix] - midY) * sinC;
      const ry = (cx[ix] - midX) * sinC + (cy[ix] - midY) * cosC;
      sx[ix] = centerX + tangShiftX + (rx * cosE - ry * sinE);
      sy[ix] = centerY - plungeDrop + (rx * sinE + ry * cosE);
      // Tangent angle in screen coordinates (positive = upward-right)
      sAng[ix] = ang[ix] + chordAngle - entryTilt;
    }

    // Precompute spine (v=1) & edge (v=0) point arrays & local pixel width
    const wPx = new Float64Array(NX);
    const W0px = (p.widthMm * 1e-3) * pxPerMeter * widthBoost;
    for (let ix = 0; ix < NX; ix++) {
      const u = ix / (NX - 1);
      wPx[ix] = W0px * bladeWidthRatio(u, p);
    }

    // Compute exact screen point at (ix, v) where v=0 is cutting edge (bottom), v=1 is spine (top)
    const ptAt = (ix, v) => {
      // Normal pointing from edge toward spine (upward in screen space = -y)
      const nx = -Math.sin(sAng[ix]);
      const ny = -Math.cos(sAng[ix]);
      const off = (v - 0.45) * wPx[ix];
      return [sx[ix] + nx * off, sy[ix] + ny * off];
    };

    return { sx, sy, sAng, wPx, ptAt, Lpx: Lphys * pxPerMeter, W0px };
  }

  _cellRGB(sim, vs, ix, iy, u, v, waterLevelY, py, medColor) {
    const idx = ix * sim.NY + iy;
    const T = vs.T[idx];
    const fM = vs.fM[idx];
    const fB = vs.fB[idx];
    const fP = vs.fP[idx];
    const fA = vs.fA[idx];
    const hrc = vs.hrc[idx];
    const sig = vs.stress[idx];
    const reg = vs.regime[idx];
    const clay = sim.clay[idx];
    const nie = vs.nieIntensity[idx];
    const uts = vs.utsuriIntensity[idx];

    let r, g, b;

    if (this.viewMode === 0) {
      // REALISTIC MODE: Blackbody Fire Glow -> Forged Steel / Clay -> Polished Sword (研ぎ上がり)
      const polish = this.polishFactor * clamp(1.0 - (T - 120) / 260, 0, 1);

      // 1. Unpolished quench state
      const scaleNoise = (hash2(ix * 1.7, iy * 2.3) - 0.5) * 14;
      const forgedR = 44 + scaleNoise, forgedG = 47 + scaleNoise, forgedB = 53 + scaleNoise;
      const clayMask = clamp(clay / 0.55, 0, 1) * (1 - polish);
      const clayTex = (hash2(ix * 3.1, iy * 1.9) - 0.5) * 20;
      const clayR = 132 + clayTex, clayG = 116 + clayTex, clayB = 94 + clayTex;

      let uR = lerp(forgedR, clayR, clayMask * 0.88);
      let uG = lerp(forgedG, clayG, clayMask * 0.88);
      let uB = lerp(forgedB, clayB, clayMask * 0.88);

      // Blackbody thermal emission (火色), dimmed by insulating clay thickness
      const [br, bg, bb] = blackbodyRGB(T);
      const clayDim = 1.0 / (1.0 + clay * 0.95);
      uR += br * clayDim * 245;
      uG += bg * clayDim * 245;
      uB += bb * clayDim * 245;

      // Subtle Leidenfrost vapor shimmer on hot submerged bare steel
      if (py > waterLevelY && reg > 2.5 && T > 220 && polish < 0.35) {
        const shimmer = 0.5 + 0.5 * Math.sin(u * 42 - this.animTime * 11 + v * 10);
        const sAmp = (1 - polish) * (18 + 20 * shimmer);
        uR += sAmp * 0.78;
        uG += sAmp * 0.95;
        uB += sAmp * 1.15;
      }

      // 2. Polished Japanese Sword (研ぎ上がり)
      const hada = (hash2(ix * 2.1 + Math.sin(v * 18), iy * 3.4) - 0.5) * 16;
      const hamonMask = smoothstep(0.32, 0.68, fM);
      const dNioi = (fM - 0.50) / 0.16;
      const nioiBand = Math.exp(-(dNioi * dNioi));
      const isShinogi = sim.params.tsukurikomi === 'shinogi' ? smoothstep(0.66, 0.70, v) : 0;

      // Dark blue-grey mirror ji vs frosty crystalline silver-white yakiba
      const jiLum = 84 + hada + v * 12;
      const yakibaLum = 208 + hada * 0.45;
      let lum = lerp(jiLum, yakibaLum, hamonMask * 0.88);

      // Glowing nioi-guchi border
      lum += nioiBand * 44;

      // Misty utsuri band along mid-ji
      const utsBand = uts * (1 - hamonMask) * (1 - isShinogi * 0.75) * smoothstep(0.18, 0.35, v);
      lum += utsBand * 46;

      // Burnished mirror shinogi-ji highlight (migaki)
      if (isShinogi > 0) {
        const migaki = 152 + Math.sin(u * 5.0 + 0.8) * 18;
        lum = lerp(lum, migaki, isShinogi * 0.62);
      }

      // Nie crystal sparkle
      const sp = hash2(ix * 7.3, iy * 11.7);
      if (sp > 0.72 && nie > 0.15) {
        lum += Math.pow((sp - 0.72) / 0.28, 2) * nie * 58;
      }

      const pR = lum * 0.95;
      const pG = lum * 0.98;
      const pB = lum * 1.04;

      r = lerp(uR, pR, polish);
      g = lerp(uG, pG, polish);
      b = lerp(uB, pB, polish);

      // Subtle underwater tint when submerged & unpolished
      if (py > waterLevelY && polish < 0.85) {
        const wMix = (1 - polish) * 0.24;
        r = lerp(r, r * (0.65 + medColor[0]) + medColor[0] * 48, wMix);
        g = lerp(g, g * (0.65 + medColor[1]) + medColor[1] * 48, wMix);
        b = lerp(b, b * (0.65 + medColor[2]) + medColor[2] * 48, wMix);
      }
    } else if (this.viewMode === 1) {
      [r, g, b] = thermalRGB(T);
    } else if (this.viewMode === 2) {
      r = 212 * fM + 242 * fB + 62 * fP + 245 * fA;
      g = 245 * fM + 184 * fB + 108 * fP + 88 * fA;
      b = 255 * fM + 58 * fB + 174 * fP + 42 * fA;
    } else if (this.viewMode === 3) {
      [r, g, b] = hrcRGB(hrc);
    } else if (this.viewMode === 4) {
      [r, g, b] = stressRGB(sig);
    } else {
      [r, g, b] = boilingRGB(reg);
    }

    // Gentle highlight gradient across shinogi bevel for crisp 2D metallic legibility
    const bevelShade = sim.params.tsukurikomi === 'shinogi'
      ? (v > 0.68 ? 1.08 : (0.94 + 0.12 * (v / 0.68)))
      : (0.94 + 0.12 * v);

    r = clamp(Math.round(r * bevelShade), 0, 255);
    g = clamp(Math.round(g * bevelShade), 0, 255);
    b = clamp(Math.round(b * bevelShade), 0, 255);
    return `rgb(${r},${g},${b})`;
  }

  _updateParticles(dt, bladesInfo, waterLevelY) {
    let spawnBudget = 12;
    for (const info of bladesInfo) {
      const { sim, viewState, geo } = info;
      if (this.polishFactor > 0.72 || viewState.immersionProgress < 0.05) continue;
      for (let attempt = 0; attempt < 16 && spawnBudget > 0; attempt++) {
        const ix = Math.floor(Math.random() * sim.NX);
        const iy = Math.floor(Math.random() * sim.NY);
        const idx = ix * sim.NY + iy;
        if (!viewState.submerged[idx]) continue;
        const T = viewState.T[idx];
        const reg = viewState.regime[idx];
        if (T < sim.params.bathTemp + 45) continue;

        const prob = reg === 1 ? 0.85 : (reg === 2 ? 0.95 : (reg === 3 ? 0.40 : 0.05));
        if (Math.random() > prob) continue;

        const slot = this.particles.find((pt) => !pt.active);
        if (!slot) break;
        spawnBudget--;

        const [px, py] = geo.ptAt(ix, iy / (sim.NY - 1));
        slot.active = true;
        slot.x = px + (Math.random() - 0.5) * 8;
        slot.y = py + (Math.random() - 0.5) * 6;
        slot.vx = (Math.random() - 0.5) * 18;
        slot.vy = -(reg === 3 ? (24 + Math.random() * 24) : (55 + Math.random() * 65));
        slot.life = 0;
        slot.maxLife = reg === 3 ? (0.65 + Math.random() * 0.45) : (0.45 + Math.random() * 0.55);
        slot.size = reg === 3 ? (5 + Math.random() * 6) : (2.2 + Math.random() * 3.5);
        slot.kind = reg;
      }
    }

    for (const pt of this.particles) {
      if (!pt.active) continue;
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        pt.active = false;
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      if (pt.y < waterLevelY) {
        // Rising expanding steam above water surface
        pt.size += 11 * dt;
        pt.vy *= (1 - 0.5 * dt);
      }
    }
  }

  _drawBlade(ctx, info, waterLevelY, medColor, isCompare, bIdx) {
    const { sim, viewState, geo } = info;
    const p = sim.params;
    const NX = sim.NX;
    const NY = sim.NY;

    // 0. Subtle hot incandescence bloom halo behind blade when glowing > 540°C
    if (this.viewMode === 0 && this.polishFactor < 0.6) {
      const midT = viewState.T[Math.floor(NX * 0.5) * NY + Math.floor(NY * 0.5)];
      if (midT > 540) {
        const [br, bg, bb] = blackbodyRGB(midT);
        const alpha = clamp(((midT - 540) / 340) * 0.24 * (1 - this.polishFactor), 0, 0.26);
        ctx.save();
        ctx.strokeStyle = `rgba(${Math.min(255, Math.round(br * 255))},${Math.min(255, Math.round(bg * 220))},${Math.min(255, Math.round(bb * 180))},${alpha})`;
        ctx.lineWidth = geo.W0px * 1.45;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (let ix = 0; ix < NX; ix++) {
          if (ix === 0) ctx.moveTo(geo.sx[ix], geo.sy[ix]);
          else ctx.lineTo(geo.sx[ix], geo.sy[ix]);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // 1. Curved Tachi Nakago (太刀茎) extending gracefully backward from ix=0
    const tangSteps = 7;
    const tangLen = geo.Lpx * 0.23;
    const tangStep = tangLen / (tangSteps - 1);
    const tangKappa = Math.max(0.25, viewState.kappa[0] * 0.55) / (geo.Lpx / (p.lengthCm * 1e-2));
    const tx = new Float64Array(tangSteps);
    const ty = new Float64Array(tangSteps);
    const tA = new Float64Array(tangSteps);
    tx[0] = geo.sx[0];
    ty[0] = geo.sy[0];
    tA[0] = geo.sAng[0];
    for (let i = 1; i < tangSteps; i++) {
      tA[i] = tA[i - 1] - tangKappa * tangStep;
      const mA = 0.5 * (tA[i - 1] + tA[i]);
      tx[i] = tx[i - 1] - Math.cos(mA) * tangStep;
      ty[i] = ty[i - 1] + Math.sin(mA) * tangStep;
    }

    ctx.beginPath();
    for (let i = 0; i < tangSteps; i++) {
      const tu = i / (tangSteps - 1);
      const wT = geo.W0px * 0.72 * (1 - 0.42 * tu);
      const nx = -Math.sin(tA[i]), ny = -Math.cos(tA[i]);
      const px = tx[i] + nx * (0.55 * wT), py = ty[i] + ny * (0.55 * wT);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    for (let i = tangSteps - 1; i >= 0; i--) {
      const tu = i / (tangSteps - 1);
      const wT = geo.W0px * 0.72 * (1 - 0.42 * tu);
      const nx = -Math.sin(tA[i]), ny = -Math.cos(tA[i]);
      const px = tx[i] - nx * (0.45 * wT), py = ty[i] - ny * (0.45 * wT);
      ctx.lineTo(px, py);
    }
    ctx.closePath();
    const tangGrad = ctx.createLinearGradient(tx[0], ty[0] - 18, tx[0], ty[0] + 18);
    tangGrad.addColorStop(0, '#36322f');
    tangGrad.addColorStop(0.5, '#252220');
    tangGrad.addColorStop(1, '#1a1817');
    ctx.fillStyle = tangGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(148,163,184,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Mekugi-ana (peg hole) on tang for authentic Japanese sword silhouette
    const mekX = tx[2], mekY = ty[2];
    ctx.fillStyle = '#0c0f14';
    ctx.beginPath();
    ctx.arc(mekX, mekY, Math.max(2.2, geo.W0px * 0.085), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148,163,184,0.4)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // 2. Filled Blade Mesh Quads (NX-1 × NY-1) with matching stroke to eliminate seams
    for (let ix = 0; ix < NX - 1; ix++) {
      const u = (ix + 0.5) / (NX - 1);
      for (let iy = 0; iy < NY - 1; iy++) {
        const v0 = iy / (NY - 1);
        const v1 = (iy + 1) / (NY - 1);
        const p00 = geo.ptAt(ix, v0);
        const p10 = geo.ptAt(ix + 1, v0);
        const p11 = geo.ptAt(ix + 1, v1);
        const p01 = geo.ptAt(ix, v1);

        const col = this._cellRGB(sim, viewState, ix, iy, u, 0.5 * (v0 + v1), waterLevelY, p00[1], medColor);
        ctx.fillStyle = col;
        ctx.strokeStyle = col;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(p00[0], p00[1]);
        ctx.lineTo(p10[0], p10[1]);
        ctx.lineTo(p11[0], p11[1]);
        ctx.lineTo(p01[0], p01[1]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 3. Crisp Anatomical Lines: Shinogi ridge (鎬筋), Yokote line (横手), and Outer Contour
    if (p.tsukurikomi === 'shinogi') {
      ctx.strokeStyle = this.viewMode === 0 ? 'rgba(255,255,255,0.46)' : 'rgba(255,255,255,0.34)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      const ixYokote = Math.round(0.90 * (NX - 1));
      for (let ix = 0; ix <= ixYokote; ix++) {
        const pt = geo.ptAt(ix, 0.68);
        if (ix === 0) ctx.moveTo(pt[0], pt[1]); else ctx.lineTo(pt[0], pt[1]);
      }
      ctx.stroke();

      // Ko-shinogi curving up to kissaki tip
      ctx.beginPath();
      for (let ix = ixYokote; ix < NX; ix++) {
        const t = (ix - ixYokote) / Math.max(1, NX - 1 - ixYokote);
        const pt = geo.ptAt(ix, lerp(0.68, 0.92, t));
        if (ix === ixYokote) ctx.moveTo(pt[0], pt[1]); else ctx.lineTo(pt[0], pt[1]);
      }
      ctx.stroke();

      // Yokote vertical line (横手)
      const yBot = geo.ptAt(ixYokote, 0.0);
      const yTop = geo.ptAt(ixYokote, 0.68);
      ctx.strokeStyle = 'rgba(255,255,255,0.38)';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(yBot[0], yBot[1]);
      ctx.lineTo(yTop[0], yTop[1]);
      ctx.stroke();
    } else if (p.tsukurikomi === 'kiriha') {
      ctx.strokeStyle = 'rgba(255,255,255,0.38)';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      for (let ix = 0; ix < NX - 2; ix++) {
        const pt = geo.ptAt(ix, 0.36);
        if (ix === 0) ctx.moveTo(pt[0], pt[1]); else ctx.lineTo(pt[0], pt[1]);
      }
      ctx.stroke();
    }

    // Crisp outer silhouette border (spine + kissaki + cutting edge)
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    for (let ix = 0; ix < NX; ix++) {
      const pt = geo.ptAt(ix, 1.0);
      if (ix === 0) ctx.moveTo(pt[0], pt[1]); else ctx.lineTo(pt[0], pt[1]);
    }
    for (let ix = NX - 1; ix >= 0; ix--) {
      const pt = geo.ptAt(ix, 0.0);
      ctx.lineTo(pt[0], pt[1]);
    }
    ctx.closePath();
    ctx.stroke();

    // 4. Slice Inspection Plane Indicator (amber dashed line across blade)
    const ixS = sim.sliceIndex;
    const sBot = geo.ptAt(ixS, -0.15);
    const sTop = geo.ptAt(ixS, 1.18);
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 185, 58, 0.92)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(sBot[0], sBot[1]);
    ctx.lineTo(sTop[0], sTop[1]);
    ctx.stroke();
    ctx.setLineDash([]);
    if (bIdx === 0) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('▼ 断面解析位置', sTop[0], sTop[1] - 5);
    }
    ctx.restore();

    // 5. Sori Reference Chord & Live Sagitta Measurement Arrow (反り基準線)
    if (this.showSoriGuide) {
      const mStart = geo.ptAt(0, 1.0);
      const mEnd = geo.ptAt(NX - 1, 1.0);
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(mStart[0], mStart[1]);
      ctx.lineTo(mEnd[0], mEnd[1]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Find deepest sagitta point along spine
      let bestIx = Math.floor(NX * 0.42);
      let maxDist = 0;
      for (let ix = 2; ix < NX - 2; ix++) {
        const pt = geo.ptAt(ix, 1.0);
        const t = ix / (NX - 1);
        const chordY = lerp(mStart[1], mEnd[1], t);
        const d = Math.abs(pt[1] - chordY);
        if (d > maxDist) { maxDist = d; bestIx = ix; }
      }
      const spPt = geo.ptAt(bestIx, 1.0);
      const chordY = lerp(mStart[1], mEnd[1], bestIx / (NX - 1));
      if (Math.abs(spPt[1] - chordY) > 4) {
        const isReverse = viewState.deltaSoriMm < -0.5;
        ctx.strokeStyle = isReverse ? '#60a5fa' : '#f59e0b';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(spPt[0], chordY);
        ctx.lineTo(spPt[0], spPt[1]);
        ctx.stroke();
      }
      // Concise Sori & Spec readout near kissaki/spine
      const tagColor = viewState.deltaSoriMm < -0.5 ? '#60a5fa' : '#fbbf24';
      ctx.fillStyle = tagColor;
      ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'left';
      const sText = `反り ${viewState.soriMm.toFixed(1)}mm (Δ${viewState.deltaSoriMm >= 0 ? '+' : ''}${viewState.deltaSoriMm.toFixed(1)}mm)`;
      ctx.fillText(sText, mStart[0] + 8, Math.min(mStart[1], chordY) - 8);
      ctx.restore();
    }

    // 6. Hagire (刃切れ) Jagged Crack & Warning Badge
    if (viewState.hagireOccurred && viewState.hagireLocationU >= 0) {
      const ixC = clamp(Math.round(viewState.hagireLocationU * (NX - 1)), 1, NX - 2);
      const c0 = geo.ptAt(ixC, 0.0);
      const c1 = geo.ptAt(ixC, 0.16);
      const c2 = geo.ptAt(ixC, 0.34);
      ctx.save();
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(c0[0], c0[1]);
      ctx.lineTo(c1[0] - 2.5, c1[1]);
      ctx.lineTo(c2[0] + 1.5, c2[1]);
      ctx.stroke();

      const msg = '⚠ 刃切れ発生';
      ctx.font = '700 11px system-ui, sans-serif';
      const tw = ctx.measureText(msg).width + 14;
      ctx.fillStyle = 'rgba(220, 38, 38, 0.92)';
      fillRoundRect(ctx, c0[0] - tw * 0.5, c0[1] + 6, tw, 20, 4);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(msg, c0[0], c0[1] + 20);
      ctx.restore();
    }

    // 7. Blade Label Badge in Compare Mode
    if (isCompare) {
      const label = bIdx === 0 ? '① 裸焼き (Bare)' : '② 土置き (Clay)';
      const badgeCol = bIdx === 0 ? 'rgba(234, 88, 12, 0.90)' : 'rgba(14, 165, 233, 0.90)';
      ctx.save();
      ctx.font = '600 11px system-ui, sans-serif';
      const tw = ctx.measureText(label).width + 14;
      const bx = tx[tangSteps - 1];
      const by = ty[tangSteps - 1] - 26;
      ctx.fillStyle = badgeCol;
      fillRoundRect(ctx, bx, by, tw, 20, 4);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.fillText(label, bx + 7, by + 14);
      ctx.restore();
    }
  }

  _drawLegend(ctx, w, h) {
    const pad = 12;
    const bw = 156;
    const bh = 10;
    const x = w - bw - pad;
    const y = h - bh - 24;

    ctx.save();
    ctx.fillStyle = 'rgba(12, 16, 24, 0.80)';
    fillRoundRect(ctx, x - 10, y - 22, bw + 20, 44, 6);

    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.font = '600 10px system-ui, sans-serif';

    if (this.viewMode === 1) {
      ctx.fillText('温度 (°C)', x, y - 7);
      const grad = ctx.createLinearGradient(x, 0, x + bw, 0);
      grad.addColorStop(0, '#141c47'); grad.addColorStop(0.3, '#42248f');
      grad.addColorStop(0.55, '#bf2e57'); grad.addColorStop(0.8, '#f5851f'); grad.addColorStop(1, '#fff5bd');
      ctx.fillStyle = grad; ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('20°C', x, y + bh + 11);
      ctx.textAlign = 'right';
      ctx.fillText('900°C', x + bw, y + bh + 11);
    } else if (this.viewMode === 2) {
      ctx.fillText('金属組織 (相分布)', x, y - 7);
      const items = [['#d1f5ff', 'M'], ['#f2b838', 'B'], ['#3d6bad', 'P'], ['#f55729', 'γ']];
      items.forEach(([c, lbl], i) => {
        const ix = x + i * (bw / 4);
        ctx.fillStyle = c; ctx.fillRect(ix, y, 10, 10);
        ctx.fillStyle = '#e2e8f0'; ctx.fillText(lbl, ix + 13, y + 9);
      });
    } else if (this.viewMode === 3) {
      ctx.fillText('硬度 (HRC)', x, y - 7);
      const grad = ctx.createLinearGradient(x, 0, x + bw, 0);
      grad.addColorStop(0, '#243d6b'); grad.addColorStop(0.4, '#249494');
      grad.addColorStop(0.75, '#e0b838'); grad.addColorStop(1, '#faf5e0');
      ctx.fillStyle = grad; ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('20', x, y + bh + 11);
      ctx.textAlign = 'right';
      ctx.fillText('66 HRC', x + bw, y + bh + 11);
    } else if (this.viewMode === 4) {
      ctx.fillText('軸方向応力 (MPa)', x, y - 7);
      const grad = ctx.createLinearGradient(x, 0, x + bw, 0);
      grad.addColorStop(0, '#1f85f2'); grad.addColorStop(0.5, '#3d424d'); grad.addColorStop(1, '#f5332e');
      ctx.fillStyle = grad; ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('圧縮 -500', x, y + bh + 11);
      ctx.textAlign = 'right';
      ctx.fillText('引張 +500', x + bw, y + bh + 11);
    } else {
      ctx.fillText('沸騰伝熱レジーム', x, y - 7);
      const items = [['#c2adf5', '膜'], ['#faa82e', '遷'], ['#24d6eb', '核'], ['#265ca8', '対']];
      items.forEach(([c, lbl], i) => {
        const ix = x + i * (bw / 4);
        ctx.fillStyle = c; ctx.fillRect(ix, y, 10, 10);
        ctx.fillStyle = '#e2e8f0'; ctx.fillText(lbl, ix + 13, y + 9);
      });
    }
    ctx.restore();
  }

  render(simList, viewStates, dt = 0.016) {
    const { dpr, w, h } = this.resize();
    this.animTime += dt;
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Rich dark studio forge backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#0d1118');
    bgGrad.addColorStop(1, '#121824');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    const isCompare = simList.length > 1;
    const p0 = simList[0].params;
    const med = QUENCH_MEDIA[p0.medium] || QUENCH_MEDIA.water;

    // Fit full blade + tang comfortably inside viewport width (~82% width)
    const Lphys = p0.lengthCm * 1e-2;
    const pxPerMeter = Math.min((w * 0.68) / Math.max(0.30, Lphys), 780);
    const waterLevelY = isCompare ? h * 0.16 : h * 0.24;
    const showLiquid = this.showTank && this.polishFactor < 0.88;

    // Build 2D blade geometries
    const bladesInfo = [];
    for (let b = 0; b < simList.length; b++) {
      const sim = simList[b];
      const vs = viewStates[b];
      const cy = isCompare ? (b === 0 ? h * 0.36 : h * 0.72) : h * 0.56;
      const geo = this._computeBlade2D(sim, vs, w * 0.50, cy, pxPerMeter, isCompare);
      bladesInfo.push({ sim, viewState: vs, geo });
    }

    this._updateParticles(dt, bladesInfo, waterLevelY);

    // Apply interactive 2D zoom & pan transform around viewport center
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-w * 0.5 + this.panX, -h * 0.5 + this.panY);

    // 1. Quench Tank (水舟) backdrop behind blades
    if (showLiquid) {
      const alpha = (1 - this.polishFactor);
      const tx0 = w * 0.05;
      const tx1 = w * 0.95;
      const tyBot = h * 0.93;

      const wGrad = ctx.createLinearGradient(0, waterLevelY, 0, tyBot);
      const rC = Math.round(med.color[0] * 255);
      const gC = Math.round(med.color[1] * 255);
      const bC = Math.round(med.color[2] * 255);
      wGrad.addColorStop(0, `rgba(${rC + 20},${gC + 30},${bC + 36},${0.30 * alpha})`);
      wGrad.addColorStop(1, `rgba(${rC},${gC},${bC},${0.48 * alpha})`);

      ctx.fillStyle = wGrad;
      ctx.beginPath();
      ctx.moveTo(tx0, tyBot);
      for (let x = tx0; x <= tx1; x += 16) {
        const wave = Math.sin(x * 0.032 + this.animTime * 3.4) * 2.2 + Math.cos(x * 0.017 - this.animTime * 2.1) * 1.4;
        ctx.lineTo(x, waterLevelY + wave);
      }
      ctx.lineTo(tx1, tyBot);
      ctx.closePath();
      ctx.fill();

      // Animated surface meniscus line
      ctx.strokeStyle = `rgba(${Math.min(255, rC + 95)},${Math.min(255, gC + 120)},${Math.min(255, bC + 140)},${0.58 * alpha})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let x = tx0; x <= tx1; x += 12) {
        const wave = Math.sin(x * 0.032 + this.animTime * 3.4) * 2.2 + Math.cos(x * 0.017 - this.animTime * 2.1) * 1.4;
        if (x === tx0) ctx.moveTo(x, waterLevelY + wave); else ctx.lineTo(x, waterLevelY + wave);
      }
      ctx.stroke();

      // Wooden trough walls (水舟)
      ctx.strokeStyle = `rgba(148, 163, 184, ${0.28 * alpha})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(tx0, waterLevelY - 12);
      ctx.lineTo(tx0, tyBot);
      ctx.lineTo(tx1, tyBot);
      ctx.lineTo(tx1, waterLevelY - 12);
      ctx.stroke();

      ctx.fillStyle = `rgba(148, 163, 184, ${0.65 * alpha})`;
      ctx.font = '500 10px system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`水舟 · ${med.name} (${p0.bathTemp}°C)`, tx1 - 8, waterLevelY - 6);
    }

    // 2. Draw blades
    bladesInfo.forEach((info, bIdx) => {
      this._drawBlade(ctx, info, waterLevelY, med.color, isCompare, bIdx);
    });

    // 3. Draw boiling bubbles & rising steam
    if (showLiquid) {
      for (const pt of this.particles) {
        if (!pt.active) continue;
        const fade = Math.sin((pt.life / pt.maxLife) * Math.PI);
        if (pt.y < waterLevelY) {
          ctx.fillStyle = `rgba(220, 232, 248, ${fade * 0.22})`;
        } else if (pt.kind === 3) {
          ctx.fillStyle = `rgba(196, 182, 248, ${fade * 0.34})`;
        } else {
          ctx.fillStyle = `rgba(165, 243, 252, ${fade * 0.62})`;
        }
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    // 4. Fixed screen-space Dimension Spec Header & Legend Bar
    ctx.save();
    ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
    ctx.font = '500 11px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'left';
    const specLine = `太刀姿 · 刃長 ${p0.lengthCm}cm · 元幅 ${p0.widthMm}mm → 先幅 ${p0.sakiWidthMm}mm · 重ね ${p0.thicknessMm.toFixed(1)}→${p0.sakiThicknessMm.toFixed(1)}mm`;
    ctx.fillText(specLine, 12, 20);
    if (this.zoom > 1.05) {
      ctx.textAlign = 'right';
      ctx.fillText(`${this.zoom.toFixed(1)}x 拡大中`, w - 12, 20);
    }
    ctx.restore();

    if (this.viewMode !== 0) {
      this._drawLegend(ctx, w, h);
    }
  }
}
