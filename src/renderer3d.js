/**
 * Custom WebGL 3D Japanese Sword & Quench Tank Renderer
 * Zero external dependencies — runs cleanly inside strict CSP sandboxes.
 *
 * Features:
 * - True 3D blade mesh (鎬造り / 平造り / 菖蒲造り / 切刃造り) + nakago tang + slice indicator
 * - Real-time curvature deformation from coupled thermo-mechanical kappa(x, t)
 * - Custom GLSL shaders for:
 *   * Physical blackbody glow (火色) & forged iron / clay coat
 *   * Polished blade finish (研ぎ上がり): anisotropic ji-hada steel, hamon/nioi-guchi, nie sparkle, utsuri mist
 *   * Scientific colormaps: Temperature, Microstructure Phase, HRC Hardness, Residual Stress, Boiling Regime
 *   * Hagire (刃切れ) crack visualization
 * - Translucent quench tank (水舟) + boiling vapor film / nucleate bubble / steam particle system
 * - Side-by-side Dual-Blade comparison mode (裸焼き vs 土置き)
 */

import {
  bladeWidthRatio,
  bladeThicknessRatio,
  crossSectionThicknessFactor,
  QUENCH_MEDIA,
} from './physics.js';

// ============================================================
// Minimal 4x4 Matrix Math (Column-Major for WebGL)
// ============================================================

function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, (2 * far * near) * nf, 0,
  ]);
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

// ============================================================
// GLSL Shaders
// ============================================================

const BLADE_VS = `
  attribute vec3 aPos;
  attribute vec3 aNormal;
  attribute vec2 aUV;        // u along length [0..1], v across width [0=edge..1=spine]
  attribute vec4 aPhys1;     // x: T(°C), y: fM, z: fB, w: fP
  attribute vec4 aPhys2;     // x: hrc, y: stress(MPa), z: regime(0..3), w: clayMm
  attribute vec4 aPhys3;     // x: nie, y: utsuri, z: fA, w: isTang (0=blade, 1=tang)

  uniform mat4 uMVP;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUV;
  varying vec4 vPhys1;
  varying vec4 vPhys2;
  varying vec4 vPhys3;

  void main() {
    vWorldPos = aPos;
    vNormal = aNormal;
    vUV = aUV;
    vPhys1 = aPhys1;
    vPhys2 = aPhys2;
    vPhys3 = aPhys3;
    gl_Position = uMVP * vec4(aPos, 1.0);
  }
`;

