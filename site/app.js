/**
 * GridWallVTT — Interactive Zero-Upload Battlemap Prep Studio UI
 * Strictly zero network requests and zero external CDNs (connect-src 'none').
 */

import {
  FREE_LIMITS,
  autoDetectWallsFromRGBA,
  computeGridResamplePlan,
  computeVisibilityPolygon,
  evaluateTierGate,
  exportDD2VTT,
  exportFoundryScene,
  extractJpegsFromPdfBytes,
  floodFillRoomWalls,
  transformGeometryToPlan,
  verifyProLicenseKey,
} from './core.js';
import { SAMPLES } from './samples_bundle.js';

const STORAGE_LICENSE_KEY = 'gridwallvtt_pro_key_v1';
const STORAGE_THEME_KEY = 'gridwallvtt_theme_v1';
export const GUMROAD_PRO_URL = 'https://santorocapital.gumroad.com/l/gridwallvtt-pro';

// ============================================================================
// APPLICATION STATE
// ============================================================================

const state = {
  // Active image bitmap / offscreen working canvas
  mapCanvas: document.createElement('canvas'),
  mapName: 'Sunken Crypt (B&W Dungeon)',
  mapSlug: 'sunken-crypt',
  origByteSize: 0,
  webpDataUrl: '',
  webpByteSize: 0,
  webpQuality: 0.82,

  // Grid & calibration state
  ppg: 70,
  cal: { x1: 70, y1: 70, x2: 420, y2: 420, cols: 5, rows: 5, targetPpg: 70 },
  draggingHandle: null, // 'A' | 'B' | 'torch' | 'pan' | null

  // Walls, Portals, Lights & Undo History
  walls: [], // [{ id, a:{x,y}, b:{x,y}, type:'wall'|'door'|'window', doorState:'closed'|'open' }]
  lights: [], // [{ id, x, y, rangePx, color }]
  undoStack: [],
  activeChainStart: null,
  hoveredWallIdx: -1,

  // Live 60fps Raycast Torch
  torch: { x: 490, y: 245 },
  torchRadiusSquares: 6.0,
  showFog: true,
  showGrid: true,
  showWalls: true,

  // Mode & Viewport Camera
  mode: 'torch', // 'calibrate' | 'flood' | 'draw' | 'portal' | 'light' | 'torch'
  zoom: 1,
  panX: 24,
  panY: 24,
  panStart: null,
  mouseMap: { x: 0, y: 0 },
  spaceHeld: false,

  // Batch Queue
  batchQueue: [], // [{ id, name, slug, dataUrl, byteSize, width, height }]
  activeBatchId: null,

  // License Tier
  isPro: false,
  proPayload: null,
};

// ============================================================================
// DOM REFERENCES
// ============================================================================

const $ = (id) => document.getElementById(id);

const els = {
  canvas: $('studioCanvas'),
  viewport: $('canvasViewport'),
  dropZone: $('dropZone'),
  fileInput: $('fileInput'),
  batchStrip: $('batchStrip'),
  batchCountLabel: $('batchCountLabel'),
  batchList: $('batchList'),
  btnClearBatch: $('btnClearBatch'),

  btnDemoDungeon: $('btnDemoDungeon'),
  btnDemoTavern: $('btnDemoTavern'),
  btnTheme: $('btnTheme'),
  btnProModal: $('btnProModal'),
  tierBadge: $('tierBadge'),

  btnUndo: $('btnUndo'),
  modeHelp: $('modeHelp'),
  calCols: $('calCols'),
  calRows: $('calRows'),
  targetPpg: $('targetPpg'),
  lockSquare: $('lockSquare'),
  cropWhole: $('cropWhole'),
  webpQuality: $('webpQuality'),
  webpQualityVal: $('webpQualityVal'),
  driftBadge: $('driftBadge'),
  origBytes: $('origBytes'),
  webpBytes: $('webpBytes'),
  savingsPct: $('savingsPct'),
  btnApplyResample: $('btnApplyResample'),

  darkThreshold: $('darkThreshold'),
  darkThreshVal: $('darkThreshVal'),
  dpEpsilon: $('dpEpsilon'),
  dpEpsilonVal: $('dpEpsilonVal'),
  floodTolerance: $('floodTolerance'),
  floodTolVal: $('floodTolVal'),
  snapMode: $('snapMode'),
  btnAutoWall: $('btnAutoWall'),
  btnRoomFloodMode: $('btnRoomFloodMode'),
  btnClearWalls: $('btnClearWalls'),
  wallStats: $('wallStats'),

  toggleFog: $('toggleFog'),
  torchRadius: $('torchRadius'),
  torchRadiusVal: $('torchRadiusVal'),
  tierMeter: $('tierMeter'),
  meterGrid: $('meterGrid'),
  meterWalls: $('meterWalls'),
  btnExportDD2VTT: $('btnExportDD2VTT'),
  btnQuickExport: $('btnQuickExport'),
  btnExportFoundry: $('btnExportFoundry'),
  btnExportWebP: $('btnExportWebP'),

  mapTitle: $('mapTitle'),
  mapMeta: $('mapMeta'),
  toggleGridOverlay: $('toggleGridOverlay'),
  toggleWallOverlay: $('toggleWallOverlay'),
  btnZoomOut: $('btnZoomOut'),
  btnZoomIn: $('btnZoomIn'),
  btnZoomFit: $('btnZoomFit'),
  zoomLabel: $('zoomLabel'),
  statusText: $('statusText'),
  cursorCoords: $('cursorCoords'),

  proDialog: $('proDialog'),
  btnClosePro: $('btnClosePro'),
  proGateAlert: $('proGateAlert'),
  gumroadCheckoutLink: $('gumroadCheckoutLink'),
  polarCheckoutLink: $('polarCheckoutLink') || $('gumroadCheckoutLink'),
  licenseForm: $('licenseForm'),
  licenseKeyInput: $('licenseKeyInput'),
  licenseFeedback: $('licenseFeedback'),
  proActiveBox: $('proActiveBox'),
  proActiveInfo: $('proActiveInfo'),
  btnDeactivatePro: $('btnDeactivatePro'),
};

const ctx = els.canvas.getContext('2d');
let renderScheduled = false;

const MODE_DESCRIPTIONS = {
  calibrate:
    'Drag handles <strong>A</strong> &amp; <strong>B</strong> onto grid intersections spanning multiple squares to eliminate fractional drift.',
  flood:
    'Click any room floor on a full-color map to trace clean perimeter walls around furniture &amp; rugs automatically.',
  draw:
    'Click to place chained wall segments (respects Grid Snap). Right-click or press <strong>Esc</strong> to end the chain.',
  portal:
    'Click any wall to cycle <strong>Wall → Closed Door → Open Door → Window</strong>. Shift+Click splits a wall; Right-click deletes it.',
  light:
    'Click on the map to place a dynamic light source. Right-click near an existing light to remove it.',
  torch:
    'Move or drag the glowing Torch Token across the map to preview real-time Torch & Fog-of-War.',
};

