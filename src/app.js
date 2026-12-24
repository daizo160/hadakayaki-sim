/**
 * Application Controller for 日本刀 裸焼きシミュレータ
 * Connects BladeSimulation(s), SwordRenderer3D, Scientific 2D Charts, Presets, Timeline Scrubber, and CSV Export.
 */

import {
  BladeSimulation,
  DEFAULT_PARAMS,
  PRESETS,
  QUENCH_MEDIA,
  SURFACE_STATES,
  TSUKURIKOMI,
  STEEL_STRUCTURES,
  HARDENABILITY_GRADES,
  HAMON_PATTERNS,
  ENTRY_MODES,
  blackbodyColor,
  getCriticalTemps,
} from './physics.js';
import { SwordRenderer3D } from './renderer3d.js';
import {
  drawCrossSection,
  drawHamonStrip,
  drawCCTDiagram,
  drawBoilingCurve,
  drawSoriStressChart,
} from './charts.js';

export function initApp() {
  const state = {
    params: { ...PRESETS[0].params },
    compareMode: false,
    playing: true,
    speed: 1.0,
    scrubIndex: -1, // -1 = live head
    activeTab: 'section',
    csField: 'phase',
    viewMode: 0,
    polishManual: false,
    polishValue: 0.0,
    showTank: true,
    paramTab: 'quench',
    sim: null,
    simClay: null,
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  // Initialize 3D Renderer
  const renderer = new SwordRenderer3D($('canvas-3d'), $('canvas-3d-hud'));

  function rebuildSimulations(autoPlay = true) {
    state.sim = new BladeSimulation(state.params);
    state.simClay = state.compareMode
      ? new BladeSimulation({ ...state.params, useClay: true })
      : null;
    state.scrubIndex = -1;
    state.playing = autoPlay;
    if (!state.polishManual) {
      state.polishValue = 0.0;
      renderer.polishFactor = 0.0;
      const ps = $('polish-slider');
      if (ps) ps.value = '0';
      const pv = $('polish-val');
      if (pv) pv.textContent = '0%';
    }
    updatePlayButton();
    updateScrubberRange();
    renderAllViews(0);
  }

  function stepInstantToEnd() {
    state.sim.step(20.0);
    if (state.simClay) state.simClay.step(20.0);
    state.playing = false;
    state.scrubIndex = -1;
    if (!state.polishManual) {
      state.polishValue = 0.9;
      renderer.polishFactor = 0.9;
      $('polish-slider').value = '90';
      $('polish-val').textContent = '90%';
    }
    updatePlayButton();
    updateScrubberRange();
    renderAllViews(0.016);
  }

  function updatePlayButton() {
    const btn = $('btn-play');
    if (!btn) return;
    if (state.sim.finished && state.scrubIndex < 0) {
      btn.textContent = '再焼入れ';
    } else if (state.playing) {
      btn.textContent = '一時停止';
    } else {
      btn.textContent = state.sim.time > 0.01 ? '再開' : '焼入れ開始';
    }
  }

  function updateScrubberRange() {
    const sc = $('timeline-scrubber');
    if (!sc) return;
    const maxIdx = Math.max(0, state.sim.snapshots.length - 1);
    sc.max = String(maxIdx);
    sc.value = String(state.scrubIndex >= 0 ? Math.min(state.scrubIndex, maxIdx) : maxIdx);
  }

  function getActiveViewStates() {
    const vs1 = state.sim.getViewState(state.scrubIndex);
    const vs2 = state.simClay ? state.simClay.getViewState(state.scrubIndex) : null;
    return [vs1, vs2];
  }

  function updateTelemetry(vs1, vs2) {
    const ix = state.sim.sliceIndex;
    const idxEdge = ix * state.sim.NY + 0;
    const idxSpine = ix * state.sim.NY + (state.sim.NY - 1);

    const tEdge = vs1.T[idxEdge];
    const tSpine = vs1.T[idxSpine];
    const hrcEdge = vs1.hrc[idxEdge];
    const fMEdge = vs1.fM[idxEdge] * 100;
    const dSori = vs1.deltaSoriMm;
    const risk = vs1.hagireRisk;

    $('kpi-time').textContent = `${vs1.time.toFixed(2)} s`;
    $('kpi-temp').textContent = `${tEdge.toFixed(0)} / ${tSpine.toFixed(0)}°C`;

    const soriSign = dSori > 0.2 ? '+' : '';
    const soriTag = dSori < -0.5 ? '逆反り' : (dSori > 0.5 ? '正反り' : '中立');
    $('kpi-sori').textContent = `${soriSign}${dSori.toFixed(1)} mm`;
    $('kpi-sori-sub').textContent = `計 ${vs1.soriMm.toFixed(1)}mm (${soriTag})`;

    $('kpi-hrc').textContent = `${hrcEdge.toFixed(1)} HRC`;
    $('kpi-hrc-sub').textContent = `刃先 M率 ${fMEdge.toFixed(0)}%`;

    const riskEl = $('kpi-hagire');
    const riskSub = $('kpi-hagire-sub');
    riskEl.textContent = `${risk.toFixed(0)}%`;
    if (vs1.hagireOccurred || risk >= 100) {
      riskEl.style.color = 'var(--error, #ef4444)';
      riskSub.textContent = '刃切れ発生';
    } else if (risk >= 70) {
      riskEl.style.color = 'var(--warning, #f59e0b)';
      riskSub.textContent = '高リスク（要注意）';
    } else {
      riskEl.style.color = 'var(--success, #22c55e)';
      riskSub.textContent = '安全圏';
    }

    const regNames = ['自然対流', '核沸騰', '遷移沸騰', '膜沸騰'];
    const regEdge = vs1.immersionProgress < 0.02 ? '投入前' : regNames[vs1.regime[idxEdge]];
    $('kpi-boiling').textContent = regEdge;
    $('kpi-boiling-sub').textContent = vs2
      ? `土置 Δ${vs2.deltaSoriMm >= 0 ? '+' : ''}${vs2.deltaSoriMm.toFixed(1)}mm / ${vs2.hagireRisk.toFixed(0)}%`
      : (state.params.useClay ? '焼刃土あり' : '焼刃土なし（裸）');
  }

  function updateSummaryTab() {
    const container = $('summary-content');
    if (!container) return;
    const s1 = state.sim.getSummary();
    const s2 = state.simClay ? state.simClay.getSummary() : null;
    const { Ac1, Ac3, Ms } = getCriticalTemps(state.params.carbonEdge);

    // Metallurgical diagnostic notes tailored to this exact run
    const notes = [];
    if (s1.hagireOccurred) {
      notes.push('刃先の急冷マルテンサイト変態に伴う衝撃引張応力が鋼の破壊限界を超え、刃切れ（焼割れ）が発生しました。水温を上げる（湯加減 35〜45℃）、焼入れ温度を下げる、または油・土置きへの変更で防止できます。');
    } else if (s1.hagireRisk >= 70) {
      notes.push('刃切れ限界に近い極めて高い応力が発生しています。純粋な水裸焼き特有のシビアな条件であり、わずかな過熱や水温低下で焼割れへ移行します。');
    } else {
      notes.push('刃切れリスクは許容範囲内に収まっています。');
    }

    if (!state.params.useClay) {
      if (s1.yakibaRatioPct > 65) {
        notes.push('焼刃土がないため刀身全体が臨界冷却速度を超え、皆焼〜全面焼入れ状態になっています。棟側もマルテンサイト膨張したため、最終反りは小さく留まっています。');
      } else if (s1.edgeMartensitePct < 35) {
        notes.push('蒸気膜（ライデンフロスト効果）または冷却剤の穏やかさにより、刃先がパーライトノーズを回避できず「焼き甘」になりました。攪拌を強めるか水温を下げてください。');
      } else {
        notes.push(`焼刃土なしでも、刃先の薄さ（エッジ効果による蒸気膜早期崩壊）と棟の肉厚差だけで刃先 ${s1.edgeHrc.toFixed(1)} HRC / 棟 ${s1.spineHrc.toFixed(1)} HRC の硬度勾配と自然直刃が形成されました。`);
      }
    }

    if (s2) {
      const riskDiff = s1.hagireRisk - s2.hagireRisk;
      notes.push(`土置き比較: 焼刃土により刃切れリスクが ${s1.hagireRisk.toFixed(0)}% → ${s2.hagireRisk.toFixed(0)}%（${riskDiff >= 0 ? '-' : '+'}${Math.abs(riskDiff).toFixed(0)} pt）に変化し、焼刃土の模様通りの刃文が形成されています。`);
    }

    const row = (label, v1, v2) => `
      <tr>
        <td class="text-muted">${label}</td>
        <td class="mono text-right" style="font-weight:600;">${v1}</td>
        ${s2 ? `<td class="mono text-right text-sky" style="font-weight:600;">${v2}</td>` : ''}
      </tr>`;

    container.innerHTML = `
      <div class="summary-grid">
        <div>
          <div class="summary-box">
            <div class="kpi-label">鑑定判定（仕上がり）</div>
            <div style="font-size:15px; font-weight:700; margin-top:2px;">${s1.hamonGrade}</div>
            <div class="kpi-label" style="margin-top:4px;">
              臨界点: Ac1=${Ac1}°C / Ac3=${Ac3.toFixed(0)}°C / Ms=${Ms.toFixed(0)}°C (C=${state.params.carbonEdge.toFixed(2)}%)
            </div>
          </div>
          <table class="summary-table">
            <thead>
              <tr>
                <th class="text-left">評価指標</th>
                <th class="text-right">${state.params.useClay ? '土置き' : '① 裸焼き'}</th>
                ${s2 ? '<th class="text-right text-sky">② 土置き比較</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${row('刃先平均硬度 (HRC)', s1.edgeHrc.toFixed(1), s2?.edgeHrc.toFixed(1))}
              ${row('棟平均硬度 (HRC)', s1.spineHrc.toFixed(1), s2?.spineHrc.toFixed(1))}
              ${row('刃先−棟 硬度差', `+${s1.differentialHardness.toFixed(1)}`, s2 ? `+${s2.differentialHardness.toFixed(1)}` : '')}
              ${row('刃先マルテンサイト率', `${s1.edgeMartensitePct.toFixed(0)}%`, s2 ? `${s2.edgeMartensitePct.toFixed(0)}%` : '')}
              ${row('焼刃幅占有率', `${s1.yakibaRatioPct.toFixed(0)}%`, s2 ? `${s2.yakibaRatioPct.toFixed(0)}%` : '')}
              ${row('映り強度指数', `${s1.utsuriScore.toFixed(0)} / 100`, s2 ? `${s2.utsuriScore.toFixed(0)} / 100` : '')}
              ${row('最大逆反り (過渡期)', `${s1.minDeltaSoriMm.toFixed(1)} mm`, s2 ? `${s2.minDeltaSoriMm.toFixed(1)} mm` : '')}
              ${row('最終反り変化 ΔSori', `${s1.deltaSoriMm >= 0 ? '+' : ''}${s1.deltaSoriMm.toFixed(1)} mm`, s2 ? `${s2.deltaSoriMm >= 0 ? '+' : ''}${s2.deltaSoriMm.toFixed(1)} mm` : '')}
              ${row('刃切れリスク最大値', `${s1.hagireRisk.toFixed(0)}%`, s2 ? `${s2.hagireRisk.toFixed(0)}%` : '')}
            </tbody>
          </table>
        </div>
        <div style="display:flex; flex-direction:column; gap:12px;">
          <div class="summary-box">
            <div style="font-size:12px; font-weight:600;">冶金学的所見・解析メモ</div>
            <ul class="notes-list">
              ${notes.map((n) => `<li>${n}</li>`).join('')}
            </ul>
          </div>
          <div>
            <button id="btn-export-csv" class="btn-primary">時系列データをCSV出力</button>
          </div>
        </div>
      </div>
    `;

    const exportBtn = $('btn-export-csv');
    if (exportBtn) {
      exportBtn.onclick = () => {
        const csv = state.sim.exportCSV();
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `hadakayaki_sim_${state.params.medium}_${state.params.bathTemp}C.csv`;
        a.click();
        URL.revokeObjectURL(url);
      };
    }
  }

  function renderAllViews(dt = 0.016) {
    const [vs1, vs2] = getActiveViewStates();
    const simList = state.simClay ? [state.sim, state.simClay] : [state.sim];
    const vsList = state.simClay ? [vs1, vs2] : [vs1];

    renderer.render(simList, vsList, dt);
    updateTelemetry(vs1, vs2);

    if (state.activeTab === 'section') {
      drawCrossSection($('canvas-section'), state.sim, vs1, state.csField);
      drawHamonStrip($('canvas-hamon'), state.sim, vs1, state.simClay, vs2);
    } else if (state.activeTab === 'cct') {
      drawCCTDiagram($('canvas-cct'), state.sim, vs1.time, state.simClay);
    } else if (state.activeTab === 'boiling') {
      drawBoilingCurve($('canvas-boiling'), state.sim, vs1, state.simClay, vs2);
    } else if (state.activeTab === 'sori') {
      drawSoriStressChart($('canvas-sori'), state.sim, vs1.time, state.simClay);
    } else if (state.activeTab === 'summary') {
      updateSummaryTab();
    }
  }

  // ============================================================
  // Populate Controls & Bindings
  // ============================================================

  function populateSelect(id, dict) {
    const el = $(id);
    if (!el) return;
    el.innerHTML = Object.values(dict)
      .map((item) => `<option value="${item.id}">${item.name}</option>`)
      .join('');
  }

  populateSelect('param-medium', QUENCH_MEDIA);
  populateSelect('param-surface', SURFACE_STATES);
  populateSelect('param-tsukurikomi', TSUKURIKOMI);
  populateSelect('param-structure', STEEL_STRUCTURES);
  populateSelect('param-hardenability', HARDENABILITY_GRADES);
  populateSelect('param-hamon', HAMON_PATTERNS);
  populateSelect('param-entry-mode', ENTRY_MODES);

  // Presets dropdown
  const presetSel = $('preset-select');
  presetSel.innerHTML = PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');

  function updateFireColorSwatch() {
    const T = state.params.quenchTemp;
    const [r, g, b] = blackbodyColor(T);
    const rr = Math.min(255, Math.round(r * 220));
    const gg = Math.min(255, Math.round(g * 220));
    const bb = Math.min(255, Math.round(b * 220));
    const sw = $('fire-swatch');
    if (sw) sw.style.backgroundColor = `rgb(${rr},${gg},${bb})`;
    const lbl = $('fire-color-name');
    if (lbl) {
      if (T < 745) lbl.textContent = '暗赤（Ac1付近・焼入不足）';
      else if (T < 790) lbl.textContent = '緋色・夕焼け（低温適温）';
      else if (T < 840) lbl.textContent = '柿色・明赤橙（標準適温）';
      else if (T < 880) lbl.textContent = '明橙（高温・荒沸傾向）';
      else lbl.textContent = '山吹色（過熱・刃切れ危険）';
    }
  }

  function syncUIFromParams() {
    const p = state.params;
    const setVal = (id, v, txtId, fmt) => {
      const el = $(id);
      if (el) el.value = String(v);
      if (txtId && $(txtId)) $(txtId).textContent = fmt ? fmt(v) : String(v);
    };

    setVal('param-quench-temp', p.quenchTemp, 'val-quench-temp', (v) => `${v}°C`);
    setVal('param-edge-bias', p.edgeTempBias, 'val-edge-bias', (v) => `+${v}°C`);
    setVal('param-medium', p.medium);
    setVal('param-bath-temp', p.bathTemp, 'val-bath-temp', (v) => `${v}°C`);
    setVal('param-agitation', p.agitation, 'val-agitation', (v) => `${Math.round(v * 100)}%`);
    setVal('param-entry-mode', p.entryMode);
    setVal('param-entry-speed', p.entrySpeed, 'val-entry-speed', (v) => `${Number(v).toFixed(2)} m/s`);

    $('param-use-clay').checked = p.useClay;
    setVal('param-surface', p.surfaceState);
    setVal('param-clay-spine', p.claySpineMm, 'val-clay-spine', (v) => `${Number(v).toFixed(1)} mm`);
    setVal('param-clay-edge', p.clayEdgeMm, 'val-clay-edge', (v) => `${Number(v).toFixed(2)} mm`);
    setVal('param-hamon', p.hamonPattern);

    setVal('param-tsukurikomi', p.tsukurikomi);
    setVal('param-length', p.lengthCm, 'val-length', (v) => `${v} cm`);
    setVal('param-width', p.widthMm, 'val-width', (v) => `${v} mm`);
    setVal('param-saki-width', p.sakiWidthMm, 'val-saki-width', (v) => `${v} mm`);
    setVal('param-thickness', p.thicknessMm, 'val-thickness', (v) => `${Number(v).toFixed(1)} mm`);
    setVal('param-saki-thickness', p.sakiThicknessMm, 'val-saki-thickness', (v) => `${Number(v).toFixed(1)} mm`);
    setVal('param-init-sori', p.initialSoriMm, 'val-init-sori', (v) => `${Number(v).toFixed(1)} mm`);

    setVal('param-structure', p.structure);
    setVal('param-c-edge', p.carbonEdge, 'val-c-edge', (v) => `${Number(v).toFixed(2)}%`);
    setVal('param-c-core', p.carbonCore, 'val-c-core', (v) => `${Number(v).toFixed(2)}%`);
    setVal('param-hardenability', p.hardenability);

    $('toggle-compare').checked = state.compareMode;
    $('clay-controls-box').style.opacity = (p.useClay || state.compareMode) ? '1' : '0.55';
    $('core-carbon-row').style.display = p.structure === 'maru' ? 'none' : 'block';
    updateFireColorSwatch();
  }

  function bindRange(id, key, txtId, fmt, isFloat = true) {
    const el = $(id);
    if (!el) return;
    el.addEventListener('input', () => {
      const val = isFloat ? parseFloat(el.value) : parseInt(el.value, 10);
      state.params[key] = val;
      if (txtId && $(txtId)) $(txtId).textContent = fmt(val);
      if (key === 'quenchTemp') updateFireColorSwatch();
    });
    el.addEventListener('change', () => {
      state.polishManual = false;
      rebuildSimulations(true);
    });
  }

  function bindSelect(id, key) {
    const el = $(id);
    if (!el) return;
    el.addEventListener('change', () => {
      state.params[key] = el.value;
      syncUIFromParams();
      state.polishManual = false;
      rebuildSimulations(true);
    });
  }

  bindRange('param-quench-temp', 'quenchTemp', 'val-quench-temp', (v) => `${v}°C`, false);
  bindRange('param-edge-bias', 'edgeTempBias', 'val-edge-bias', (v) => `+${v}°C`, false);
  bindSelect('param-medium', 'medium');
  bindRange('param-bath-temp', 'bathTemp', 'val-bath-temp', (v) => `${v}°C`, false);
  bindRange('param-agitation', 'agitation', 'val-agitation', (v) => `${Math.round(v * 100)}%`, true);
  bindSelect('param-entry-mode', 'entryMode');
  bindRange('param-entry-speed', 'entrySpeed', 'val-entry-speed', (v) => `${v.toFixed(2)} m/s`, true);

  $('param-use-clay').addEventListener('change', (e) => {
    state.params.useClay = e.target.checked;
    if (e.target.checked) state.compareMode = false;
    syncUIFromParams();
    state.polishManual = false;
    rebuildSimulations(true);
  });
  bindSelect('param-surface', 'surfaceState');
  bindRange('param-clay-spine', 'claySpineMm', 'val-clay-spine', (v) => `${v.toFixed(1)} mm`, true);
  bindRange('param-clay-edge', 'clayEdgeMm', 'val-clay-edge', (v) => `${v.toFixed(2)} mm`, true);
  bindSelect('param-hamon', 'hamonPattern');

  bindSelect('param-tsukurikomi', 'tsukurikomi');
  bindRange('param-length', 'lengthCm', 'val-length', (v) => `${v} cm`, false);
  bindRange('param-width', 'widthMm', 'val-width', (v) => `${v} mm`, false);
  bindRange('param-saki-width', 'sakiWidthMm', 'val-saki-width', (v) => `${v} mm`, false);
  bindRange('param-thickness', 'thicknessMm', 'val-thickness', (v) => `${v.toFixed(1)} mm`, true);
  bindRange('param-saki-thickness', 'sakiThicknessMm', 'val-saki-thickness', (v) => `${v.toFixed(1)} mm`, true);
  bindRange('param-init-sori', 'initialSoriMm', 'val-init-sori', (v) => `${v.toFixed(1)} mm`, true);

  bindSelect('param-structure', 'structure');
  bindRange('param-c-edge', 'carbonEdge', 'val-c-edge', (v) => `${v.toFixed(2)}%`, true);
  bindRange('param-c-core', 'carbonCore', 'val-c-core', (v) => `${v.toFixed(2)}%`, true);
  bindSelect('param-hardenability', 'hardenability');

  // Preset selection
  presetSel.addEventListener('change', () => {
    const pr = PRESETS.find((x) => x.id === presetSel.value);
    if (!pr) return;
    state.params = { ...pr.params };
    state.compareMode = Boolean(pr.compareMode);
    $('preset-desc').textContent = pr.desc;
    state.polishManual = false;
    syncUIFromParams();
    rebuildSimulations(true);
  });
  $('preset-desc').textContent = PRESETS[0].desc;

  // Compare mode toggle
  $('toggle-compare').addEventListener('change', (e) => {
    state.compareMode = e.target.checked;
    if (state.compareMode) state.params.useClay = false;
    syncUIFromParams();
    state.polishManual = false;
    rebuildSimulations(true);
  });

  // Playback buttons
  $('btn-play').addEventListener('click', () => {
    if (state.sim.finished && state.scrubIndex < 0) {
      state.polishManual = false;
      rebuildSimulations(true);
      return;
    }
    if (state.scrubIndex >= 0) {
      state.scrubIndex = -1;
    }
    state.playing = !state.playing;
    updatePlayButton();
  });

  $('btn-reset').addEventListener('click', () => {
    state.polishManual = false;
    rebuildSimulations(false);
  });

  $('btn-instant').addEventListener('click', () => {
    stepInstantToEnd();
  });

  $('speed-select').addEventListener('change', (e) => {
    state.speed = parseFloat(e.target.value);
  });

  // Timeline Scrubber
  $('timeline-scrubber').addEventListener('input', (e) => {
    const idx = parseInt(e.target.value, 10);
    state.playing = false;
    state.scrubIndex = idx;
    const snap = state.sim.snapshots[idx];
    if (snap && !state.polishManual) {
      const targetPol = snap.time >= 18.0 ? 0.88 : 0.0;
      state.polishValue = targetPol;
      renderer.polishFactor = targetPol;
      $('polish-slider').value = String(Math.round(targetPol * 100));
      $('polish-val').textContent = `${Math.round(targetPol * 100)}%`;
    }
    updatePlayButton();
    renderAllViews(0);
  });

  // 3D View Mode buttons
  document.querySelectorAll('[data-view-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.viewMode = parseInt(btn.dataset.viewMode, 10);
      renderer.viewMode = state.viewMode;
      document.querySelectorAll('[data-view-mode]').forEach((b) => {
        b.classList.toggle('active-pill', b === btn);
      });
      renderAllViews(0);
    });
  });

  // Camera Presets
  document.querySelectorAll('[data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      renderer.setCameraPreset(btn.dataset.cam);
    });
  });

  // Polish slider (研ぎ上がり)
  $('polish-slider').addEventListener('input', (e) => {
    state.polishManual = true;
    state.polishValue = parseInt(e.target.value, 10) / 100;
    renderer.polishFactor = state.polishValue;
    $('polish-val').textContent = `${e.target.value}%`;
  });

  // Slice position slider (断面位置)
  $('slice-slider').addEventListener('input', (e) => {
    const pct = parseInt(e.target.value, 10);
    $('slice-val').textContent = `${pct}%`;
    const newIdx = Math.max(2, Math.min(state.sim.NX - 3, Math.round((pct / 100) * (state.sim.NX - 1))));
    if (newIdx !== state.sim.sliceIndex) {
      state.sim.sliceIndex = newIdx;
      if (state.simClay) state.simClay.sliceIndex = newIdx;
      renderAllViews(0);
    }
  });

  // Cross-section field buttons
  document.querySelectorAll('[data-cs-field]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.csField = btn.dataset.csField;
      document.querySelectorAll('[data-cs-field]').forEach((b) => {
        b.classList.toggle('active-pill', b === btn);
      });
      renderAllViews(0);
    });
  });

  // Analysis tabs
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      document.querySelectorAll('[data-tab]').forEach((b) => {
        b.classList.toggle('active-tab', b === btn);
      });
      document.querySelectorAll('[data-tab-panel]').forEach((panel) => {
        panel.classList.toggle('hidden', panel.dataset.tabPanel !== state.activeTab);
      });
      renderAllViews(0);
    });
  });

  // Parameter sidebar category tabs
  document.querySelectorAll('[data-ptab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.paramTab = btn.dataset.ptab;
      document.querySelectorAll('[data-ptab]').forEach((b) => {
        b.classList.toggle('active-tab', b === btn);
      });
      document.querySelectorAll('[data-ptab-panel]').forEach((panel) => {
        panel.classList.toggle('hidden', panel.dataset.ptabPanel !== state.paramTab);
      });
    });
  });

  // Theme change redraw listener (for live light/dark switching)
  window.addEventListener('themechange', () => renderAllViews(0));
  window.addEventListener('resize', () => renderAllViews(0));

  // Initial sync & start
  syncUIFromParams();
  rebuildSimulations(true);

  // Main Animation Loop
  let lastFrame = performance.now();
  let summaryTimer = 0;

  function loop(now) {
    const dtReal = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;

    if (state.playing && !state.sim.finished) {
      const dtSim = dtReal * state.speed;
      state.sim.step(dtSim);
      if (state.simClay) state.simClay.step(dtSim);
      updateScrubberRange();
      if (state.sim.finished) {
        state.playing = false;
        updatePlayButton();
      }
    }

    // Gentle auto-polish reveal once blade finishes quenching (unless user manually moved slider)
    if (state.sim.finished && !state.polishManual && state.scrubIndex < 0 && state.polishValue < 0.88) {
      state.polishValue = Math.min(0.88, state.polishValue + dtReal * 0.45);
      renderer.polishFactor = state.polishValue;
      const pct = Math.round(state.polishValue * 100);
      $('polish-slider').value = String(pct);
      $('polish-val').textContent = `${pct}%`;
    }

    summaryTimer += dtReal;
    if (state.activeTab === 'summary' && summaryTimer < 0.25) {
      // Avoid thrashing DOM inside summary tab at 60fps
      const [vs1, vs2] = getActiveViewStates();
      const simList = state.simClay ? [state.sim, state.simClay] : [state.sim];
      const vsList = state.simClay ? [vs1, vs2] : [vs1];
      renderer.render(simList, vsList, dtReal);
      updateTelemetry(vs1, vs2);
    } else {
      if (summaryTimer >= 0.25) summaryTimer = 0;
      renderAllViews(dtReal);
    }

    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}