const BLADE_FS = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying vec2 vUV;
  varying vec4 vPhys1; // T, fM, fB, fP
  varying vec4 vPhys2; // hrc, stress, regime, clayMm
  varying vec4 vPhys3; // nie, utsuri, fA, isTang

  uniform vec3 uCamPos;
  uniform int uViewMode;     // 0=realistic, 1=temp, 2=phase, 3=hrc, 4=stress, 5=boiling
  uniform float uPolish;     // 0.0 (forged/quench) .. 1.0 (polished 研ぎ上がり)
  uniform float uSliceU;
  uniform float uHagireU;    // <0 if no crack, else u position
  uniform float uTime;
  uniform float uWaterLevelY;
  uniform vec3 uWaterTint;

  // Safe power avoiding undefined GLSL ES 1.00 pow(x <= 0.0, y) -> NaN on Metal/D3D11 GPUs
  float safePow(float x, float y) {
    return x <= 0.0 ? 0.0 : pow(max(x, 1e-5), y);
  }

  // Deterministic procedural hash for hada (鍛え肌) & nie (沸) crystalline sparkle
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  vec3 blackbody(float T) {
    if (T < 470.0) return vec3(0.0);
    float t = clamp((T - 470.0) / 480.0, 0.0, 1.0);
    float r = clamp(safePow(t * 1.48, 0.72), 0.0, 1.0);
    float g = clamp(safePow((t - 0.27) / 0.73, 1.55) * 0.94, 0.0, 1.0);
    float b = clamp(safePow((t - 0.60) / 0.40, 2.2) * 0.72, 0.0, 1.0);
    float inten = safePow(t, 1.12) * 1.55;
    return vec3(r, g, b) * inten;
  }

  vec3 thermalMap(float T) {
    float t = clamp((T - 20.0) / 880.0, 0.0, 1.0);
    vec3 c0 = vec3(0.08, 0.11, 0.28);
    vec3 c1 = vec3(0.26, 0.14, 0.56);
    vec3 c2 = vec3(0.75, 0.18, 0.34);
    vec3 c3 = vec3(0.96, 0.52, 0.12);
    vec3 c4 = vec3(1.00, 0.96, 0.74);
    if (t < 0.25) return mix(c0, c1, t / 0.25);
    if (t < 0.50) return mix(c1, c2, (t - 0.25) / 0.25);
    if (t < 0.78) return mix(c2, c3, (t - 0.50) / 0.28);
    return mix(c3, c4, (t - 0.78) / 0.22);
  }

  vec3 hrcMap(float hrc) {
    float t = clamp((hrc - 18.0) / 48.0, 0.0, 1.0);
    vec3 c0 = vec3(0.14, 0.24, 0.42);
    vec3 c1 = vec3(0.14, 0.58, 0.58);
    vec3 c2 = vec3(0.88, 0.72, 0.22);
    vec3 c3 = vec3(0.98, 0.96, 0.88);
    if (t < 0.38) return mix(c0, c1, t / 0.38);
    if (t < 0.75) return mix(c1, c2, (t - 0.38) / 0.37);
    return mix(c2, c3, (t - 0.75) / 0.25);
  }

  vec3 stressMap(float sig) {
    float t = clamp(sig / 520.0, -1.0, 1.0);
    if (t < 0.0) {
      return mix(vec3(0.24, 0.26, 0.30), vec3(0.12, 0.52, 0.95), -t);
    }
    return mix(vec3(0.24, 0.26, 0.30), vec3(0.96, 0.20, 0.18), t);
  }

  vec3 boilingMap(float reg) {
    if (reg > 2.5) return vec3(0.76, 0.68, 0.96);      // 膜沸騰 (Leidenfrost film)
    if (reg > 1.5) return vec3(0.98, 0.66, 0.18);      // 遷移沸騰 (Transition)
    if (reg > 0.5) return vec3(0.14, 0.84, 0.92);      // 核沸騰 (Nucleate)
    return vec3(0.15, 0.36, 0.66);                     // 自然対流 (Convection)
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(uCamPos - vWorldPos);
    vec3 L1 = normalize(vec3(0.45, 0.85, 0.75));
    vec3 L2 = normalize(vec3(-0.65, 0.35, -0.55));

    float diff1 = max(dot(N, L1), 0.0);
    float diff2 = max(dot(N, L2), 0.0) * 0.35;
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);

    float T = vPhys1.x;
    float fM = vPhys1.y;
    float fB = vPhys1.z;
    float fP = vPhys1.w;
    float hrc = vPhys2.x;
    float sig = vPhys2.y;
    float reg = vPhys2.z;
    float clay = vPhys2.w;
    float nie = vPhys3.x;
    float utsuri = vPhys3.y;
    float fA = vPhys3.z;
    float isTang = vPhys3.w;

    // Tang (茎) dark forged iron appearance
    if (isTang > 0.5) {
      float grain = noise(vUV * vec2(45.0, 12.0)) * 0.08;
      vec3 baseTang = vec3(0.14, 0.13, 0.12) + grain;
      float specT = safePow(dot(N, H1), 18.0) * 0.18;
      vec3 col = baseTang * (0.38 + 0.62 * diff1 + diff2) + vec3(specT);
      gl_FragColor = vec4(col, 1.0);
      return;
    }

    vec3 finalCol = vec3(0.0);

    if (uViewMode == 0) {
      // REALISTIC MODE: Blackbody glow -> Forged scale/Clay -> Polished Japanese sword (研ぎ上がり)
      float polish = uPolish * clamp(1.0 - (T - 120.0) / 260.0, 0.0, 1.0);

      // 1. Forged scale + clay base (during quench)
      float scaleNoise = noise(vUV * vec2(95.0, 26.0));
      vec3 forgedSteel = vec3(0.16, 0.17, 0.19) + 0.05 * scaleNoise;
      // Clay coat (焼刃土: warm earthy greyish-ochre)
      float clayMask = clamp(clay / 0.55, 0.0, 1.0) * (1.0 - polish);
      float clayTex = noise(vUV * vec2(60.0, 18.0)) * 0.12;
      vec3 clayCol = vec3(0.46, 0.41, 0.34) + clayTex;
      vec3 unpolishedBase = mix(forgedSteel, clayCol, clayMask * 0.88);
      float unpolSpec = safePow(dot(N, H1), 24.0) * mix(0.28, 0.04, clayMask);
      vec3 unpolLit = unpolishedBase * (0.32 + 0.68 * diff1 + diff2) + vec3(unpolSpec);

      // Add physical blackbody thermal emission (dimmed where thick clay insulates)
      float clayDim = 1.0 / (1.0 + clay * 0.95);
      vec3 glow = blackbody(T) * clayDim;
      unpolLit += glow;

      // Subtle Leidenfrost vapor shimmer right on hot submerged bare surface
      float inWater = step(vWorldPos.y, uWaterLevelY);
      if (inWater > 0.5 && reg > 2.5 && T > 220.0 && polish < 0.3) {
        float shimmer = 0.5 + 0.5 * sin(vUV.x * 85.0 - uTime * 14.0 + vUV.y * 20.0);
        unpolLit += vec3(0.22, 0.30, 0.38) * (0.14 + 0.14 * shimmer) * (1.0 - polish);
      }

      // 2. Polished Japanese Sword (研ぎ上がり) — Anisotropic Ji-Hada, Hamon/Nioi-guchi, Nie & Utsuri
      float hada1 = noise(vec2(vUV.x * 55.0 + sin(vUV.y * 28.0) * 1.4, vUV.y * 34.0));
      float hada2 = noise(vec2(vUV.x * 160.0, vUV.y * 90.0));
      float hada = (hada1 * 0.65 + hada2 * 0.35 - 0.5) * 0.11;

      float hamonMask = smoothstep(0.32, 0.68, fM);
      float dNioi = (fM - 0.50) / 0.17;
      float nioiBand = exp(-(dNioi * dNioi));
      float sparkle = safePow(hash(floor(vUV * vec2(260.0, 95.0))), 10.0) * nie * (0.4 + 0.6 * diff1);

      float shinogiMirror = smoothstep(0.66, 0.70, vUV.y);

      vec3 jiColor = vec3(0.30, 0.33, 0.38) + hada;
      vec3 yakibaColor = vec3(0.76, 0.79, 0.83) + hada * 0.4;
      vec3 polAlbedo = mix(jiColor, yakibaColor, hamonMask * 0.86);

      polAlbedo += vec3(0.24, 0.25, 0.27) * nioiBand * 0.72;
      float utsBand = utsuri * (1.0 - hamonMask) * (1.0 - shinogiMirror * 0.75) * smoothstep(0.18, 0.35, vUV.y);
      polAlbedo += vec3(0.18, 0.20, 0.23) * utsBand * 0.78;
      polAlbedo = mix(polAlbedo, vec3(0.56, 0.59, 0.64), shinogiMirror * 0.52);

      float fresnel = safePow(1.0 - max(dot(N, V), 0.0), 3.2);
      float specPower = mix(64.0, 18.0, hamonMask * 0.75);
      float specMain = safePow(dot(N, H1), specPower) * mix(0.88, 0.38, hamonMask * 0.7);
      float specFill = safePow(dot(N, H2), 32.0) * 0.28;
      vec3 envReflect = mix(vec3(0.14, 0.16, 0.20), vec3(0.78, 0.82, 0.88), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));

      vec3 polLit = polAlbedo * (0.36 + 0.58 * diff1 + diff2)
        + envReflect * fresnel * mix(0.45, 0.75, shinogiMirror)
        + vec3(specMain + specFill)
        + vec3(0.95, 0.98, 1.0) * sparkle * 0.95;

      finalCol = mix(unpolLit, polLit, polish);

      if (inWater > 0.5 && polish < 0.85) {
        finalCol = mix(finalCol, finalCol * (0.65 + uWaterTint * 1.15) + uWaterTint * 0.10, (1.0 - polish) * 0.42);
      }
    } else if (uViewMode == 1) {
      vec3 base = thermalMap(T);
      finalCol = base * (0.48 + 0.52 * diff1 + diff2) + blackbody(T) * 0.22;
    } else if (uViewMode == 2) {
      vec3 colA = vec3(0.96, 0.34, 0.16);
      vec3 colM = vec3(0.82, 0.96, 1.00);
      vec3 colB = vec3(0.95, 0.72, 0.22);
      vec3 colP = vec3(0.24, 0.42, 0.68);
      vec3 base = colA * fA + colM * fM + colB * fB + colP * fP;
      float spec = safePow(dot(N, H1), 32.0) * 0.25;
      finalCol = base * (0.45 + 0.55 * diff1 + diff2) + vec3(spec);
    } else if (uViewMode == 3) {
      vec3 base = hrcMap(hrc);
      finalCol = base * (0.46 + 0.54 * diff1 + diff2) + vec3(safePow(dot(N, H1), 28.0) * 0.18);
    } else if (uViewMode == 4) {
      vec3 base = stressMap(sig);
      finalCol = base * (0.46 + 0.54 * diff1 + diff2);
    } else {
      vec3 base = boilingMap(reg);
      finalCol = base * (0.48 + 0.52 * diff1 + diff2);
    }

    float dSlice = abs(vUV.x - uSliceU);
    if (dSlice < 0.0055) {
      float pulse = 0.75 + 0.25 * sin(uTime * 5.0);
      finalCol = mix(finalCol, vec3(0.98, 0.76, 0.24) * pulse, 0.82);
    }

    if (uHagireU >= 0.0 && vUV.y < 0.38) {
      float crackLine = abs((vUV.x - uHagireU) - sin(vUV.y * 32.0) * 0.004);
      if (crackLine < 0.0045) {
        finalCol = vec3(0.03, 0.01, 0.01);
      } else if (crackLine < 0.016) {
        float warn = (0.55 + 0.45 * sin(uTime * 8.0)) * (1.0 - crackLine / 0.016);
        finalCol = mix(finalCol, vec3(1.0, 0.15, 0.12), warn * 0.78);
      }
    }

    finalCol = finalCol / (finalCol + vec3(0.88)) * 1.18;
    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

const SIMPLE_VS = `
  attribute vec3 aPos;
  attribute vec4 aCol;
  uniform mat4 uMVP;
  varying vec4 vCol;
  varying vec3 vPos;
  void main() {
    vCol = aCol;
    vPos = aPos;
    gl_Position = uMVP * vec4(aPos, 1.0);
  }
`;

const SIMPLE_FS = `
  precision mediump float;
  varying vec4 vCol;
  varying vec3 vPos;
  uniform float uTime;
  uniform float uIsWater;
  void main() {
    vec4 c = vCol;
    if (uIsWater > 0.5) {
      float ripple = sin(vPos.x * 18.0 + uTime * 3.8) * cos(vPos.z * 26.0 - uTime * 2.9) * 0.05;
      c.rgb += ripple;
    }
    gl_FragColor = c;
  }
`;