// ============================================================================
// STARTUP & PERSISTENCE
// ============================================================================

async function init() {
  applySavedTheme();
  bindUIEvents();
  resizeCanvasToViewport();
  window.addEventListener('resize', () => {
    resizeCanvasToViewport();
    scheduleRender();
  });

  await restoreSavedLicense();

  // Immediately load Demo 1 (Sunken Crypt B&W Dungeon) so users see an interactive workspace on first paint
  await loadSampleMap('dungeon', { autoTraceImmediately: true });
}

function applySavedTheme() {
  const saved = localStorage.getItem(STORAGE_THEME_KEY);
  if (saved === 'light' || saved === 'dark') {
    document.documentElement.dataset.theme = saved;
  }
}

function toggleTheme() {
  const cur = document.documentElement.dataset.theme;
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const next = cur ? (cur === 'dark' ? 'light' : 'dark') : prefersDark ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem(STORAGE_THEME_KEY, next);
  scheduleRender();
}

async function restoreSavedLicense() {
  const savedKey = localStorage.getItem(STORAGE_LICENSE_KEY);
  if (!savedKey) {
    updateTierUI();
    return;
  }
  const res = await verifyProLicenseKey(savedKey);
  if (res.valid) {
    state.isPro = true;
    state.proPayload = res.payload;
    els.licenseKeyInput.value = savedKey;
  } else {
    localStorage.removeItem(STORAGE_LICENSE_KEY);
    state.isPro = false;
    state.proPayload = null;
  }
  updateTierUI();
}

// ============================================================================
// IMAGE LOADING, DEMO MAPS & LOCAL PDF EXTRACTOR
// ============================================================================

function loadImageFromDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image data.'));
    img.src = dataUrl;
  });
}

async function loadSampleMap(sampleId, { autoTraceImmediately = false } = {}) {
  const sample = SAMPLES[sampleId];
  if (!sample) return;

  const img = await loadImageFromDataUrl(sample.dataUrl);
  setActiveMapImage(img, {
    name: sample.name,
    slug: sample.id === 'dungeon' ? 'sunken-crypt' : 'crooked-lantern-tavern',
    byteSize: sample.byteSize,
    ppg: sample.nominalPpg,
    cal: { ...sample.defaultCalibration },
    torch: { ...sample.suggestedTorch },
  });

  if (autoTraceImmediately && sample.recommendedWorkflow === 'autowall') {
    runAutoWallDetection();
    setMode('torch');
    setStatus(
      `Loaded "${sample.name}" with ${state.walls.length} auto-traced vector walls! Drag the Torch Token to test live 60fps Fog-of-War.`
    );
  } else {
    setMode('calibrate');
    setStatus(
      `Loaded "${sample.name}" (${sample.nominalPpg}px drifted grid). Click "Snap Grid & Optimize WebP" to snap to exact 70px + shrink size!`
    );
  }
}

function setActiveMapImage(img, { name, slug, byteSize, ppg, cal, torch }) {
  state.mapCanvas.width = img.naturalWidth || img.width;
  state.mapCanvas.height = img.naturalHeight || img.height;
  const mctx = state.mapCanvas.getContext('2d', { willReadFrequently: true });
  mctx.clearRect(0, 0, state.mapCanvas.width, state.mapCanvas.height);
  mctx.drawImage(img, 0, 0);

  state.mapName = name;
  state.mapSlug = slug || slugify(name);
  state.origByteSize = byteSize || estimateCanvasPngBytes();
  state.ppg = ppg || 70;
  state.walls = [];
  state.lights = [];
  state.undoStack = [];
  state.activeChainStart = null;

  const w = state.mapCanvas.width;
  const h = state.mapCanvas.height;
  if (cal) {
    state.cal = { ...cal };
  } else {
    const estPpg = 70;
    const cols = Math.max(2, Math.min(6, Math.floor(w / estPpg) - 1));
    const rows = Math.max(2, Math.min(6, Math.floor(h / estPpg) - 1));
    state.cal = {
      x1: estPpg,
      y1: estPpg,
      x2: estPpg * (1 + cols),
      y2: estPpg * (1 + rows),
      cols,
      rows,
      targetPpg: Number(els.targetPpg.value) || 70,
    };
  }
  els.calCols.value = state.cal.cols;
  els.calRows.value = state.cal.rows;
  els.targetPpg.value = String(state.cal.targetPpg || 70);

  state.torch = torch || { x: w * 0.5, y: h * 0.5 };

  fitMapToViewport();
  refreshWebPCompressionPreview();
  updateAllMetricsUI();
  scheduleRender();
}

async function handleUploadedFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  for (const file of files) {
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (isPdf) {
      await handlePdfFile(file);
      continue;
    }
    if (!file.type.startsWith('image/')) continue;

    const dataUrl = await readFileAsDataUrl(file);
    const img = await loadImageFromDataUrl(dataUrl);
    const item = {
      id: `batch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: file.name.replace(/\.[^.]+$/, ''),
      slug: slugify(file.name.replace(/\.[^.]+$/, '')),
      dataUrl,
      byteSize: file.size,
      width: img.naturalWidth,
      height: img.naturalHeight,
    };
    state.batchQueue.push(item);
    if (state.batchQueue.length === 1 || files.length === 1) {
      state.activeBatchId = item.id;
      setActiveMapImage(img, {
        name: item.name,
        slug: item.slug,
        byteSize: item.byteSize,
        ppg: 70,
      });
      setStatus(`Loaded "${file.name}" (${img.naturalWidth}×${img.naturalHeight}px) locally — zero upload.`);
    }
  }

  renderBatchStrip();
}

async function handlePdfFile(file) {
  const gate = evaluateTierGate({ exportFormat: 'pdf-extract', isPro: state.isPro });
  if (!gate.allowed) {
    openProModal(gate.reason);
    return;
  }

  setStatus(`Scanning "${file.name}" locally for embedded JPEG battlemaps…`);
  const buf = await file.arrayBuffer();
  const extracted = extractJpegsFromPdfBytes(new Uint8Array(buf), 8192);
  if (extracted.length === 0) {
    setStatus(
      `No uncompressed JPEG streams found inside "${file.name}". Export pages as PNG/JPG if the PDF uses Flate vector layers.`
    );
    return;
  }

  let loadedFirst = false;
  for (let i = 0; i < extracted.length; i++) {
    const entry = extracted[i];
    const blob = new Blob([entry.bytes], { type: 'image/jpeg' });
    const dataUrl = await readFileAsDataUrl(blob);
    try {
      const img = await loadImageFromDataUrl(dataUrl);
      if (img.naturalWidth < 250 || img.naturalHeight < 250) continue;
      const item = {
        id: `pdf_${Date.now()}_${i}`,
        name: `${file.name.replace(/\.pdf$/i, '')} — Map ${i + 1}`,
        slug: slugify(`${file.name.replace(/\.pdf$/i, '')}-map-${i + 1}`),
        dataUrl,
        byteSize: entry.byteLength,
        width: img.naturalWidth,
        height: img.naturalHeight,
      };
      state.batchQueue.push(item);
      if (!loadedFirst) {
        loadedFirst = true;
        state.activeBatchId = item.id;
        setActiveMapImage(img, {
          name: item.name,
          slug: item.slug,
          byteSize: item.byteSize,
          ppg: 70,
        });
      }
    } catch {
      // Skip unreadable stream
    }
  }

  renderBatchStrip();
  setStatus(
    loadedFirst
      ? `Extracted ${state.batchQueue.length} embedded battlemap image(s) from "${file.name}" locally!`
      : `Found JPEG streams in "${file.name}", but none exceeded 250×250px battlemap size.`
  );
}

function renderBatchStrip() {
  if (state.batchQueue.length <= 1) {
    els.batchStrip.hidden = true;
    return;
  }
  els.batchStrip.hidden = false;
  els.batchCountLabel.textContent = `Batch Queue (${state.batchQueue.length} maps)`;
  els.batchList.innerHTML = '';
  for (const item of state.batchQueue) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `batch-item${item.id === state.activeBatchId ? ' is-active' : ''}`;
    btn.textContent = `${item.name} (${item.width}×${item.height})`;
    btn.addEventListener('click', async () => {
      if (!state.isPro && state.batchQueue.length > 1) {
        const gate = evaluateTierGate({ batchCount: state.batchQueue.length, isPro: state.isPro });
        if (!gate.allowed) {
          openProModal(gate.reason);
          return;
        }
      }
      state.activeBatchId = item.id;
      const img = await loadImageFromDataUrl(item.dataUrl);
      setActiveMapImage(img, {
        name: item.name,
        slug: item.slug,
        byteSize: item.byteSize,
        ppg: 70,
      });
      renderBatchStrip();
    });
    els.batchList.appendChild(btn);
  }
}

// ============================================================================
// SUB-PIXEL GRID RESAMPLING & WEBP COMPRESSION
// ============================================================================

function getActiveResamplePlan() {
  const w = state.mapCanvas.width;
  const h = state.mapCanvas.height;
  if (!w || !h) return null;
  try {
    return computeGridResamplePlan({
      srcWidth: w,
      srcHeight: h,
      x1: state.cal.x1,
      y1: state.cal.y1,
      x2: state.cal.x2,
      y2: state.cal.y2,
      cols: Number(els.calCols.value) || 5,
      rows: Number(els.calRows.value) || 5,
      targetPpg: Number(els.targetPpg.value) || 70,
      lockSquare: els.lockSquare.checked,
      cropToWholeCells: els.cropWhole.checked,
    });
  } catch {
    return null;
  }
}

function applyGridResample() {
  const plan = getActiveResamplePlan();
  if (!plan) {
    setStatus('Place calibration points A and B at least 1 square apart before resampling.');
    return;
  }

  // Browser canvas high-quality sub-pixel resampling
  const nextCanvas = document.createElement('canvas');
  nextCanvas.width = plan.outWidth;
  nextCanvas.height = plan.outHeight;
  const nctx = nextCanvas.getContext('2d', { willReadFrequently: true });
  nctx.imageSmoothingEnabled = true;
  nctx.imageSmoothingQuality = 'high';
  nctx.drawImage(
    state.mapCanvas,
    plan.cropX,
    plan.cropY,
    plan.cropW,
    plan.cropH,
    0,
    0,
    plan.outWidth,
    plan.outHeight
  );

  pushUndo();
  const remapped = transformGeometryToPlan({ walls: state.walls, lights: state.lights }, plan);
  state.walls = remapped.walls;
  state.lights = remapped.lights;

  // Remap torch position too
  state.torch = {
    x: clamp((state.torch.x - plan.cropX) * (plan.outWidth / plan.cropW), 16, plan.outWidth - 16),
    y: clamp((state.torch.y - plan.cropY) * (plan.outHeight / plan.cropH), 16, plan.outHeight - 16),
  };

  state.mapCanvas = nextCanvas;
  state.ppg = plan.targetPpg;

  // Reset calibration handles cleanly onto the newly aligned exact grid
  const spanCols = Math.min(plan.gridCols - 1, Math.max(1, Number(els.calCols.value) || 5));
  const spanRows = Math.min(plan.gridRows - 1, Math.max(1, Number(els.calRows.value) || 5));
  state.cal = {
    x1: plan.targetPpg,
    y1: plan.targetPpg,
    x2: plan.targetPpg * (1 + spanCols),
    y2: plan.targetPpg * (1 + spanRows),
    cols: spanCols,
    rows: spanRows,
    targetPpg: plan.targetPpg,
  };
  els.calCols.value = spanCols;
  els.calRows.value = spanRows;

  fitMapToViewport();
  refreshWebPCompressionPreview();
  updateAllMetricsUI();
  scheduleRender();

  setStatus(
    `Resampled from ${plan.srcCellW.toFixed(2)}px → exact ${plan.targetPpg}px (${plan.gridCols}×${plan.gridRows} cells, 0.00px drift) · WebP: ${formatBytes(state.webpByteSize)}.`
  );
}

function refreshWebPCompressionPreview() {
  if (!state.mapCanvas.width || !state.mapCanvas.height) return;
  const q = Number(els.webpQuality.value) / 100;
  state.webpQuality = q;

  let dataUrl = state.mapCanvas.toDataURL('image/webp', q);
  if (!dataUrl.startsWith('data:image/webp')) {
    // Fallback if browser lacks WebP canvas encoder
    dataUrl = state.mapCanvas.toDataURL('image/jpeg', q);
  }
  state.webpDataUrl = dataUrl;
  const b64Part = dataUrl.slice(dataUrl.indexOf(',') + 1);
  state.webpByteSize = Math.floor((b64Part.length * 3) / 4);

  const origPng = Math.max(state.origByteSize, estimateCanvasPngBytes());
  const savedPct = origPng > 0 ? Math.round(((origPng - state.webpByteSize) / origPng) * 100) : 0;

  els.origBytes.textContent = formatBytes(origPng);
  els.webpBytes.textContent = formatBytes(state.webpByteSize);
  els.savingsPct.textContent = savedPct >= 0 ? `−${savedPct}%` : `+${Math.abs(savedPct)}%`;
}

function estimateCanvasPngBytes() {
  const pngUrl = state.mapCanvas.toDataURL('image/png');
  return Math.floor(((pngUrl.length - pngUrl.indexOf(',') - 1) * 3) / 4);
}

// ============================================================================
// HYBRID AUTO-WALL & ROOM FLOOD-FILL TRACERS
// ============================================================================

function getMapRGBA() {
  const w = state.mapCanvas.width;
  const h = state.mapCanvas.height;
  const mctx = state.mapCanvas.getContext('2d', { willReadFrequently: true });
  return { rgba: mctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

function runAutoWallDetection() {
  if (!state.mapCanvas.width) return;
  const t0 = performance.now();
  const { rgba, width, height } = getMapRGBA();

  const res = autoDetectWallsFromRGBA(rgba, width, height, {
    darkThreshold: Number(els.darkThreshold.value) || 105,
    simplifyEpsilon: Number(els.dpEpsilon.value) || 5.0,
    openingRadius: 1,
    sampleStep: width * height > 2_000_000 ? 3 : 2,
  });

  pushUndo();
  state.walls = res.walls;
  updateAllMetricsUI();
  scheduleRender();

  const ms = Math.round(performance.now() - t0);
  setStatus(
    `Auto-Wall detected ${res.walls.length} walls across ${res.contourCount} contours in ${ms}ms (Wall Smoothing: ${res.rawVertexCount} → ${res.simplifiedVertexCount} pts, −${res.reductionPercent}% VTT load).`
  );
}

function runRoomFloodAt(mapX, mapY) {
  if (!state.mapCanvas.width) return;
  const t0 = performance.now();
  const { rgba, width, height } = getMapRGBA();

  const res = floodFillRoomWalls(rgba, width, height, mapX, mapY, {
    colorTolerance: Number(els.floodTolerance.value) || 42,
    simplifyEpsilon: Number(els.dpEpsilon.value) || 6.0,
    closeRadius: 2,
    sampleStep: width * height > 2_000_000 ? 3 : 2,
  });

  if (res.walls.length === 0) {
    setStatus('Flood-Fill found no distinct room boundary here. Try adjusting Flood Tolerance or clicking open floor.');
    return;
  }

  pushUndo();
  const offset = state.walls.length;
  const appended = res.walls.map((w, i) => ({ ...w, id: `rf_${Date.now()}_${offset + i}` }));
  state.walls = state.walls.concat(appended);
  updateAllMetricsUI();
  scheduleRender();

  const ms = Math.round(performance.now() - t0);
  setStatus(
    `Smart Room Flood-Fill added ${appended.length} perimeter walls in ${ms}ms (−${res.reductionPercent}% vertices). Switch to mode (4) to click-toggle Doors & Windows!`
  );
}

// ============================================================================
// EXPORTS & PRO TIER GATE
// ============================================================================

function getCurrentGridDims() {
  const cols = state.mapCanvas.width / Math.max(1, state.ppg);
  const rows = state.mapCanvas.height / Math.max(1, state.ppg);
  return { cols, rows };
}

function handleExportDD2VTT() {
  const { cols, rows } = getCurrentGridDims();
  const gate = evaluateTierGate({
    gridCols: cols,
    gridRows: rows,
    wallCount: state.walls.length,
    exportFormat: 'dd2vtt',
    isPro: state.isPro,
  });

  if (!gate.allowed) {
    openProModal(gate.reason);
    return;
  }

  refreshWebPCompressionPreview();
  const payload = exportDD2VTT({
    imageBase64: state.webpDataUrl,
    mapWidth: state.mapCanvas.width,
    mapHeight: state.mapCanvas.height,
    ppg: state.ppg,
    walls: state.walls,
    lights: state.lights,
  });

  const jsonStr = JSON.stringify(payload, null, 2);
  triggerDownload(`${state.mapSlug}.dd2vtt`, jsonStr, 'application/octet-stream');
  setStatus(
    `Exported "${state.mapSlug}.dd2vtt" (${formatBytes(jsonStr.length)} — ${payload.line_of_sight.length} wall chains, ${payload.portals.length} portals, ${payload.lights.length} lights).`
  );
}

function handleExportFoundry() {
  const { cols, rows } = getCurrentGridDims();
  const gate = evaluateTierGate({
    gridCols: cols,
    gridRows: rows,
    wallCount: state.walls.length,
    exportFormat: 'foundry',
    isPro: state.isPro,
  });

  if (!gate.allowed) {
    openProModal(gate.reason);
    return;
  }

  const scene = exportFoundryScene({
    name: state.mapName,
    imageFileName: `${state.mapSlug}.webp`,
    mapWidth: state.mapCanvas.width,
    mapHeight: state.mapCanvas.height,
    ppg: state.ppg,
    walls: state.walls,
    lights: state.lights,
  });

  const jsonStr = JSON.stringify(scene, null, 2);
  triggerDownload(`${state.mapSlug}-foundry-v13.json`, jsonStr, 'application/json');
  setStatus(
    `Exported Foundry v12/v13 Scene JSON "${state.mapSlug}-foundry-v13.json" (${scene.walls.length} walls/portals, ${scene.lights.length} lights). Place alongside "${state.mapSlug}.webp".`
  );
}

function handleExportWebP() {
  refreshWebPCompressionPreview();
  const link = document.createElement('a');
  link.href = state.webpDataUrl;
  link.download = `${state.mapSlug}.webp`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setStatus(`Downloaded optimized "${state.mapSlug}.webp" (${formatBytes(state.webpByteSize)}).`);
}

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// ============================================================================
// PRO DIALOG & OFFLINE ED25519 LICENSE ACTIVATION
// ============================================================================

function openProModal(gateReason = '') {
  if (gateReason) {
    els.proGateAlert.textContent = gateReason;
    els.proGateAlert.hidden = false;
  } else {
    els.proGateAlert.hidden = true;
  }
  els.licenseFeedback.textContent = '';
  els.licenseFeedback.className = 'license-feedback';
  updateTierUI();
  els.proDialog.showModal();
}

async function handleLicenseSubmit(e) {
  e.preventDefault();
  const key = els.licenseKeyInput.value.trim();
  const result = await verifyProLicenseKey(key);

  if (result.valid) {
    state.isPro = true;
    state.proPayload = result.payload;
    localStorage.setItem(STORAGE_LICENSE_KEY, key);
    els.licenseFeedback.textContent = `✓ Pro license unlocked offline! Active ID: ${result.payload.i || 'PRO'}. Digital signature verified.`;
    els.licenseFeedback.className = 'license-feedback ok';
    els.proGateAlert.hidden = true;
    updateTierUI();
    updateAllMetricsUI();
    setStatus('GridWallVTT Pro unlocked offline! Unlimited 8K maps, walls, Foundry v12/v13 JSON, Batch & PDF extractor active.');
  } else {
    els.licenseFeedback.textContent = `✕ ${result.error}`;
    els.licenseFeedback.className = 'license-feedback err';
  }
}

function updateTierUI() {
  if (state.isPro) {
    els.tierBadge.textContent = 'PRO UNLOCKED';
    els.tierBadge.className = 'badge badge-pro';
    els.btnProModal.textContent = '✦ Pro Active';
    els.proActiveBox.hidden = false;
    els.proActiveInfo.textContent = `Active Offline License: ${state.proPayload?.i || 'GWPRO'}`;
  } else {
    els.tierBadge.textContent = 'FREE TIER';
    els.tierBadge.className = 'badge badge-free';
    els.btnProModal.textContent = '✦ Unlock Pro ($15)';
    els.proActiveBox.hidden = true;
  }
}

// ============================================================================
// CANVAS RENDERING (60FPS LIVE RAYCAST + GRID + WALLS + PORTALS + CALIBRATION)
// ============================================================================

function resizeCanvasToViewport() {
  const rect = els.viewport.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  els.canvas.width = Math.max(300, Math.round(rect.width * dpr));
  els.canvas.height = Math.max(240, Math.round(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function fitMapToViewport() {
  const rect = els.viewport.getBoundingClientRect();
  const mw = state.mapCanvas.width || 980;
  const mh = state.mapCanvas.height || 700;
  const pad = 28;
  const zx = (rect.width - pad * 2) / mw;
  const zy = (rect.height - pad * 2) / mh;
  state.zoom = clamp(Math.min(zx, zy, 1.5), 0.15, 4);
  state.panX = (rect.width - mw * state.zoom) * 0.5;
  state.panY = (rect.height - mh * state.zoom) * 0.5;
  els.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
}

function screenToMap(clientX, clientY) {
  const rect = els.canvas.getBoundingClientRect();
  return {
    x: (clientX - rect.left - state.panX) / state.zoom,
    y: (clientY - rect.top - state.panY) / state.zoom,
  };
}

function snapMapPoint(pt) {
  const mode = els.snapMode.value;
  if (mode === 'off') return { x: round2(pt.x), y: round2(pt.y) };
  const step = mode === 'half' ? state.ppg * 0.5 : state.ppg;
  return {
    x: round2(Math.round(pt.x / step) * step),
    y: round2(Math.round(pt.y / step) * step),
  };
}

function scheduleRender() {
  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(() => {
    renderScheduled = false;
    render();
  });
}

function render() {
  const rect = els.canvas.getBoundingClientRect();
  const vw = rect.width;
  const vh = rect.height;
  ctx.clearRect(0, 0, vw, vh);

  const mw = state.mapCanvas.width;
  const mh = state.mapCanvas.height;
  if (!mw || !mh) return;

  ctx.save();
  ctx.translate(state.panX, state.panY);
  ctx.scale(state.zoom, state.zoom);

  // 1. Base battlemap image
  ctx.drawImage(state.mapCanvas, 0, 0);

  // 2. Grid Overlay (in Calibrate mode, preview exact sub-pixel calibrated grid!)
  if (state.showGrid) {
    drawGridOverlay(mw, mh);
  }

  // 3. Live 60fps 2D-Raycast Fog-of-War Overlay
  if (state.showFog) {
    drawLiveRaycastFog(mw, mh);
  }

  // 4. Walls, Doors & Windows
  if (state.showWalls) {
    drawWallsAndPortals();
  }

  // 5. Dynamic Lights
  drawLights();

  // 6. Active wall chain preview
  if (state.mode === 'draw' && state.activeChainStart) {
    const target = snapMapPoint(state.mouseMap);
    ctx.save();
    ctx.strokeStyle = '#D4A24C';
    ctx.lineWidth = 2.5 / state.zoom;
    ctx.setLineDash([6 / state.zoom, 4 / state.zoom]);
    ctx.beginPath();
    ctx.moveTo(state.activeChainStart.x, state.activeChainStart.y);
    ctx.lineTo(target.x, target.y);
    ctx.stroke();
    ctx.restore();
  }

  // 7. Calibration Handles (when in Grid Resampler mode)
  if (state.mode === 'calibrate') {
    drawCalibrationHandles();
  }

  // 8. Interactive Torch Token
  if (state.showFog || state.mode === 'torch') {
    drawTorchToken();
  }

  ctx.restore();
}

function drawGridOverlay(mw, mh) {
  const plan = state.mode === 'calibrate' ? getActiveResamplePlan() : null;
  const cellW = plan ? plan.srcCellW : state.ppg;
  const cellH = plan ? plan.srcCellH : state.ppg;
  const ox = plan ? plan.originX : 0;
  const oy = plan ? plan.originY : 0;

  ctx.save();
  ctx.strokeStyle =
    state.mode === 'calibrate' ? 'rgba(212, 162, 76, 0.45)' : 'rgba(243, 236, 224, 0.18)';
  ctx.lineWidth = 1 / state.zoom;
  ctx.beginPath();
  for (let x = ox; x <= mw + 0.5; x += cellW) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, mh);
  }
  for (let y = oy; y <= mh + 0.5; y += cellH) {
    ctx.moveTo(0, y);
    ctx.lineTo(mw, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawLiveRaycastFog(mw, mh) {
  const radiusPx = state.torchRadiusSquares * state.ppg;
  const poly = computeVisibilityPolygon(state.torch, state.walls, {
    radius: radiusPx,
    circleSteps: 64,
    bounds: { width: mw, height: mh },
  });

  if (poly.length < 3) return;

  // Dark Fog-of-War everywhere OUTSIDE the exact raycast visibility polygon using evenodd clip!
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, mw, mh);
  ctx.moveTo(poly[0].x, poly[0].y);
  for (let i = 1; i < poly.length; i++) {
    ctx.lineTo(poly[i].x, poly[i].y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(5, 8, 16, 0.74)';
  ctx.fill('evenodd');

  // Subtle warm radial torch glow inside visibility polygon
  ctx.beginPath();
  ctx.moveTo(poly[0].x, poly[0].y);
  for (let i = 1; i < poly.length; i++) {
    ctx.lineTo(poly[i].x, poly[i].y);
  }
  ctx.closePath();
  ctx.clip();
  const grad = ctx.createRadialGradient(
    state.torch.x,
    state.torch.y,
    8,
    state.torch.x,
    state.torch.y,
    radiusPx
  );
  grad.addColorStop(0, 'rgba(255, 200, 100, 0.24)');
  grad.addColorStop(0.55, 'rgba(255, 168, 76, 0.08)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.32)');
  ctx.fillStyle = grad;
  ctx.fillRect(state.torch.x - radiusPx, state.torch.y - radiusPx, radiusPx * 2, radiusPx * 2);
  ctx.restore();
}

function drawWallsAndPortals() {
  const lw = Math.max(2.2, 2.8 / state.zoom);
  const dotR = Math.max(2.6, 3.2 / state.zoom);

  for (let i = 0; i < state.walls.length; i++) {
    const w = state.walls[i];
    const isHover = i === state.hoveredWallIdx;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = isHover ? lw * 1.85 : lw;

    if (w.type === 'door') {
      ctx.strokeStyle = w.doorState === 'open' ? '#3E8E6E' : '#D96B27';
      if (w.doorState === 'open') {
        ctx.setLineDash([7 / state.zoom, 5 / state.zoom]);
      }
    } else if (w.type === 'window') {
      ctx.strokeStyle = '#4A8AB7';
      ctx.setLineDash([4 / state.zoom, 4 / state.zoom]);
    } else {
      ctx.strokeStyle = isHover ? '#FFF5E0' : '#D4A24C';
    }

    ctx.beginPath();
    ctx.moveTo(w.a.x, w.a.y);
    ctx.lineTo(w.b.x, w.b.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Endpoints
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(w.a.x, w.a.y, dotR * 0.75, 0, Math.PI * 2);
    ctx.arc(w.b.x, w.b.y, dotR * 0.75, 0, Math.PI * 2);
    ctx.fill();

    // Door / Window midpoint badge
    if (w.type === 'door' || w.type === 'window') {
      const mx = (w.a.x + w.b.x) * 0.5;
      const my = (w.a.y + w.b.y) * 0.5;
      ctx.fillStyle = w.type === 'window' ? '#4A8AB7' : w.doorState === 'open' ? '#3E8E6E' : '#D96B27';
      ctx.beginPath();
      ctx.arc(mx, my, 6 / state.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4 / state.zoom;
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawLights() {
  for (const l of state.lights) {
    ctx.save();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
    ctx.lineWidth = 1.4 / state.zoom;
    ctx.setLineDash([5 / state.zoom, 5 / state.zoom]);
    ctx.beginPath();
    ctx.arc(l.x, l.y, l.rangePx || state.ppg * 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(l.x, l.y, 6.5 / state.zoom, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 1.5 / state.zoom;
    ctx.stroke();
    ctx.restore();
  }
}

function drawCalibrationHandles() {
  const { x1, y1, x2, y2 } = state.cal;
  ctx.save();
  ctx.strokeStyle = '#D4A24C';
  ctx.lineWidth = 2.4 / state.zoom;
  ctx.setLineDash([8 / state.zoom, 5 / state.zoom]);
  ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  ctx.setLineDash([]);

  const drawHandle = (x, y, label) => {
    const r = 10 / state.zoom;
    ctx.fillStyle = '#D4A24C';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#14100B';
    ctx.lineWidth = 2 / state.zoom;
    ctx.stroke();
    ctx.fillStyle = '#14100B';
    ctx.font = `bold ${11 / state.zoom}px ${getComputedStyle(document.body).fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y);
  };

  drawHandle(x1, y1, 'A');
  drawHandle(x2, y2, 'B');
  ctx.restore();
}