const PARTICLE_VS = `
  attribute vec3 aPos;
  attribute float aSize;
  attribute vec4 aCol;
  uniform mat4 uMVP;
  uniform float uDpr;
  varying vec4 vCol;
  void main() {
    vCol = aCol;
    vec4 mv = uMVP * vec4(aPos, 1.0);
    gl_Position = mv;
    gl_PointSize = clamp((aSize * uDpr) / max(0.35, mv.w), 1.5, 42.0);
  }
`;

const PARTICLE_FS = `
  precision mediump float;
  varying vec4 vCol;
  void main() {
    vec2 d = gl_PointCoord - vec2(0.5);
    float r = dot(d, d);
    if (r > 0.25) discard;
    float alpha = smoothstep(0.25, 0.02, r) * vCol.a;
    gl_FragColor = vec4(vCol.rgb, alpha);
  }
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.error('Shader compile error:', gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function createProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error('Program link error:', gl.getProgramInfoLog(prog));
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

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

// ============================================================
// Main 3D Renderer Class
// ============================================================

export class SwordRenderer3D {
  constructor(canvas, overlayCanvas) {
    this.canvas = canvas;
    this.overlay = overlayCanvas;
    this.ctx2d = overlayCanvas ? overlayCanvas.getContext('2d') : null;

    this._enabledAttribs = new Set();
    this.glReady = false;

    try {
      this.gl = canvas.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: true })
        || canvas.getContext('experimental-webgl', { antialias: true, alpha: false, preserveDrawingBuffer: true });
    } catch (e) {
      this.gl = null;
    }

    this.viewMode = 0; // 0=realistic, 1=temp, 2=phase, 3=hrc, 4=stress, 5=boiling
    this.polishFactor = 0.0;
    this.showTank = true;
    this.animTime = 0;

    // Orbit Camera state
    this.camYaw = 0.16;
    this.camPitch = 0.24;
    this.camDist = 1.02;
    this.camTarget = [0.0, 0.0, 0.0];
    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;

    // Boiling bubbles & rising steam particle pool
    this.MAX_PARTICLES = 420;
    this.particles = [];
    for (let i = 0; i < this.MAX_PARTICLES; i++) {
      this.particles.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1, size: 8, kind: 0 });
    }

    if (this.gl) {
      this._initGL();
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.glReady = false;
      });
    }
    this._bindControls();
  }

  _initGL() {
    const gl = this.gl;
    this.bladeProg = createProgram(gl, BLADE_VS, BLADE_FS);
    this.simpleProg = createProgram(gl, SIMPLE_VS, SIMPLE_FS);
    this.partProg = createProgram(gl, PARTICLE_VS, PARTICLE_FS);

    if (!this.bladeProg || !this.simpleProg || !this.partProg) {
      this.glReady = false;
      return;
    }

    // Pre-allocate dynamic buffers
    this.bladeBuf = {
      pos: gl.createBuffer(),
      norm: gl.createBuffer(),
      uv: gl.createBuffer(),
      p1: gl.createBuffer(),
      p2: gl.createBuffer(),
      p3: gl.createBuffer(),
      idx: gl.createBuffer(),
    };
    this.simpleBuf = {
      pos: gl.createBuffer(),
      col: gl.createBuffer(),
    };
    this.partBuf = {
      pos: gl.createBuffer(),
      size: gl.createBuffer(),
      col: gl.createBuffer(),
    };
    this.glReady = true;
  }

  _clearAttribs() {
    const gl = this.gl;
    if (!gl) return;
    for (const loc of this._enabledAttribs) {
      gl.disableVertexAttribArray(loc);
    }
    this._enabledAttribs.clear();
  }

  _bindAttrib(prog, name, buf, data, size) {
    const gl = this.gl;
    const loc = gl.getAttribLocation(prog, name);
    if (loc < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    this._enabledAttribs.add(loc);
  }

  _bindControls() {
    const el = this.overlay || this.canvas;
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
      this.camYaw -= dx * 0.0085;
      this.camPitch = Math.max(-1.15, Math.min(1.25, this.camPitch + dy * 0.0075));
    };
    const onUp = () => { this._dragging = false; };
    const onWheel = (e) => {
      e.preventDefault();
      this.camDist = Math.max(0.32, Math.min(2.2, this.camDist * (1 + e.deltaY * 0.001)));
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
      this.camYaw = 0.16; this.camPitch = 0.22; this.camDist = 1.02; this.camTarget = [0.0, 0.0, 0.0];
    } else if (preset === 'edge') {
      this.camYaw = 0.08; this.camPitch = -0.05; this.camDist = 0.44; this.camTarget = [0.05, -0.01, 0.0];
    } else if (preset === 'kissaki') {
      this.camYaw = 0.28; this.camPitch = 0.14; this.camDist = 0.42; this.camTarget = [0.30, 0.02, 0.0];
    } else if (preset === 'profile') {
      this.camYaw = 0.0; this.camPitch = 0.03; this.camDist = 0.96; this.camTarget = [0.0, 0.01, 0.0];
    }
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(100, Math.floor(rect.width * dpr));
    const h = Math.max(100, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      if (this.overlay) {
        this.overlay.width = w;
        this.overlay.height = h;
      }
    }
  }

  /**
   * Builds dynamic 3D mesh for one blade (omote + ura faces + nakago tang) deformed by live curvature kappa(x)
   */
  _buildBladeGeometry(sim, viewState, yOffset, zOffset) {
    const p = sim.params;
    const NX = sim.NX;
    const NY = sim.NY;

    // Normalize visual scale: 75cm Tachi blade -> ~0.84 scene units long; crisp 3D proportions for 35mm moto-haba & 7.0mm kasane
    const L = (p.lengthCm / 75.0) * 0.84;
    const W0 = (p.widthMm / 35.0) * 0.072;
    const H0 = (p.thicknessMm / 7.0) * 0.017;

    // Integrate real-time curvature kappa(x) along blade length to get centerline (cx[ix], cy[ix], theta[ix])
    const cx = new Float32Array(NX);
    const cy = new Float32Array(NX);
    const tangAngle = new Float32Array(NX);

    // Physical length in meters for exact sori-to-length ratio!
    const Lphys = p.lengthCm * 1e-2;
    const dxPhys = Lphys / (NX - 1);
    const dxVis = L / (NX - 1);

    // Visual sori exaggeration (1.65x) so Tachi koshi-zori & 逆反り -> 正反り transitions are unmistakably clear in 3D
    const soriScale = 1.65;
    let theta = 0;
    cx[0] = 0; cy[0] = 0; tangAngle[0] = 0;
    for (let ix = 1; ix < NX; ix++) {
      const kMid = 0.5 * (viewState.kappa[ix - 1] + viewState.kappa[ix]) * soriScale;
      theta += kMid * dxPhys;
      tangAngle[ix] = theta;
      cx[ix] = cx[ix - 1] + Math.cos(theta) * dxVis;
      cy[ix] = cy[ix - 1] + Math.sin(theta) * dxVis;
    }

    // Center & level the blade chord horizontally so both moto and kissaki rest cleanly centered in viewport
    const chordAngle = Math.atan2(cy[NX - 1] - cy[0], cx[NX - 1] - cx[0]);
    const cosC = Math.cos(-chordAngle);
    const sinC = Math.sin(-chordAngle);
    const midX = 0.5 * (cx[0] + cx[NX - 1]);
    const midY = 0.5 * (cy[0] + cy[NX - 1]);

    // Immersion plunge motion: drops smoothly into quench tank as immersionProgress 0 -> 1
    const subDrop = (1.0 - viewState.immersionProgress) * 0.14;
    const tiltEntry = (1.0 - viewState.immersionProgress) * (p.entryMode === 'tip_first' ? -0.32 : 0.0);
    const cosE = Math.cos(tiltEntry);
    const sinE = Math.sin(tiltEntry);

    const rotCX = new Float32Array(NX);
    const rotCY = new Float32Array(NX);
    const rotAngle = new Float32Array(NX);

    for (let ix = 0; ix < NX; ix++) {
      const rx = (cx[ix] - midX) * cosC - (cy[ix] - midY) * sinC;
      const ry = (cx[ix] - midX) * sinC + (cy[ix] - midY) * cosC;
      rotCX[ix] = rx * cosE - ry * sinE + 0.04;
      rotCY[ix] = rx * sinE + ry * cosE + yOffset + subDrop;
      rotAngle[ix] = tangAngle[ix] - chordAngle + tiltEntry;
    }

    // Two sides of blade (side = +1 front omote, side = -1 back ura) + Nakago tang (6x4 grid x 2 sides)
    const tangNX = 6;
    const tangNY = 4;
    const bladeVertsPerSide = NX * NY;
    const tangVertsPerSide = tangNX * tangNY;
    const totalVerts = (bladeVertsPerSide + tangVertsPerSide) * 2;

    const pos = new Float32Array(totalVerts * 3);
    const norm = new Float32Array(totalVerts * 3);
    const uv = new Float32Array(totalVerts * 2);
    const p1 = new Float32Array(totalVerts * 4);
    const p2 = new Float32Array(totalVerts * 4);
    const p3 = new Float32Array(totalVerts * 4);

    // Fill blade vertices (side +1 and side -1)
    for (let s = 0; s < 2; s++) {
      const sign = s === 0 ? 1.0 : -1.0;
      const vOffset = s * bladeVertsPerSide;

      for (let ix = 0; ix < NX; ix++) {
        const u = ix / (NX - 1);
        const wLocal = W0 * bladeWidthRatio(u, p);
        const hMax = H0 * bladeThicknessRatio(u, p);
        const nxDir = -Math.sin(rotAngle[ix]); // vector pointing from edge toward spine
        const nyDir = Math.cos(rotAngle[ix]);

        for (let iy = 0; iy < NY; iy++) {
          const v = iy / (NY - 1); // 0=edge, 1=spine
          const vIdx = vOffset + ix * NY + iy;
          const cellIdx = ix * NY + iy;

          // Center width around v=0.45
          const wOff = (v - 0.45) * wLocal;
          const halfZ = 0.5 * hMax * crossSectionThicknessFactor(v, p.tsukurikomi);

          // Analytical surface normal slope dz/dv for crisp shinogi ridge shading!
          const dv = 0.02;
          const hPlus = crossSectionThicknessFactor(Math.min(1, v + dv), p.tsukurikomi);
          const hMinus = crossSectionThicknessFactor(Math.max(0, v - dv), p.tsukurikomi);
          const dzdv = (0.5 * hMax * (hPlus - hMinus)) / (2 * dv * Math.max(0.005, wLocal));

          // Local normal in (nDir, z) plane
          let nUp = -dzdv;
          let nZ = sign;
          const nLen = Math.hypot(nUp, nZ) || 1;
          nUp /= nLen;
          nZ /= nLen;

          pos[vIdx * 3 + 0] = rotCX[ix] + nxDir * wOff;
          pos[vIdx * 3 + 1] = rotCY[ix] + nyDir * wOff;
          pos[vIdx * 3 + 2] = zOffset + sign * halfZ;

          norm[vIdx * 3 + 0] = nxDir * nUp;
          norm[vIdx * 3 + 1] = nyDir * nUp;
          norm[vIdx * 3 + 2] = nZ;

          uv[vIdx * 2 + 0] = u;
          uv[vIdx * 2 + 1] = v;

          p1[vIdx * 4 + 0] = viewState.T[cellIdx];
          p1[vIdx * 4 + 1] = viewState.fM[cellIdx];
          p1[vIdx * 4 + 2] = viewState.fB[cellIdx];
          p1[vIdx * 4 + 3] = viewState.fP[cellIdx];

          p2[vIdx * 4 + 0] = viewState.hrc[cellIdx];
          p2[vIdx * 4 + 1] = viewState.stress[cellIdx];
          p2[vIdx * 4 + 2] = viewState.regime[cellIdx];
          p2[vIdx * 4 + 3] = sim.clay[cellIdx];

          p3[vIdx * 4 + 0] = viewState.nieIntensity[cellIdx];
          p3[vIdx * 4 + 1] = viewState.utsuriIntensity[cellIdx];
          p3[vIdx * 4 + 2] = viewState.fA[cellIdx];
          p3[vIdx * 4 + 3] = 0.0;
        }
      }
    }

    // Fill curved Tachi Nakago (太刀茎) extending gracefully backward along koshi-zori curve
    const tangLen = L * 0.25;
    const tangStep = tangLen / (tangNX - 1);
    const tangKappa = Math.max(0.18, viewState.kappa[0] * 0.55) * soriScale * (Lphys / L);
    const tangCX = new Float32Array(tangNX);
    const tangCY = new Float32Array(tangNX);
    const tangA = new Float32Array(tangNX);
    tangCX[0] = rotCX[0];
    tangCY[0] = rotCY[0];
    tangA[0] = rotAngle[0];
    for (let ix = 1; ix < tangNX; ix++) {
      tangA[ix] = tangA[ix - 1] - tangKappa * tangStep;
      const midA = 0.5 * (tangA[ix - 1] + tangA[ix]);
      tangCX[ix] = tangCX[ix - 1] - Math.cos(midA) * tangStep;
      tangCY[ix] = tangCY[ix - 1] - Math.sin(midA) * tangStep;
    }

    for (let s = 0; s < 2; s++) {
      const sign = s === 0 ? 1.0 : -1.0;
      const vOffset = bladeVertsPerSide * 2 + s * tangVertsPerSide;
      for (let ix = 0; ix < tangNX; ix++) {
        const tu = ix / (tangNX - 1);
        const wT = W0 * 0.74 * (1.0 - 0.42 * tu);
        const hT = H0 * 0.80 * (1.0 - 0.28 * tu);
        const nxT = -Math.sin(tangA[ix]);
        const nyT = Math.cos(tangA[ix]);
        for (let iy = 0; iy < tangNY; iy++) {
          const tv = iy / (tangNY - 1);
          const vIdx = vOffset + ix * tangNY + iy;
          const wOff = (tv - 0.45) * wT;
          pos[vIdx * 3 + 0] = tangCX[ix] + nxT * wOff;
          pos[vIdx * 3 + 1] = tangCY[ix] + nyT * wOff;
          pos[vIdx * 3 + 2] = zOffset + sign * (hT * 0.5);
          norm[vIdx * 3 + 0] = 0;
          norm[vIdx * 3 + 1] = 0;
          norm[vIdx * 3 + 2] = sign;
          uv[vIdx * 2 + 0] = tu;
          uv[vIdx * 2 + 1] = tv;
          p3[vIdx * 4 + 3] = 1.0; // isTang = 1
        }
      }
    }

    // Build triangle indices (blade omote, blade ura, spine cap, tang omote, tang ura)
    const indices = [];
    for (let s = 0; s < 2; s++) {
      const vOff = s * bladeVertsPerSide;
      for (let ix = 0; ix < NX - 1; ix++) {
        for (let iy = 0; iy < NY - 1; iy++) {
          const a = vOff + ix * NY + iy;
          const b = vOff + (ix + 1) * NY + iy;
          const c = vOff + (ix + 1) * NY + (iy + 1);
          const d = vOff + ix * NY + (iy + 1);
          if (s === 0) {
            indices.push(a, b, c, a, c, d);
          } else {
            indices.push(a, c, b, a, d, c);
          }
        }
      }
    }
    // Stitch spine (iy = NY - 1) & edge (iy = 0) between omote and ura so 3D blade is watertight
    for (let ix = 0; ix < NX - 1; ix++) {
      // Spine
      const a = ix * NY + (NY - 1);
      const b = (ix + 1) * NY + (NY - 1);
      const c = bladeVertsPerSide + (ix + 1) * NY + (NY - 1);
      const d = bladeVertsPerSide + ix * NY + (NY - 1);
      indices.push(a, b, c, a, c, d);
      // Edge
      const e0 = ix * NY;
      const e1 = (ix + 1) * NY;
      const e2 = bladeVertsPerSide + (ix + 1) * NY;
      const e3 = bladeVertsPerSide + ix * NY;
      indices.push(e0, e2, e1, e0, e3, e2);
    }
    // Tang triangles
    for (let s = 0; s < 2; s++) {
      const vOff = bladeVertsPerSide * 2 + s * tangVertsPerSide;
      for (let ix = 0; ix < tangNX - 1; ix++) {
        for (let iy = 0; iy < tangNY - 1; iy++) {
          const a = vOff + ix * tangNY + iy;
          const b = vOff + (ix + 1) * tangNY + iy;
          const c = vOff + (ix + 1) * tangNY + (iy + 1);
          const d = vOff + ix * tangNY + (iy + 1);
          if (s === 0) indices.push(a, c, b, a, d, c);
          else indices.push(a, b, c, a, c, d);
        }
      }
    }

    return {
      pos, norm, uv, p1, p2, p3,
      indices: new Uint16Array(indices),
      tipPos: [rotCX[NX - 1], rotCY[NX - 1], zOffset],
      slicePos: [rotCX[sim.sliceIndex], rotCY[sim.sliceIndex], zOffset],
      motoPos: [rotCX[0], rotCY[0], zOffset],
      rotCX, rotCY,
    };
  }

  _updateParticles(dt, bladesInfo, waterLevelY) {
    // Emit vapor film & nucleate boiling bubbles directly from hot submerged cells
    let spawnBudget = 16;
    for (const info of bladesInfo) {
      const { sim, viewState, geo } = info;
      if (this.polishFactor > 0.7 || viewState.immersionProgress < 0.05) continue;
      for (let attempt = 0; attempt < 18 && spawnBudget > 0; attempt++) {
        const ix = Math.floor(Math.random() * sim.NX);
        const iy = Math.floor(Math.random() * sim.NY);
        const idx = ix * sim.NY + iy;
        if (!viewState.submerged[idx]) continue;
        const T = viewState.T[idx];
        const reg = viewState.regime[idx];
        if (T < sim.params.bathTemp + 45) continue;

        // Nucleate & transition boiling erupt heavily; film boiling produces shimmering slow steam pockets
        const prob = reg === 1 ? 0.85 : (reg === 2 ? 0.95 : (reg === 3 ? 0.42 : 0.05));
        if (Math.random() > prob) continue;

        const slot = this.particles.find(pt => !pt.active);
        if (!slot) break;
        spawnBudget--;

        slot.active = true;
        slot.x = geo.rotCX[ix] + (Math.random() - 0.5) * 0.015;
        slot.y = geo.rotCY[ix] + ((iy / (sim.NY - 1)) - 0.45) * 0.055;
        slot.z = info.zOffset + (Math.random() > 0.5 ? 1 : -1) * (0.012 + Math.random() * 0.015);
        slot.vx = (Math.random() - 0.5) * 0.06;
        slot.vy = reg === 3 ? (0.08 + Math.random() * 0.09) : (0.18 + Math.random() * 0.24);
        slot.vz = (Math.random() - 0.5) * 0.06;
        slot.life = 0;
        slot.maxLife = reg === 3 ? (0.65 + Math.random() * 0.45) : (0.45 + Math.random() * 0.55);
        slot.size = reg === 3 ? (14 + Math.random() * 14) : (5 + Math.random() * 8);
        slot.kind = reg; // 3=vapor film mist, 1/2=bright nucleate bubbles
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
      pt.z += pt.vz * dt;
      // Above water surface, bubbles turn into rising expanding steam plumes!
      if (pt.y > waterLevelY) {
        pt.size += 26 * dt;
        pt.vy *= (1.0 - 0.5 * dt);
      }
    }
  }

  /**
   * Render frame with 1 or 2 (comparison mode) BladeSimulation instances
   */
  render(simList, viewStates, dt = 0.016) {
    this.resize();
    this.animTime += dt;

    const w = this.canvas.width;
    const h = this.canvas.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const aspect = w / h;
    const proj = mat4Perspective(36 * Math.PI / 180, aspect, 0.05, 12.0);
    const eye = [
      this.camTarget[0] + this.camDist * Math.cos(this.camPitch) * Math.sin(this.camYaw),
      this.camTarget[1] + this.camDist * Math.sin(this.camPitch),
      this.camTarget[2] + this.camDist * Math.cos(this.camPitch) * Math.cos(this.camYaw),
    ];
    const view = mat4LookAt(eye, this.camTarget, [0, 1, 0]);
    const mvp = mat4Multiply(proj, view);

    const isCompare = simList.length > 1;
    const waterLevelY = isCompare ? 0.13 : 0.085;
    const med = QUENCH_MEDIA[simList[0].params.medium] || QUENCH_MEDIA.water;

    const bladesInfo = [];
    for (let b = 0; b < simList.length; b++) {
      const sim = simList[b];
      const vs = viewStates[b];
      const yOff = isCompare ? (b === 0 ? 0.055 : -0.085) : 0.0;
      const zOff = isCompare ? (b === 0 ? 0.035 : -0.035) : 0.0;
      const geo = this._buildBladeGeometry(sim, vs, yOff, zOff);
      bladesInfo.push({ sim, viewState: vs, geo, yOffset: yOff, zOffset: zOff });
    }

    const showLiquid = this.showTank && this.polishFactor < 0.88;
    this._updateParticles(dt, bladesInfo, waterLevelY);

    if (!this.glReady || !this.gl || this.gl.isContextLost()) {
      this._renderFallback2D(bladesInfo, mvp, w, h, dpr, waterLevelY, med.color, showLiquid, isCompare);
      return;
    }

    const gl = this.gl;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.055, 0.065, 0.085, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);

    // 1. Draw blades
    for (const info of bladesInfo) {
      this._drawBladeMesh(info.geo, info.sim, info.viewState, mvp, eye, waterLevelY, med.color);
    }

    // 2. Draw Quench Tank (水舟) & Water Surface
    if (showLiquid) {
      this._drawTankAndWater(mvp, waterLevelY, med.color, 1.0 - this.polishFactor, isCompare);
    }

    // 3. Draw 3D boiling vapor & bubble particles
    if (showLiquid) {
      this._drawParticles(mvp, dpr, waterLevelY);
    }

    // 4. Draw crisp 2D screen-space annotations on overlay canvas
    this._drawOverlayHUD(bladesInfo, mvp, w, h, dpr, true);
  }

  _drawBladeMesh(geo, sim, vs, mvp, eye, waterLevelY, waterTint) {
    const gl = this.gl;
    const prog = this.bladeProg;
    if (!prog) return;
    this._clearAttribs();
    gl.useProgram(prog);

    this._bindAttrib(prog, 'aPos', this.bladeBuf.pos, geo.pos, 3);
    this._bindAttrib(prog, 'aNormal', this.bladeBuf.norm, geo.norm, 3);
    this._bindAttrib(prog, 'aUV', this.bladeBuf.uv, geo.uv, 2);
    this._bindAttrib(prog, 'aPhys1', this.bladeBuf.p1, geo.p1, 4);
    this._bindAttrib(prog, 'aPhys2', this.bladeBuf.p2, geo.p2, 4);
    this._bindAttrib(prog, 'aPhys3', this.bladeBuf.p3, geo.p3, 4);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bladeBuf.idx);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.indices, gl.DYNAMIC_DRAW);

    gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'uMVP'), false, mvp);
    gl.uniform3fv(gl.getUniformLocation(prog, 'uCamPos'), eye);
    gl.uniform1i(gl.getUniformLocation(prog, 'uViewMode'), this.viewMode);
    gl.uniform1f(gl.getUniformLocation(prog, 'uPolish'), this.polishFactor);
    gl.uniform1f(gl.getUniformLocation(prog, 'uSliceU'), sim.sliceIndex / (sim.NX - 1));
    gl.uniform1f(gl.getUniformLocation(prog, 'uHagireU'), vs.hagireOccurred ? vs.hagireLocationU : -1.0);
    gl.uniform1f(gl.getUniformLocation(prog, 'uTime'), this.animTime);
    gl.uniform1f(gl.getUniformLocation(prog, 'uWaterLevelY'), waterLevelY);
    gl.uniform3fv(gl.getUniformLocation(prog, 'uWaterTint'), waterTint);

    gl.disable(gl.BLEND);
    gl.drawElements(gl.TRIANGLES, geo.indices.length, gl.UNSIGNED_SHORT, 0);
  }

  _drawTankAndWater(mvp, waterY, tint, alphaScale, isCompare) {
    const gl = this.gl;
    const prog = this.simpleProg;
    if (!prog) return;
    this._clearAttribs();
    gl.useProgram(prog);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'uMVP'), false, mvp);
    gl.uniform1f(gl.getUniformLocation(prog, 'uTime'), this.animTime);

    const x0 = -0.58, x1 = 0.56;
    const z0 = -0.17, z1 = 0.17;
    const yBot = isCompare ? -0.19 : -0.13;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);

    const floorPos = new Float32Array([
      x0, yBot, z0, x1, yBot, z0, x1, yBot, z1,
      x0, yBot, z0, x1, yBot, z1, x0, yBot, z1,
    ]);
    const fc = [0.09, 0.08, 0.07, 0.55 * alphaScale];
    const floorCol = new Float32Array([
      ...fc, ...fc, ...fc, ...fc, ...fc, ...fc,
    ]);
    this._drawSimpleTris(prog, floorPos, floorCol, 0.0);

    const wc = [tint[0], tint[1], tint[2], 0.22 * alphaScale];
    const wcTop = [tint[0] * 1.45 + 0.08, tint[1] * 1.45 + 0.12, tint[2] * 1.45 + 0.14, 0.28 * alphaScale];
    const waterPos = new Float32Array([
      x0, waterY, z0, x1, waterY, z0, x1, waterY, z1,
      x0, waterY, z0, x1, waterY, z1, x0, waterY, z1,
      x0, yBot, z1, x1, yBot, z1, x1, waterY, z1,
      x0, yBot, z1, x1, waterY, z1, x0, waterY, z1,
      x0, yBot, z0, x1, waterY, z0, x1, yBot, z0,
      x0, yBot, z0, x0, waterY, z0, x1, waterY, z0,
    ]);
    const waterCol = new Float32Array([
      ...wcTop, ...wcTop, ...wcTop, ...wcTop, ...wcTop, ...wcTop,
      ...wc, ...wc, ...wc, ...wc, ...wc, ...wc,
      ...wc, ...wc, ...wc, ...wc, ...wc, ...wc,
    ]);
    this._drawSimpleTris(prog, waterPos, waterCol, 1.0);

    const edgePos = new Float32Array([
      x0, waterY, z0, x1, waterY, z0,
      x1, waterY, z0, x1, waterY, z1,
      x1, waterY, z1, x0, waterY, z1,
      x0, waterY, z1, x0, waterY, z0,
      x0, yBot, z0, x1, yBot, z0,
      x1, yBot, z1, x0, yBot, z1,
      x0, yBot, z1, x0, waterY, z1,
      x1, yBot, z1, x1, waterY, z1,
      x0, yBot, z0, x0, waterY, z0,
      x1, yBot, z0, x1, waterY, z0,
    ]);
    const lc = [0.55, 0.62, 0.72, 0.35 * alphaScale];
    const edgeCol = new Float32Array(20 * 4);
    for (let i = 0; i < 20; i++) edgeCol.set(lc, i * 4);

    gl.uniform1f(gl.getUniformLocation(prog, 'uIsWater'), 0.0);
    this._bindAttrib(prog, 'aPos', this.simpleBuf.pos, edgePos, 3);
    this._bindAttrib(prog, 'aCol', this.simpleBuf.col, edgeCol, 4);
    gl.drawArrays(gl.LINES, 0, 20);

    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  _drawSimpleTris(prog, posData, colData, isWater) {
    const gl = this.gl;
    gl.uniform1f(gl.getUniformLocation(prog, 'uIsWater'), isWater);
    this._bindAttrib(prog, 'aPos', this.simpleBuf.pos, posData, 3);
    this._bindAttrib(prog, 'aCol', this.simpleBuf.col, colData, 4);
    gl.drawArrays(gl.TRIANGLES, 0, posData.length / 3);
  }

  _drawParticles(mvp, dpr, waterY) {
    const gl = this.gl;
    const prog = this.partProg;
    if (!prog) return;
    const active = this.particles.filter(p => p.active);
    if (active.length === 0) return;

    const n = active.length;
    const pos = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const col = new Float32Array(n * 4);

    for (let i = 0; i < n; i++) {
      const pt = active[i];
      const f = pt.life / pt.maxLife;
      const fade = Math.sin(f * Math.PI);
      pos[i * 3 + 0] = pt.x;
      pos[i * 3 + 1] = pt.y;
      pos[i * 3 + 2] = pt.z;
      size[i] = pt.size;

      if (pt.y > waterY) {
        col.set([0.86, 0.90, 0.96, fade * 0.24], i * 4);
      } else if (pt.kind === 3) {
        col.set([0.78, 0.82, 0.98, fade * 0.28], i * 4);
      } else {
        col.set([0.72, 0.94, 1.0, fade * 0.58], i * 4);
      }
    }

    this._clearAttribs();
    gl.useProgram(prog);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'uMVP'), false, mvp);
    gl.uniform1f(gl.getUniformLocation(prog, 'uDpr'), dpr);

    this._bindAttrib(prog, 'aPos', this.partBuf.pos, pos, 3);
    this._bindAttrib(prog, 'aSize', this.partBuf.size, size, 1);
    this._bindAttrib(prog, 'aCol', this.partBuf.col, col, 4);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.drawArrays(gl.POINTS, 0, n);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  /**
   * Software 3D Canvas-2D Fallback Renderer (used automatically if WebGL is unavailable or lost)
   */
  _renderFallback2D(bladesInfo, mvp, w, h, dpr, waterY, tint, showLiquid, isCompare) {
    const ctx = this.ctx2d;
    if (!ctx) return;

    ctx.fillStyle = '#0e1116';
    ctx.fillRect(0, 0, w, h);

    // Draw quench tank wireframe in 3D projection
    if (showLiquid) {
      const x0 = -0.58, x1 = 0.56, z0 = -0.17, z1 = 0.17;
      const yBot = isCompare ? -0.19 : -0.13;
      const corners = [
        [x0, waterY, z0], [x1, waterY, z0], [x1, waterY, z1], [x0, waterY, z1],
        [x0, yBot, z0], [x1, yBot, z0], [x1, yBot, z1], [x0, yBot, z1],
      ].map((pt) => this._project(pt, mvp, w, h));

      if (corners.every(Boolean)) {
        const a = (1 - this.polishFactor) * 0.24;
        ctx.fillStyle = `rgba(${Math.round(tint[0] * 255)},${Math.round(tint[1] * 255)},${Math.round(tint[2] * 255)},${a})`;
        ctx.beginPath();
        ctx.moveTo(corners[0][0], corners[0][1]);
        ctx.lineTo(corners[1][0], corners[1][1]);
        ctx.lineTo(corners[2][0], corners[2][1]);
        ctx.lineTo(corners[3][0], corners[3][1]);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = `rgba(148,163,184,${0.32 * (1 - this.polishFactor)})`;
        ctx.lineWidth = dpr;
        const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
        ctx.beginPath();
        for (const [i, j] of edges) {
          ctx.moveTo(corners[i][0], corners[i][1]);
          ctx.lineTo(corners[j][0], corners[j][1]);
        }
        ctx.stroke();
      }
    }

    // Helper: compute fallback RGB color for a blade cell
    const cellColor = (T, fM, fB, fP, fA, hrc, sig, reg, clay, uts, u, v, sliceU) => {
      if (Math.abs(u - sliceU) < 0.015) return 'rgb(245,185,58)';
      let r = 80, g = 88, b = 98;
      if (this.viewMode === 0) {
        const pol = this.polishFactor * Math.max(0, Math.min(1, 1 - (T - 120) / 260));
        // Blackbody glow
        let gr = 0, gg = 0, gb = 0;
        if (T >= 470) {
          const t = Math.max(0, Math.min(1, (T - 470) / 480));
          const inten = Math.pow(t, 1.1) * 255 / (1 + clay * 0.9);
          gr = Math.min(255, Math.pow(t * 1.4, 0.72) * inten);
          gg = Math.min(255, Math.pow(Math.max(0, (t - 0.27) / 0.73), 1.5) * inten * 0.92);
          gb = Math.min(255, Math.pow(Math.max(0, (t - 0.60) / 0.40), 2.1) * inten * 0.65);
        }
        const clayM = Math.min(1, clay / 0.55) * (1 - pol);
        const ur = (46 * (1 - clayM) + 128 * clayM) + gr;
        const ug = (48 * (1 - clayM) + 112 * clayM) + gg;
        const ub = (54 * (1 - clayM) + 92 * clayM) + gb;
        const hamon = Math.max(0, Math.min(1, (fM - 0.30) / 0.40));
        const shinogi = v > 0.68 ? 1 : 0;
        let lum = 88 + hamon * 135 + uts * (1 - hamon) * 38;
        if (shinogi) lum = lum * 0.65 + 150 * 0.35;
        r = ur * (1 - pol) + lum * 0.96 * pol;
        g = ug * (1 - pol) + lum * 0.98 * pol;
        b = ub * (1 - pol) + lum * 1.04 * pol;
      } else if (this.viewMode === 1) {
        const t = Math.max(0, Math.min(1, (T - 20) / 880));
        r = 35 + 220 * Math.pow(t, 0.7); g = 35 + 195 * Math.pow(t, 1.6); b = 95 + 110 * (1 - Math.abs(t - 0.3) * 2);
      } else if (this.viewMode === 2) {
        r = 210 * fM + 240 * fB + 62 * fP + 245 * fA;
        g = 242 * fM + 184 * fB + 108 * fP + 88 * fA;
        b = 255 * fM + 58 * fB + 174 * fP + 42 * fA;
      } else if (this.viewMode === 3) {
        const t = Math.max(0, Math.min(1, (hrc - 18) / 48));
        r = 36 + 210 * t; g = 65 + 165 * t; b = 120 + 80 * (1 - t);
      } else if (this.viewMode === 4) {
        const t = Math.max(-1, Math.min(1, sig / 520));
        r = t > 0 ? 64 + 185 * t : 64; g = 68 + 60 * Math.max(0, -t); b = t < 0 ? 64 + 180 * (-t) : 64;
      } else {
        if (reg > 2.5) { r = 194; g = 174; b = 245; }
        else if (reg > 1.5) { r = 250; g = 168; b = 46; }
        else if (reg > 0.5) { r = 36; g = 214; b = 235; }
        else { r = 38; g = 92; b = 168; }
      }
      return `rgb(${Math.min(255, Math.max(0, Math.round(r)))},${Math.min(255, Math.max(0, Math.round(g)))},${Math.min(255, Math.max(0, Math.round(b)))})`;
    };

    // Draw each blade's front/facing side + tang using projected 3D mesh quads
    for (const info of bladesInfo) {
      const { sim, viewState, geo } = info;
      const NX = sim.NX, NY = sim.NY;
      const sliceU = sim.sliceIndex / (NX - 1);
      const side = Math.cos(this.camYaw) >= 0 ? 0 : 1;
      const vOff = side * NX * NY;

      // Tang first
      const tangNX = 6, tangNY = 4;
      const tOff = NX * NY * 2 + side * tangNX * tangNY;
      ctx.fillStyle = '#2b2826';
      ctx.strokeStyle = '#2b2826';
      ctx.lineWidth = 0.8;
      for (let ix = 0; ix < tangNX - 1; ix++) {
        for (let iy = 0; iy < tangNY - 1; iy++) {
          const ids = [tOff + ix * tangNY + iy, tOff + (ix + 1) * tangNY + iy, tOff + (ix + 1) * tangNY + (iy + 1), tOff + ix * tangNY + (iy + 1)];
          const pts = ids.map((k) => this._project([geo.pos[k * 3], geo.pos[k * 3 + 1], geo.pos[k * 3 + 2]], mvp, w, h));
          if (pts.every(Boolean)) {
            ctx.beginPath();
            ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[1][0], pts[1][1]);
            ctx.lineTo(pts[2][0], pts[2][1]); ctx.lineTo(pts[3][0], pts[3][1]);
            ctx.closePath(); ctx.fill(); ctx.stroke();
          }
        }
      }

      // Blade quads
      for (let ix = 0; ix < NX - 1; ix++) {
        const u = ix / (NX - 1);
        for (let iy = 0; iy < NY - 1; iy++) {
          const v = iy / (NY - 1);
          const cIdx = ix * NY + iy;
          const ids = [vOff + ix * NY + iy, vOff + (ix + 1) * NY + iy, vOff + (ix + 1) * NY + (iy + 1), vOff + ix * NY + (iy + 1)];
          const pts = ids.map((k) => this._project([geo.pos[k * 3], geo.pos[k * 3 + 1], geo.pos[k * 3 + 2]], mvp, w, h));
          if (!pts.every(Boolean)) continue;
          const col = cellColor(
            viewState.T[cIdx], viewState.fM[cIdx], viewState.fB[cIdx], viewState.fP[cIdx], viewState.fA[cIdx],
            viewState.hrc[cIdx], viewState.stress[cIdx], viewState.regime[cIdx], sim.clay[cIdx],
            viewState.utsuriIntensity[cIdx], u, v, sliceU
          );
          ctx.fillStyle = col;
          ctx.strokeStyle = col;
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[1][0], pts[1][1]);
          ctx.lineTo(pts[2][0], pts[2][1]); ctx.lineTo(pts[3][0], pts[3][1]);
          ctx.closePath(); ctx.fill(); ctx.stroke();
        }
      }
    }

    // Draw boiling bubbles in 2D fallback
    if (showLiquid) {
      for (const pt of this.particles) {
        if (!pt.active) continue;
        const p2 = this._project([pt.x, pt.y, pt.z], mvp, w, h);
        if (!p2) continue;
        const fade = Math.sin((pt.life / pt.maxLife) * Math.PI);
        ctx.fillStyle = pt.y > waterY
          ? `rgba(220,230,245,${fade * 0.25})`
          : (pt.kind === 3 ? `rgba(198,208,250,${fade * 0.30})` : `rgba(184,240,255,${fade * 0.55})`);
        ctx.beginPath();
        ctx.arc(p2[0], p2[1], Math.max(1.5, pt.size * 0.32 * dpr), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    this._drawOverlayHUD(bladesInfo, mvp, w, h, dpr, false);
  }

  _project(pt, mvp, w, h) {
    const x = pt[0], y = pt[1], z = pt[2];
    const cx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
    const cy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
    const cw = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
    if (cw <= 0.001) return null;
    return [(cx / cw * 0.5 + 0.5) * w, (1.0 - (cy / cw * 0.5 + 0.5)) * h];
  }

  _drawOverlayHUD(bladesInfo, mvp, w, h, dpr, shouldClear = true) {
    const ctx = this.ctx2d;
    if (!ctx) return;
    if (shouldClear) ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.font = `600 ${11 * dpr}px system-ui, -apple-system, sans-serif`;

    const isCompare = bladesInfo.length > 1;
    bladesInfo.forEach((info, bIdx) => {
      const { sim, viewState, geo } = info;

      if (isCompare) {
        const pMoto = this._project([geo.motoPos[0] - 0.08, geo.motoPos[1] + 0.055, geo.motoPos[2]], mvp, w, h);
        if (pMoto) {
          const label = bIdx === 0 ? '① 裸焼き (Bare)' : '② 土置き (Clay)';
          const badgeCol = bIdx === 0 ? 'rgba(234, 88, 12, 0.85)' : 'rgba(14, 165, 233, 0.85)';
          const tw = ctx.measureText(label).width + 14 * dpr;
          ctx.fillStyle = badgeCol;
          fillRoundRect(ctx, pMoto[0] - tw * 0.5, pMoto[1] - 11 * dpr, tw, 20 * dpr, 4 * dpr);
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.fillText(label, pMoto[0], pMoto[1] + 3 * dpr);
        }
      }

      if (bIdx === 0) {
        const pSlice = this._project([geo.slicePos[0], geo.slicePos[1] + 0.055, geo.slicePos[2]], mvp, w, h);
        if (pSlice) {
          ctx.fillStyle = 'rgba(245, 185, 58, 0.92)';
          ctx.textAlign = 'center';
          ctx.fillText('▼ 断面解析位置', pSlice[0], pSlice[1] - 4 * dpr);
        }
      }

      if (viewState.hagireOccurred && viewState.hagireLocationU >= 0) {
        const ixCrack = Math.min(sim.NX - 1, Math.max(0, Math.round(viewState.hagireLocationU * (sim.NX - 1))));
        const pCrack = this._project([geo.rotCX[ixCrack], geo.rotCY[ixCrack] - 0.05, info.zOffset], mvp, w, h);
        if (pCrack) {
          const msg = '⚠ 刃切れ発生';
          const tw = ctx.measureText(msg).width + 14 * dpr;
          ctx.fillStyle = 'rgba(220, 38, 38, 0.92)';
          fillRoundRect(ctx, pCrack[0] - tw * 0.5, pCrack[1] + 4 * dpr, tw, 20 * dpr, 4 * dpr);
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'center';
          ctx.fillText(msg, pCrack[0], pCrack[1] + 18 * dpr);
        }
      }
    });

    if (this.viewMode !== 0) {
      this._drawLegend(ctx, w, h, dpr);
    }

    ctx.restore();
  }

  _drawLegend(ctx, w, h, dpr) {
    const pad = 14 * dpr;
    const bw = 156 * dpr;
    const bh = 10 * dpr;
    const x = w - bw - pad;
    const y = h - bh - 26 * dpr;

    ctx.fillStyle = 'rgba(12, 16, 24, 0.72)';
    fillRoundRect(ctx, x - 10 * dpr, y - 22 * dpr, bw + 20 * dpr, 44 * dpr, 6 * dpr);

    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.font = `600 ${10 * dpr}px system-ui, sans-serif`;

    if (this.viewMode === 1) {
      ctx.fillText('温度 (°C)', x, y - 7 * dpr);
      const grad = ctx.createLinearGradient(x, 0, x + bw, 0);
      grad.addColorStop(0, '#141c47'); grad.addColorStop(0.3, '#42248f');
      grad.addColorStop(0.55, '#bf2e57'); grad.addColorStop(0.8, '#f5851f'); grad.addColorStop(1, '#fff5bd');
      ctx.fillStyle = grad; ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('20°C', x, y + bh + 12 * dpr);
      ctx.textAlign = 'right';
      ctx.fillText('900°C', x + bw, y + bh + 12 * dpr);
    } else if (this.viewMode === 2) {
      ctx.fillText('金属組織 (相分布)', x, y - 7 * dpr);
      const items = [
        ['#d1f5ff', 'M'], ['#f2b838', 'B'], ['#3d6bad', 'P'], ['#f55729', 'γ']
      ];
      items.forEach(([c, lbl], i) => {
        const ix = x + i * (bw / 4);
        ctx.fillStyle = c; ctx.fillRect(ix, y, 10 * dpr, 10 * dpr);
        ctx.fillStyle = '#e2e8f0'; ctx.fillText(lbl, ix + 13 * dpr, y + 9 * dpr);
      });
    } else if (this.viewMode === 3) {
      ctx.fillText('硬度 (HRC)', x, y - 7 * dpr);
      const grad = ctx.createLinearGradient(x, 0, x + bw, 0);
      grad.addColorStop(0, '#243d6b'); grad.addColorStop(0.4, '#249494');
      grad.addColorStop(0.75, '#e0b838'); grad.addColorStop(1, '#faf5e0');
      ctx.fillStyle = grad; ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('20', x, y + bh + 12 * dpr);
      ctx.textAlign = 'right';
      ctx.fillText('66 HRC', x + bw, y + bh + 12 * dpr);
    } else if (this.viewMode === 4) {
      ctx.fillText('軸方向応力 (MPa)', x, y - 7 * dpr);
      const grad = ctx.createLinearGradient(x, 0, x + bw, 0);
      grad.addColorStop(0, '#1f85f2'); grad.addColorStop(0.5, '#3d424d'); grad.addColorStop(1, '#f5332e');
      ctx.fillStyle = grad; ctx.fillRect(x, y, bw, bh);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('圧縮 -500', x, y + bh + 12 * dpr);
      ctx.textAlign = 'right';
      ctx.fillText('引張 +500', x + bw, y + bh + 12 * dpr);
    } else {
      ctx.fillText('沸騰伝熱レジーム', x, y - 7 * dpr);
      const items = [
        ['#c2adf5', '膜'], ['#faa82e', '遷'], ['#24d6eb', '核'], ['#265ca8', '対']
      ];
      items.forEach(([c, lbl], i) => {
        const ix = x + i * (bw / 4);
        ctx.fillStyle = c; ctx.fillRect(ix, y, 10 * dpr, 10 * dpr);
        ctx.fillStyle = '#e2e8f0'; ctx.fillText(lbl, ix + 13 * dpr, y + 9 * dpr);
      });
    }
  }
}