function drawTorchToken() {
  const r = 11 / state.zoom;
  ctx.save();
  ctx.fillStyle = 'rgba(251, 191, 36, 0.28)';
  ctx.beginPath();
  ctx.arc(state.torch.x, state.torch.y, r * 1.7, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.arc(state.torch.x, state.torch.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2 / state.zoom;
  ctx.stroke();

  ctx.fillStyle = '#fef3c7';
  ctx.beginPath();
  ctx.arc(state.torch.x, state.torch.y, r * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ============================================================================
// CANVAS INTERACTION (CALIBRATE / FLOOD / DRAW / PORTAL / LIGHT / TORCH / PAN)
// ============================================================================

function findNearestWallIndex(pt, maxDistPx = 12) {
  const thresh = maxDistPx / state.zoom;
  let bestIdx = -1;
  let bestDist = thresh;
  for (let i = 0; i < state.walls.length; i++) {
    const d = pointToSegmentDist(pt, state.walls[i].a, state.walls[i].b);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function handleCanvasPointerDown(e) {
  const pt = screenToMap(e.clientX, e.clientY);

  // Middle click or Space+LeftClick => Pan viewport
  if (e.button === 1 || (e.button === 0 && state.spaceHeld)) {
    state.draggingHandle = 'pan';
    state.panStart = { x: e.clientX - state.panX, y: e.clientY - state.panY };
    return;
  }

  // Right click context actions
  if (e.button === 2) {
    if (state.mode === 'draw') {
      state.activeChainStart = null;
      scheduleRender();
      return;
    }
    if (state.mode === 'portal') {
      const idx = findNearestWallIndex(pt, 14);
      if (idx >= 0) {
        pushUndo();
        state.walls.splice(idx, 1);
        state.hoveredWallIdx = -1;
        updateAllMetricsUI();
        scheduleRender();
        setStatus('Deleted wall segment.');
      }
      return;
    }
    if (state.mode === 'light') {
      const lIdx = state.lights.findIndex((l) => Math.hypot(l.x - pt.x, l.y - pt.y) < 18 / state.zoom);
      if (lIdx >= 0) {
        pushUndo();
        state.lights.splice(lIdx, 1);
        updateAllMetricsUI();
        scheduleRender();
        setStatus('Removed light source.');
      }
      return;
    }
    return;
  }

  // Allow dragging the Torch Token from ANY mode if user grabs directly on the token
  if (
    (state.showFog || state.mode === 'torch') &&
    Math.hypot(pt.x - state.torch.x, pt.y - state.torch.y) <= 16 / state.zoom
  ) {
    state.draggingHandle = 'torch';
    return;
  }

  if (state.mode === 'calibrate') {
    if (Math.hypot(pt.x - state.cal.x1, pt.y - state.cal.y1) <= 18 / state.zoom) {
      state.draggingHandle = 'A';
      return;
    }
    if (Math.hypot(pt.x - state.cal.x2, pt.y - state.cal.y2) <= 18 / state.zoom) {
      state.draggingHandle = 'B';
      return;
    }
    return;
  }

  if (state.mode === 'torch') {
    state.torch = clampToMap(pt);
    state.draggingHandle = 'torch';
    scheduleRender();
    return;
  }

  if (state.mode === 'flood') {
    runRoomFloodAt(pt.x, pt.y);
    return;
  }

  if (state.mode === 'draw') {
    const snapped = clampToMap(snapMapPoint(pt));
    if (!state.activeChainStart) {
      state.activeChainStart = snapped;
    } else if (Math.hypot(snapped.x - state.activeChainStart.x, snapped.y - state.activeChainStart.y) >= 4) {
      pushUndo();
      state.walls.push({
        id: `m_${Date.now()}_${state.walls.length}`,
        a: { ...state.activeChainStart },
        b: { ...snapped },
        type: 'wall',
        doorState: 'closed',
      });
      state.activeChainStart = snapped;
      updateAllMetricsUI();
    }
    scheduleRender();
    return;
  }

  if (state.mode === 'portal') {
    const idx = findNearestWallIndex(pt, 14);
    if (idx < 0) return;

    pushUndo();
    const w = state.walls[idx];
    if (e.shiftKey) {
      // Shift+Click splits wall at projected point so GM can carve out a doorway!
      const proj = projectPointOnSegment(pt, w.a, w.b);
      if (Math.hypot(proj.x - w.a.x, proj.y - w.a.y) > 8 && Math.hypot(proj.x - w.b.x, proj.y - w.b.y) > 8) {
        const seg1 = { ...w, id: `${w.id}_a`, b: proj };
        const seg2 = { ...w, id: `${w.id}_b`, a: proj };
        state.walls.splice(idx, 1, seg1, seg2);
        setStatus('Split wall segment into two — click one half to convert to a Door or Window!');
      }
    } else {
      // 1-Click cycle: Wall -> Closed Door -> Open Door -> Window -> Wall
      if (w.type === 'wall') {
        w.type = 'door';
        w.doorState = 'closed';
        setStatus('Toggled to Closed Door (blocks sight & movement).');
      } else if (w.type === 'door' && w.doorState !== 'open') {
        w.doorState = 'open';
        setStatus('Opened Door — live raycast light now passes through!');
      } else if (w.type === 'door' && w.doorState === 'open') {
        w.type = 'window';
        w.doorState = 'closed';
        setStatus('Toggled to Window (transparent to light/sight, blocks movement).');
      } else {
        w.type = 'wall';
        w.doorState = 'closed';
        setStatus('Toggled back to Solid Wall.');
      }
    }
    updateAllMetricsUI();
    scheduleRender();
    return;
  }

  if (state.mode === 'light') {
    const p = clampToMap(snapMapPoint(pt));
    pushUndo();
    state.lights.push({
      id: `l_${Date.now()}_${state.lights.length}`,
      x: p.x,
      y: p.y,
      rangePx: Math.round(state.ppg * 4),
      color: '#ffc87a',
    });
    updateAllMetricsUI();
    scheduleRender();
    setStatus(`Placed light source at (${Math.round(p.x)}, ${Math.round(p.y)}).`);
  }
}

function handleCanvasPointerMove(e) {
  const pt = screenToMap(e.clientX, e.clientY);
  state.mouseMap = pt;

  const gx = (pt.x / Math.max(1, state.ppg)).toFixed(1);
  const gy = (pt.y / Math.max(1, state.ppg)).toFixed(1);
  els.cursorCoords.textContent = `x: ${Math.round(pt.x)}, y: ${Math.round(pt.y)} (${gx}, ${gy} sq)`;

  if (state.draggingHandle === 'pan' && state.panStart) {
    state.panX = e.clientX - state.panStart.x;
    state.panY = e.clientY - state.panStart.y;
    scheduleRender();
    return;
  }

  if (state.draggingHandle === 'A') {
    const clamped = clampToMap(pt);
    state.cal.x1 = clamped.x;
    state.cal.y1 = clamped.y;
    updateAllMetricsUI();
    scheduleRender();
    return;
  }

  if (state.draggingHandle === 'B') {
    const clamped = clampToMap(pt);
    state.cal.x2 = clamped.x;
    state.cal.y2 = clamped.y;
    updateAllMetricsUI();
    scheduleRender();
    return;
  }

  if (state.draggingHandle === 'torch') {
    state.torch = clampToMap(pt);
    scheduleRender();
    return;
  }

  if (state.mode === 'portal') {
    const idx = findNearestWallIndex(pt, 14);
    if (idx !== state.hoveredWallIdx) {
      state.hoveredWallIdx = idx;
      scheduleRender();
    }
  } else if (state.mode === 'draw' && state.activeChainStart) {
    scheduleRender();
  }
}

function handleCanvasPointerUp() {
  state.draggingHandle = null;
  state.panStart = null;
}

function handleCanvasWheel(e) {
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
  zoomAround(e.clientX, e.clientY, factor);
}

function zoomAround(clientX, clientY, factor) {
  const rect = els.canvas.getBoundingClientRect();
  const sx = clientX - rect.left;
  const sy = clientY - rect.top;
  const beforeX = (sx - state.panX) / state.zoom;
  const beforeY = (sy - state.panY) / state.zoom;

  state.zoom = clamp(state.zoom * factor, 0.15, 5);
  state.panX = sx - beforeX * state.zoom;
  state.panY = sy - beforeY * state.zoom;
  els.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
  scheduleRender();
}

// ============================================================================
// UI EVENT BINDINGS & METRICS
// ============================================================================

function bindUIEvents() {
  els.btnDemoDungeon.addEventListener('click', () =>
    loadSampleMap('dungeon', { autoTraceImmediately: true })
  );
  els.btnDemoTavern.addEventListener('click', () =>
    loadSampleMap('tavern', { autoTraceImmediately: false })
  );
  els.btnTheme.addEventListener('click', toggleTheme);
  els.btnProModal.addEventListener('click', () => openProModal());
  els.btnClosePro.addEventListener('click', () => els.proDialog.close());

  // Safari click-outside backdrop fallback for <dialog closedby="any">
  els.proDialog.addEventListener('click', (e) => {
    if (e.target === els.proDialog) {
      els.proDialog.close();
    }
  });

  const checkoutBtn = els.gumroadCheckoutLink || els.polarCheckoutLink;
  if (checkoutBtn) {
    checkoutBtn.addEventListener('click', (e) => {
      const href = checkoutBtn.getAttribute('href') || '';
      if (href.startsWith('#')) {
        e.preventDefault();
        els.licenseFeedback.textContent =
          'Gumroad checkout link is being activated. Enter your Pro Key below to unlock immediately!';
        els.licenseFeedback.className = 'license-feedback';
        els.licenseKeyInput.focus();
      }
    });
  }

  els.licenseForm.addEventListener('submit', handleLicenseSubmit);
  els.btnDeactivatePro.addEventListener('click', () => {
    localStorage.removeItem(STORAGE_LICENSE_KEY);
    state.isPro = false;
    state.proPayload = null;
    els.licenseKeyInput.value = '';
    els.licenseFeedback.textContent = 'Pro key removed. Returned to Free Tier.';
    els.licenseFeedback.className = 'license-feedback';
    updateTierUI();
    updateAllMetricsUI();
  });

  // File Drop & Picker
  els.dropZone.addEventListener('click', () => els.fileInput.click());
  els.dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  els.fileInput.addEventListener('change', (e) => handleUploadedFiles(e.target.files));
  els.dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropZone.classList.add('is-dragover');
  });
  els.dropZone.addEventListener('dragleave', () => els.dropZone.classList.remove('is-dragover'));
  els.dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.dropZone.classList.remove('is-dragover');
    handleUploadedFiles(e.dataTransfer.files);
  });
  els.btnClearBatch.addEventListener('click', () => {
    state.batchQueue = [];
    state.activeBatchId = null;
    renderBatchStrip();
  });

  // Mode buttons
  document.querySelectorAll('.tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });
  els.btnRoomFloodMode.addEventListener('click', () => {
    setMode('flood');
    setStatus('Room Flood-Fill active — click directly inside any room floor to trace its perimeter walls!');
  });

  // Grid & WebP Controls
  [els.calCols, els.calRows, els.targetPpg, els.lockSquare, els.cropWhole].forEach((el) => {
    el.addEventListener('input', () => {
      updateAllMetricsUI();
      scheduleRender();
    });
  });
  els.webpQuality.addEventListener('input', () => {
    els.webpQualityVal.textContent = `${els.webpQuality.value}%`;
    refreshWebPCompressionPreview();
  });
  els.btnApplyResample.addEventListener('click', applyGridResample);

  // Hybrid Walling controls
  els.darkThreshold.addEventListener('input', () => {
    els.darkThreshVal.textContent = els.darkThreshold.value;
  });
  els.dpEpsilon.addEventListener('input', () => {
    els.dpEpsilonVal.textContent = `${Number(els.dpEpsilon.value).toFixed(1)} px`;
  });
  els.floodTolerance.addEventListener('input', () => {
    els.floodTolVal.textContent = els.floodTolerance.value;
  });
  els.btnAutoWall.addEventListener('click', runAutoWallDetection);
  els.btnClearWalls.addEventListener('click', () => {
    if (state.walls.length === 0) return;
    pushUndo();
    state.walls = [];
    state.activeChainStart = null;
    updateAllMetricsUI();
    scheduleRender();
    setStatus('Cleared all walls & portals.');
  });
  els.btnUndo.addEventListener('click', popUndo);

  // Raycast & View Toggles
  els.toggleFog.addEventListener('change', () => {
    state.showFog = els.toggleFog.checked;
    scheduleRender();
  });
  els.torchRadius.addEventListener('input', () => {
    state.torchRadiusSquares = Number(els.torchRadius.value);
    els.torchRadiusVal.textContent = `${state.torchRadiusSquares.toFixed(1)} sq`;
    scheduleRender();
  });
  els.toggleGridOverlay.addEventListener('change', () => {
    state.showGrid = els.toggleGridOverlay.checked;
    scheduleRender();
  });
  els.toggleWallOverlay.addEventListener('change', () => {
    state.showWalls = els.toggleWallOverlay.checked;
    scheduleRender();
  });

  // Zoom controls
  els.btnZoomIn.addEventListener('click', () => {
    const r = els.canvas.getBoundingClientRect();
    zoomAround(r.left + r.width * 0.5, r.top + r.height * 0.5, 1.2);
  });
  els.btnZoomOut.addEventListener('click', () => {
    const r = els.canvas.getBoundingClientRect();
    zoomAround(r.left + r.width * 0.5, r.top + r.height * 0.5, 1 / 1.2);
  });
  els.btnZoomFit.addEventListener('click', () => {
    fitMapToViewport();
    scheduleRender();
  });

  // Exports
  els.btnExportDD2VTT.addEventListener('click', handleExportDD2VTT);
  if (els.btnQuickExport) els.btnQuickExport.addEventListener('click', handleExportDD2VTT);
  els.btnExportFoundry.addEventListener('click', handleExportFoundry);
  els.btnExportWebP.addEventListener('click', handleExportWebP);

  // Canvas pointer & wheel events
  els.canvas.addEventListener('pointerdown', handleCanvasPointerDown);
  window.addEventListener('pointermove', handleCanvasPointerMove);
  window.addEventListener('pointerup', handleCanvasPointerUp);
  els.canvas.addEventListener('wheel', handleCanvasWheel, { passive: false });
  els.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) return;
    if (e.code === 'Space') {
      state.spaceHeld = true;
      els.viewport.style.cursor = 'grab';
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      popUndo();
      return;
    }
    if (e.key === 'Escape') {
      state.activeChainStart = null;
      scheduleRender();
      return;
    }
    const modeMap = {
      '1': 'calibrate',
      '2': 'flood',
      '3': 'draw',
      '4': 'portal',
      '5': 'light',
      '6': 'torch',
    };
    if (modeMap[e.key]) setMode(modeMap[e.key]);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      state.spaceHeld = false;
      els.viewport.style.cursor = 'crosshair';
    }
  });
}

function setMode(nextMode) {
  state.mode = nextMode;
  state.activeChainStart = null;
  state.hoveredWallIdx = -1;
  document.querySelectorAll('.tool-btn').forEach((btn) => {
    const active = btn.dataset.mode === nextMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  els.modeHelp.innerHTML = MODE_DESCRIPTIONS[nextMode] || '';
  scheduleRender();
}

function pushUndo() {
  state.undoStack.push({
    walls: state.walls.map((w) => ({ ...w, a: { ...w.a }, b: { ...w.b } })),
    lights: state.lights.map((l) => ({ ...l })),
  });
  if (state.undoStack.length > 25) state.undoStack.shift();
  els.btnUndo.disabled = false;
}

function popUndo() {
  const prev = state.undoStack.pop();
  if (!prev) return;
  state.walls = prev.walls;
  state.lights = prev.lights;
  state.activeChainStart = null;
  els.btnUndo.disabled = state.undoStack.length === 0;
  updateAllMetricsUI();
  scheduleRender();
  setStatus('Undid last wall/light edit.');
}

function updateAllMetricsUI() {
  const w = state.mapCanvas.width;
  const h = state.mapCanvas.height;
  const plan = getActiveResamplePlan();
  const { cols, rows } = getCurrentGridDims();

  els.mapTitle.textContent = state.mapName;
  els.mapMeta.textContent = `${w}×${h}px · ${cols.toFixed(1)}×${rows.toFixed(1)} sq @ ${state.ppg.toFixed(1)}px`;

  if (plan) {
    const driftLabel =
      plan.driftPer20CellsPx > 1
        ? `${plan.srcCellW.toFixed(2)}px (drifts ${plan.driftPer20CellsPx.toFixed(0)}px/20sq)`
        : `${plan.srcCellW.toFixed(1)} px/cell`;
    els.driftBadge.textContent = driftLabel;
  }

  let wallCnt = 0;
  let doorCnt = 0;
  let winCnt = 0;
  for (const s of state.walls) {
    if (s.type === 'door') doorCnt++;
    else if (s.type === 'window') winCnt++;
    else wallCnt++;
  }
  els.wallStats.textContent = `${wallCnt} Walls · ${doorCnt} Doors · ${winCnt} Win · ${state.lights.length} Lights`;

  const overGrid = !state.isPro && (cols > FREE_LIMITS.maxCols || rows > FREE_LIMITS.maxRows);
  const overWalls = !state.isPro && state.walls.length > FREE_LIMITS.maxWalls;

  els.meterGrid.textContent = state.isPro
    ? `${Math.ceil(cols)}×${Math.ceil(rows)} (Unlimited Pro)`
    : `${Math.ceil(cols)}×${Math.ceil(rows)} / ${FREE_LIMITS.maxCols}×${FREE_LIMITS.maxRows} Free`;
  els.meterGrid.classList.toggle('is-over', overGrid);

  els.meterWalls.textContent = state.isPro
    ? `${state.walls.length} (Unlimited Pro)`
    : `${state.walls.length} / ${FREE_LIMITS.maxWalls} Free`;
  els.meterWalls.classList.toggle('is-over', overWalls);
}

function setStatus(msg) {
  els.statusText.textContent = msg;
}

// ============================================================================
// UTILITY MATH & FORMATTING
// ============================================================================

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function clampToMap(pt) {
  return {
    x: round2(clamp(pt.x, 0, state.mapCanvas.width)),
    y: round2(clamp(pt.y, 0, state.mapCanvas.height)),
  };
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function slugify(str) {
  return (
    String(str || 'battlemap')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'battlemap'
  );
}

function readFileAsDataUrl(fileOrBlob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(fileOrBlob);
  });
}

function pointToSegmentDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function projectPointOnSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return { ...a };
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1);
  return { x: round2(a.x + t * dx), y: round2(a.y + t * dy) };
}

init();
