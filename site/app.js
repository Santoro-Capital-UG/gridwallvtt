/**
 * GridWallVTT — Interactive Zero-Upload Battlemap Prep Studio UI
 * Strictly zero network requests and zero external CDNs (connect-src 'none').
 */

import {
  FREE_LIMITS,
  readCanvasImage,
  buildMapZip,
  reusablePng,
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

const LIGHT_PRESETS = Object.freeze({
  '#F5A623': { name: 'Campfire Amber', hex: '#F5A623', rgb: [245, 166, 35], core: '#FFF3D1' },
  '#58A6FF': { name: 'Arcane Sapphire', hex: '#58A6FF', rgb: [88, 166, 255], core: '#E4F2FF' },
  '#3FB984': { name: 'Eldritch Emerald', hex: '#3FB984', rgb: [63, 185, 132], core: '#DCFFF0' },
});

function hexToRgbTuple(hex) {
  const clean = String(hex || '#F5A623').replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [245, 166, 35];
}

// ============================================================================
// APPLICATION STATE
// ============================================================================

const state = {
  // Active image bitmap / offscreen working canvas
  mapCanvas: document.createElement('canvas'),
  fogCanvas: document.createElement('canvas'),
  mapName: 'Sunken Crypt (B&W Dungeon)',
  mapSlug: 'sunken-crypt',
  origByteSize: 0,
  mapImage: null,
  sourcePng: null,

  // Grid & calibration state
  ppg: 70,
  cal: { x1: 70, y1: 70, x2: 420, y2: 420, cols: 5, rows: 5, targetPpg: 70 },
  lastSnappedLabel: '',
  draggingHandle: null, // 'A' | 'B' | 'torch' | 'pan' | null

  // Walls, Portals, Lights & Undo/Redo History
  walls: [], // [{ id, a:{x,y}, b:{x,y}, type:'wall'|'door'|'window', doorState:'closed'|'open' }]
  lights: [], // [{ id, x, y, rangePx, color, label? }]
  undoStack: [],
  redoStack: [],
  activeChainStart: null,
  hoveredWallIdx: -1,
  doorPulse: null, // { x, y, color, startTs }

  // Live  Torch & Dynamic Light State
  torch: { x: 490, y: 245 },
  torchRadiusSquares: 6.0,
  activeLightColor: '#F5A623',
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
  btnRedo: $('btnRedo'),
  modeHelp: $('modeHelp'),
  lightPresetRow: $('lightPresetRow'),
  calCols: $('calCols'),
  calRows: $('calRows'),
  targetPpg: $('targetPpg'),
  lockSquare: $('lockSquare'),
  cropWhole: $('cropWhole'),
  mapFormat: $('mapFormat'),
  qualityControl: $('qualityControl'),
  outputFormat: $('outputFormat'),
  imageHint: $('imageHint'),
  webpQuality: $('webpQuality'),
  webpQualityVal: $('webpQualityVal'),
  driftBadge: $('driftBadge'),
  calibrationReadout: $('calibrationReadout'),
  calibrationReadoutText: $('calibrationReadoutText'),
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
  btnFoundryBundle: $('btnFoundryBundle'),
  btnImageZip: $('btnImageZip'),
  btnExportWebP: $('btnExportWebP'),

  mapTitle: $('mapTitle'),
  mapMeta: $('mapMeta'),
  toggleGridOverlay: $('toggleGridOverlay'),
  toggleWallOverlay: $('toggleWallOverlay'),
  btnZoomOut: $('btnZoomOut'),
  btnZoomIn: $('btnZoomIn'),
  btnZoomFit: $('btnZoomFit'),
  zoomLabel: $('zoomLabel'),
  canvasCalPill: $('canvasCalPill'),
  canvasCalPillText: $('canvasCalPillText'),
  canvasTorchHint: $('canvasTorchHint'),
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
    'Drag handles <strong>A</strong> &amp; <strong>B</strong> onto grid intersections, then click <strong>Snap Grid</strong>.',
  flood:
    'Click any room floor on a color map to trace perimeter walls automatically.',
  draw:
    'Click to chain walls (snaps to grid). Right-click or press <strong>Esc</strong> to stop.',
  portal:
    'Click a wall to cycle <strong>Door / Window</strong>. Shift+Click splits; Right-click deletes.',
  light:
    'Click to place a dynamic light in the selected color. Right-click a light to remove.',
  torch:
    'Drag the Torch to test live shadows, or click any <strong>Door</strong> to open it.',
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
    fitMapToViewport();
    scheduleRender();
  });

  await restoreSavedLicense();

  const params = new URLSearchParams(window.location.search);
  const demoParam = (params.get('demo') || '').toLowerCase();

  if (demoParam === 'tavern') {
    await loadSampleMap('tavern', { autoTraceImmediately: false });
  } else {
    const isInteractiveShowcase = demoParam === '1' || demoParam === 'true' || demoParam === 'crypt';
    await loadSampleMap('dungeon', {
      autoTraceImmediately: true,
      showcaseDemo: isInteractiveShowcase,
    });
  }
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

async function loadSampleMap(sampleId, { autoTraceImmediately = false, showcaseDemo = false } = {}) {
  const sample = SAMPLES[sampleId];
  if (!sample) return;

  const img = await loadImageFromDataUrl(sample.dataUrl);
  setActiveMapImage(img, {
    name: sample.name,
    slug: sample.id === 'dungeon' ? 'sunken-crypt' : 'crooked-lantern-tavern',
    byteSize: sample.byteSize,
    ppg: sample.nominalPpg,
    cal: { ...sample.defaultCalibration },
    torch: showcaseDemo
      ? { x: 508, y: 245 }
      : { ...sample.suggestedTorch },
  });

  if (autoTraceImmediately && sample.recommendedWorkflow === 'autowall') {
    runAutoWallDetection({ recordUndo: false });
    // Add Sunken Crypt's curated interactive Door (West Corridor) + Window (South Corridor)
    // Snapped tightly into the exact corner endpoints (281, 138)-(282, 211) so zero light leaks when closed!
    // Total segments: 36 auto-traced walls + 1 Door + 1 Window = 38 / 40 Free export limit!
    state.walls.push(
      {
        id: 'crypt_door_west',
        a: { x: 281, y: 138 },
        b: { x: 282, y: 211 },
        type: 'door',
        doorState: showcaseDemo ? 'open' : 'closed',
      },
      {
        id: 'crypt_window_south',
        a: { x: 559, y: 352 },
        b: { x: 632, y: 351 },
        type: 'window',
        doorState: 'closed',
      }
    );

    if (showcaseDemo) {
      // Showcase (?demo=1): open western doorway + Arcane Sapphire Brazier in eastern Ritual Sanctum
      state.torchRadiusSquares = 6.5;
      els.torchRadius.value = '6.5';
      els.torchRadiusVal.textContent = '6.5 sq';
      state.lights.push({
        id: 'crypt_arcane_brazier',
        x: 785,
        y: 525,
        rangePx: Math.round(state.ppg * 4.0),
        color: '#58A6FF',
        label: 'Arcane Brazier',
      });
    } else {
      state.torchRadiusSquares = 6.0;
      els.torchRadius.value = '6';
      els.torchRadiusVal.textContent = '6.0 sq';
    }

    state.undoStack = [];
    state.redoStack = [];
    updateHistoryButtons();
    setMode('torch');
    updateAllMetricsUI();
    scheduleRender();
    setStatus(
      showcaseDemo
        ? `Loaded "${sample.name}" Interactive Showcase — Door OPEN, Window & Eastern Arcane Brazier active! Click doors or drag the Torch.`
        : `Loaded "${sample.name}" (36 walls, 1 clickable Door, 1 Window). Drag the Torch or click the orange Door to swing it open!`
    );
  } else {
    setMode('calibrate');
    updateAllMetricsUI();
    scheduleRender();
    setStatus(
      `Loaded "${sample.name}" (${sample.nominalPpg}px drift). Click "Snap grid to cells" and check the far edge.`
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
  state.mapSlug = slugify(slug || name).slice(0, 160);
  state.origByteSize = Number(byteSize) || 0;
  state.sourcePng = null;
  if (state.origByteSize <= 32 * 1024 * 1024 && img.src.startsWith('data:image/png;base64,')) {
    try {
      const png = readCanvasImage(img.src);
      if (png.bytes === state.origByteSize &&
          reusablePng(decodeMapImage(png), state.mapCanvas.width, state.mapCanvas.height)) {
        state.sourcePng = png;
      }
    } catch {
      // Prefer a new canvas render for images that cannot be reused as-is.
    }
  }
  state.ppg = ppg || 70;
  state.lastSnappedLabel = '';
  state.walls = [];
  state.lights = [];
  state.undoStack = [];
  state.redoStack = [];
  state.activeChainStart = null;
  state.doorPulse = null;
  updateHistoryButtons();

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
  refreshMapImage();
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
// SUB-PIXEL GRID RESAMPLING & MAP IMAGES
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

  // Prevent a tiny accidental calibration span from allocating a canvas
  // larger than the maximum area supported by common desktop engines.
  if (!Number.isSafeInteger(plan.outWidth * plan.outHeight) ||
      plan.outWidth * plan.outHeight > 268435456 || Math.max(plan.outWidth, plan.outHeight) > 32767) {
    setStatus('This grid would create an oversized map. Check the handle spacing and cell counts.');
    return;
  }
  // Browser canvas high-quality sub-pixel resampling
  const nextCanvas = document.createElement('canvas');
  nextCanvas.width = plan.outWidth;
  nextCanvas.height = plan.outHeight;
  const nctx = nextCanvas.getContext('2d', { willReadFrequently: true });
  if (!nctx) {
    setStatus('Could not resize the map. Try a smaller target size.');
    return;
  }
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

  let nextImage;
  try {
    nextImage = encodeMapCanvas(nextCanvas);
  } catch {
    setStatus('The grid change could not be saved. The previous map is unchanged. Try a smaller size.');
    return;
  }
  pushUndo(true);
  state.activeChainStart = null;
  state.doorPulse = null;
  state.hoveredWallIdx = -1;
  const remapped = transformGeometryToPlan({ walls: state.walls, lights: state.lights }, plan);
  state.walls = remapped.walls;
  state.lights = remapped.lights;

  // Remap torch position too
  state.torch = {
    x: clamp((state.torch.x - plan.cropX) * (plan.outWidth / plan.cropW), 16, plan.outWidth - 16),
    y: clamp((state.torch.y - plan.cropY) * (plan.outHeight / plan.cropH), 16, plan.outHeight - 16),
  };

  state.mapCanvas = nextCanvas;
  state.sourcePng = null;
  state.ppg = plan.targetPpg;
  state.lastSnappedLabel = `${plan.srcCellW.toFixed(1)} → ${plan.targetPpg}px per cell · ${plan.cropToWholeCells ? "trim edges" : "keep margins"}`;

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
  refreshMapImage(nextImage);
  updateAllMetricsUI();
  scheduleRender();

  if (!state.mapImage) return setStatus(els.imageHint.textContent);
  setStatus(
    `Snapped ${plan.srcCellW.toFixed(1)}px drift → ${plan.targetPpg.toFixed(1)}px per cell (${plan.outWidth}×${plan.outHeight}px) · ${state.mapImage.label} ${formatBytes(state.mapImage.bytes)}.`
  );
}

function encodeMapCanvas(canvas) {
  const format = els.mapFormat.value;
  const quality = Number(els.webpQuality.value) / 100;
  const image = readCanvasImage(canvas.toDataURL('image/' + format, quality));
  if (format === 'png' && image.extension !== 'png') throw new Error('PNG unavailable');
  return image;
}

function configureImageFormats() {
  const probe = document.createElement('canvas');
  probe.width = probe.height = 2;
  let supportsWebP = false;
  try {
    supportsWebP = readCanvasImage(probe.toDataURL('image/webp')).extension === 'webp';
  } catch {
    // Default to PNG if the browser cannot encode WebP.
  }
  els.mapFormat.querySelector('option[value="webp"]').disabled = !supportsWebP;
  els.mapFormat.value = 'png';
}

// Cache a single rendition until the map, format or quality changes. The
// standalone file, DD2VTT bytes and scene filename use that same rendition.
function refreshMapImage(prepared = null) {
  state.mapImage = null;
  const requested = els.mapFormat.value;
  const original = requested === 'png' ? state.sourcePng : null;
  let image;
  try {
    image = prepared || original || encodeMapCanvas(state.mapCanvas);
  } catch {
    // A data:, result (e.g. the canvas exceeded a size limit) must not reuse
    // an earlier rendition, particularly after the user opened another file.
    els.origBytes.textContent = state.origByteSize ? formatBytes(state.origByteSize) : '—';
    els.origBytes.dataset.bytes = String(state.origByteSize);
    els.outputFormat.textContent = 'Image';
    els.btnExportWebP.removeAttribute('title');
    els.webpBytes.textContent = '—';
    els.webpBytes.removeAttribute('data-bytes');
    els.webpBytes.removeAttribute('title');
    els.origBytes.removeAttribute('title');
    els.savingsPct.textContent = '';
    els.btnExportWebP.textContent = 'Unavailable';
    els.imageHint.textContent = 'Could not save this image. Try PNG or a smaller map.';
    return null;
  }
  if (requested === 'webp' && image.extension === 'png') {
    els.mapFormat.querySelector('option[value="webp"]').disabled = true;
    els.mapFormat.value = 'png';
  }
  const png = image.extension === 'png';
  image.file = state.mapSlug + '.' + image.extension;
  state.mapImage = image;
  const pngOnly = els.mapFormat.querySelector('option[value="webp"]').disabled;
  els.qualityControl.hidden = png;
  els.webpQuality.disabled = png;
  els.webpQualityVal.textContent = `${els.webpQuality.value}%`;
  els.outputFormat.textContent = image.label;
  els.btnExportWebP.textContent = '↓ Save ' + image.label;
  els.btnExportWebP.title = image.file;
  els.imageHint.textContent = pngOnly
    ? 'This browser exports PNG. Transparency is preserved.'
    : png ? 'PNG keeps transparency. Use it for Roll20.'
      : 'Adjust quality in Grid & wall settings. If the file won’t save, choose Image ZIP.';
  const source = state.origByteSize;
  els.origBytes.textContent = source ? formatBytes(source) : '—';
  els.origBytes.dataset.bytes = String(source);
  els.origBytes.title = source ? source + ' bytes' : '';
  els.webpBytes.textContent = formatBytes(image.bytes);
  els.webpBytes.dataset.bytes = String(image.bytes);
  els.webpBytes.title = image.bytes + ' bytes';
  const pct = source ? Math.round((image.bytes - source) * 100 / source) : 0;
  els.savingsPct.textContent = !source ? '' : (pct > 0 ? '+' : pct < 0 ? '−' : '') + Math.abs(pct) + '%';
  els.savingsPct.classList.toggle('larger', pct > 0);
  return image;
}

function exportImage() {
  const image = state.mapImage || refreshMapImage();
  if (!image) setStatus(els.imageHint.textContent);
  return image;
}

function decodeMapImage(image) {
  const data = image.dataUrl;
  const bytes = new Uint8Array(image.bytes);
  let offset = 0;
  for (let i = data.indexOf(',') + 1; i < data.length; i += 65536) {
    const chunk = atob(data.slice(i, i + 65536));
    for (let j = 0; j < chunk.length; j++) bytes[offset++] = chunk.charCodeAt(j);
  }
  return bytes;
}

function downloadMapImage(zipped) {
  const image = exportImage();
  if (!image) return;
  try {
    const bytes = decodeMapImage(image);
    if (zipped) {
      const file = state.mapSlug + '-image.zip';
      triggerDownload(file, buildMapZip(image.file, bytes), 'application/zip');
      setStatus(`Extract "${file}" to get "${image.file}".`);
    } else {
      triggerDownload(image.file, bytes, image.mime);
      setStatus(`Saving "${image.file}" (${formatBytes(image.bytes)}). If it doesn’t appear, try Image ZIP.`);
    }
  } catch {
    setStatus('Could not prepare the image. Try a smaller map or switch formats.');
  }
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

function runAutoWallDetection({ recordUndo = true } = {}) {
  if (!state.mapCanvas.width) return;
  const t0 = performance.now();
  const { rgba, width, height } = getMapRGBA();

  const res = autoDetectWallsFromRGBA(rgba, width, height, {
    darkThreshold: Number(els.darkThreshold.value) || 105,
    simplifyEpsilon: Number(els.dpEpsilon.value) || 5.0,
    openingRadius: 1,
    sampleStep: width * height > 2_000_000 ? 3 : 2,
  });

  if (recordUndo) pushUndo();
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

  const image = exportImage();
  if (!image) return;
  const payload = exportDD2VTT({
    imageBase64: image.dataUrl,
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

function handleExportFoundry(zipped) {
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

  const image = exportImage();
  if (!image) return;
  const scene = exportFoundryScene({
    name: state.mapName,
    imageFileName: image.file,
    mapWidth: state.mapCanvas.width,
    mapHeight: state.mapCanvas.height,
    ppg: state.ppg,
    walls: state.walls,
    lights: state.lights,
  });

  if (zipped) {
    try {
      const file = state.mapSlug + '-foundry.zip';
      const zip = buildMapZip(image.file, decodeMapImage(image), scene);
      triggerDownload(file, zip, zip.type);
      setStatus(`Extract "${file}". Upload "${image.file}", import the JSON into a new scene and select the image as its background.`);
    } catch {
      setStatus('Could not build the ZIP. Save the JSON and matching image separately.');
    }
    return;
  }
  const jsonStr = JSON.stringify(scene, null, 2);
  triggerDownload(`${state.mapSlug}-foundry-v13.json`, jsonStr, 'application/json');
  setStatus(
    `Exported Foundry v12/v13 Scene JSON "${state.mapSlug}-foundry-v13.json" (${scene.walls.length} walls/portals, ${scene.lights.length} lights). Save "${image.file}" too, then select that image as the scene background.`
  );
}

function triggerDownload(filename, content, mimeType) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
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
    setStatus('GridWallVTT Pro unlocked offline! Foundry scene ZIP, batch queue and PDF extractor active.');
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
// CANVAS RENDERING (interactive LIVE RAYCAST + GRID + WALLS + PORTALS + CALIBRATION)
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
  const pad = rect.width < 520 ? 8 : 28;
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

  // 1. Base battlemap image + subtle cartographer brass table frame
  ctx.drawImage(state.mapCanvas, 0, 0);

  // Subtle warm atmospheric room wash so parchment/stone blends seamlessly with obsidian desk
  ctx.save();
  ctx.fillStyle = 'rgba(212, 162, 76, 0.035)';
  ctx.fillRect(0, 0, mw, mh);
  ctx.restore();

  // 2. Grid Overlay (in Calibrate mode, preview exact sub-pixel calibrated grid!)
  if (state.showGrid) {
    drawGridOverlay(mw, mh);
  }

  // 3. Live  Multi-Light Fog-of-War Overlay (Torch + Placed Dynamic Lights)
  if (state.showFog) {
    drawLiveRaycastFog(mw, mh);
  }

  // Subtle antique brass drafting frame around battlemap perimeter
  drawMapBrassFrame(mw, mh);

  // 4. Walls, Doors & Windows
  if (state.showWalls) {
    drawWallsAndPortals();
  }

  // 5. Dynamic Lights
  drawLights();

  // 5b. Smooth radial pulse animation when toggling a Door in Torch Vision mode
  if (state.doorPulse) {
    const elapsed = performance.now() - state.doorPulse.startTs;
    const duration = 260;
    if (elapsed < duration) {
      const t = elapsed / duration;
      const [pr, pg, pb] = hexToRgbTuple(state.doorPulse.color);
      ctx.save();
      ctx.strokeStyle = `rgba(${pr}, ${pg}, ${pb}, ${(1 - t) * 0.85})`;
      ctx.lineWidth = (3.2 * (1 - t * 0.5)) / state.zoom;
      ctx.beginPath();
      ctx.arc(
        state.doorPulse.x,
        state.doorPulse.y,
        (10 + t * 34) / state.zoom,
        0,
        Math.PI * 2
      );
      ctx.stroke();
      ctx.restore();
      scheduleRender();
    } else {
      state.doorPulse = null;
    }
  }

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

function drawMapBrassFrame(mw, mh) {
  ctx.save();
  ctx.strokeStyle = 'rgba(212, 162, 76, 0.28)';
  ctx.lineWidth = 1.5 / state.zoom;
  ctx.strokeRect(0, 0, mw, mh);

  // Subtle corner brass brackets
  const tick = 14 / state.zoom;
  ctx.strokeStyle = 'rgba(212, 162, 76, 0.72)';
  ctx.lineWidth = 2.2 / state.zoom;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(0, tick); ctx.lineTo(0, 0); ctx.lineTo(tick, 0);
  // Top-right
  ctx.moveTo(mw - tick, 0); ctx.lineTo(mw, 0); ctx.lineTo(mw, tick);
  // Bottom-right
  ctx.moveTo(mw, mh - tick); ctx.lineTo(mw, mh); ctx.lineTo(mw - tick, mh);
  // Bottom-left
  ctx.moveTo(tick, mh); ctx.lineTo(0, mh); ctx.lineTo(0, mh - tick);
  ctx.stroke();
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
    state.mode === 'calibrate' ? 'rgba(212, 162, 76, 0.48)' : 'rgba(243, 236, 224, 0.16)';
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

function tracePolyPath(targetCtx, poly) {
  targetCtx.beginPath();
  targetCtx.moveTo(poly[0].x, poly[0].y);
  for (let i = 1; i < poly.length; i++) {
    targetCtx.lineTo(poly[i].x, poly[i].y);
  }
  targetCtx.closePath();
}

function drawLiveRaycastFog(mw, mh) {
  const bounds = { width: mw, height: mh };
  const torchRadiusPx = state.torchRadiusSquares * state.ppg;
  const torchPoly = computeVisibilityPolygon(state.torch, state.walls, {
    radius: torchRadiusPx,
    circleSteps: 64,
    bounds,
  });

  // Compute visibility polygons for all placed dynamic lights too
  const lightEntries = [];
  for (const l of state.lights) {
    const rPx = l.rangePx || state.ppg * 4;
    const poly = computeVisibilityPolygon({ x: l.x, y: l.y }, state.walls, {
      radius: rPx,
      circleSteps: 48,
      bounds,
    });
    if (poly.length >= 3) {
      lightEntries.push({ light: l, rPx, poly });
    }
  }

  // Ensure offscreen fog canvas matches map dimensions
  if (state.fogCanvas.width !== mw || state.fogCanvas.height !== mh) {
    state.fogCanvas.width = mw;
    state.fogCanvas.height = mh;
  }
  const fctx = state.fogCanvas.getContext('2d');
  fctx.clearRect(0, 0, mw, mh);

  // 1. Warm Obsidian Fog-of-War base (unified with #12100E workbench palette, subtle ambient visibility)
  fctx.globalCompositeOperation = 'source-over';
  fctx.fillStyle = 'rgba(13, 10, 8, 0.74)';
  fctx.fillRect(0, 0, mw, mh);

  // 2. Carve out crisp wall-occluded visibility polygons with smooth radial falloff
  fctx.globalCompositeOperation = 'destination-out';

  if (torchPoly.length >= 3) {
    fctx.save();
    tracePolyPath(fctx, torchPoly);
    fctx.clip();
    const carveGrad = fctx.createRadialGradient(
      state.torch.x,
      state.torch.y,
      6,
      state.torch.x,
      state.torch.y,
      torchRadiusPx
    );
    carveGrad.addColorStop(0, 'rgba(0, 0, 0, 1)');
    carveGrad.addColorStop(0.72, 'rgba(0, 0, 0, 0.92)');
    carveGrad.addColorStop(0.92, 'rgba(0, 0, 0, 0.45)');
    carveGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    fctx.fillStyle = carveGrad;
    fctx.fillRect(
      state.torch.x - torchRadiusPx,
      state.torch.y - torchRadiusPx,
      torchRadiusPx * 2,
      torchRadiusPx * 2
    );
    fctx.restore();
  }

  for (const entry of lightEntries) {
    const { light, rPx, poly } = entry;
    fctx.save();
    tracePolyPath(fctx, poly);
    fctx.clip();
    const lCarve = fctx.createRadialGradient(light.x, light.y, 4, light.x, light.y, rPx);
    lCarve.addColorStop(0, 'rgba(0, 0, 0, 0.96)');
    lCarve.addColorStop(0.62, 'rgba(0, 0, 0, 0.78)');
    lCarve.addColorStop(1, 'rgba(0, 0, 0, 0)');
    fctx.fillStyle = lCarve;
    fctx.fillRect(light.x - rPx, light.y - rPx, rPx * 2, rPx * 2);
    fctx.restore();
  }

  fctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(state.fogCanvas, 0, 0);

  // 3. Paint atmospheric colored light washes clipped accurately to each visibility polygon
  if (torchPoly.length >= 3) {
    const [tr, tg, tb] = hexToRgbTuple(state.activeLightColor);
    ctx.save();
    tracePolyPath(ctx, torchPoly);
    ctx.clip();
    const grad = ctx.createRadialGradient(
      state.torch.x,
      state.torch.y,
      6,
      state.torch.x,
      state.torch.y,
      torchRadiusPx
    );
    grad.addColorStop(0, `rgba(${tr}, ${tg}, ${tb}, 0.28)`);
    grad.addColorStop(0.45, `rgba(${tr}, ${tg}, ${tb}, 0.12)`);
    grad.addColorStop(0.85, `rgba(${tr}, ${tg}, ${tb}, 0.03)`);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
    ctx.fillStyle = grad;
    ctx.fillRect(
      state.torch.x - torchRadiusPx,
      state.torch.y - torchRadiusPx,
      torchRadiusPx * 2,
      torchRadiusPx * 2
    );
    ctx.restore();
  }

  for (const entry of lightEntries) {
    const { light, rPx, poly } = entry;
    const [lr, lg, lb] = hexToRgbTuple(light.color || '#F5A623');
    ctx.save();
    tracePolyPath(ctx, poly);
    ctx.clip();
    const lGrad = ctx.createRadialGradient(light.x, light.y, 4, light.x, light.y, rPx);
    lGrad.addColorStop(0, `rgba(${lr}, ${lg}, ${lb}, 0.38)`);
    lGrad.addColorStop(0.42, `rgba(${lr}, ${lg}, ${lb}, 0.18)`);
    lGrad.addColorStop(0.82, `rgba(${lr}, ${lg}, ${lb}, 0.05)`);
    lGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = lGrad;
    ctx.fillRect(light.x - rPx, light.y - rPx, rPx * 2, rPx * 2);
    ctx.restore();
  }
}

function drawWallsAndPortals() {
  const lw = Math.max(2.2, 2.8 / state.zoom);
  const dotR = Math.max(2.4, 3.0 / state.zoom);

  for (let i = 0; i < state.walls.length; i++) {
    const w = state.walls[i];
    const isHover = i === state.hoveredWallIdx;

    ctx.save();
    ctx.lineCap = 'round';

    if (w.type === 'door') {
      const isOpen = w.doorState === 'open';
      const doorColor = isOpen ? '#3FB984' : '#E57A35';
      const mx = (w.a.x + w.b.x) * 0.5;
      const my = (w.a.y + w.b.y) * 0.5;

      // Subtle glow halo behind door so players spot clickable doors immediately
      ctx.strokeStyle = isOpen ? 'rgba(63, 185, 132, 0.34)' : 'rgba(229, 122, 53, 0.42)';
      ctx.lineWidth = (isHover ? lw * 3.6 : lw * 2.5);
      ctx.beginPath();
      ctx.moveTo(w.a.x, w.a.y);
      ctx.lineTo(w.b.x, w.b.y);
      ctx.stroke();

      // Main door line (solid thick bar when closed, dashed threshold + swing arc when open)
      ctx.strokeStyle = isHover ? '#FFF5E0' : doorColor;
      ctx.lineWidth = isHover ? lw * 1.9 : lw * 1.45;
      if (isOpen) {
        ctx.setLineDash([6 / state.zoom, 5 / state.zoom]);
      }
      ctx.beginPath();
      ctx.moveTo(w.a.x, w.a.y);
      ctx.lineTo(w.b.x, w.b.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Architectural open-door swing leaf & quarter-circle arc when OPEN
      if (isOpen) {
        const dx = w.b.x - w.a.x;
        const dy = w.b.y - w.a.y;
        const segLen = Math.hypot(dx, dy);
        if (segLen > 12) {
          const leafLen = Math.min(segLen * 0.72, state.ppg * 0.72);
          const baseAng = Math.atan2(dy, dx);
          const openAng = baseAng - Math.PI * 0.42;
          ctx.strokeStyle = 'rgba(63, 185, 132, 0.78)';
          ctx.lineWidth = 1.6 / state.zoom;
          ctx.beginPath();
          ctx.moveTo(w.a.x, w.a.y);
          ctx.lineTo(w.a.x + Math.cos(openAng) * leafLen, w.a.y + Math.sin(openAng) * leafLen);
          ctx.stroke();

          ctx.setLineDash([3 / state.zoom, 3 / state.zoom]);
          ctx.strokeStyle = 'rgba(63, 185, 132, 0.48)';
          ctx.beginPath();
          ctx.arc(w.a.x, w.a.y, leafLen, openAng, baseAng);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Endpoints (hinge rivets)
      ctx.fillStyle = '#F3ECE0';
      ctx.beginPath();
      ctx.arc(w.a.x, w.a.y, dotR * 0.8, 0, Math.PI * 2);
      ctx.arc(w.b.x, w.b.y, dotR * 0.8, 0, Math.PI * 2);
      ctx.fill();

      // Interactive Door Handle Emblem at midpoint
      const knobR = (isHover ? 7.8 : 6.4) / state.zoom;
      ctx.fillStyle = doorColor;
      ctx.beginPath();
      ctx.arc(mx, my, knobR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFF8EE';
      ctx.lineWidth = 1.6 / state.zoom;
      ctx.stroke();
      ctx.fillStyle = '#14100B';
      ctx.beginPath();
      ctx.arc(mx, my, knobR * 0.32, 0, Math.PI * 2);
      ctx.fill();

      // Interactive hover tooltip pill above door
      if (isHover && (state.mode === 'torch' || state.mode === 'portal')) {
        const tip = isOpen ? 'Door Open · Click to Close' : 'Door Closed · Click to Open';
        drawCanvasBadge(mx, my - 18 / state.zoom, tip, doorColor);
      }
    } else if (w.type === 'window') {
      const mx = (w.a.x + w.b.x) * 0.5;
      const my = (w.a.y + w.b.y) * 0.5;

      // Arcane sapphire glass aura
      ctx.strokeStyle = 'rgba(88, 166, 255, 0.34)';
      ctx.lineWidth = lw * 2.5;
      ctx.beginPath();
      ctx.moveTo(w.a.x, w.a.y);
      ctx.lineTo(w.b.x, w.b.y);
      ctx.stroke();

      ctx.strokeStyle = isHover ? '#E4F2FF' : '#58A6FF';
      ctx.lineWidth = isHover ? lw * 1.85 : lw * 1.3;
      ctx.setLineDash([5 / state.zoom, 4 / state.zoom]);
      ctx.beginPath();
      ctx.moveTo(w.a.x, w.a.y);
      ctx.lineTo(w.b.x, w.b.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Endpoints
      ctx.fillStyle = '#E4F2FF';
      ctx.beginPath();
      ctx.arc(w.a.x, w.a.y, dotR * 0.75, 0, Math.PI * 2);
      ctx.arc(w.b.x, w.b.y, dotR * 0.75, 0, Math.PI * 2);
      ctx.fill();

      // Diamond glass pane emblem at midpoint
      const dr = 5.8 / state.zoom;
      ctx.fillStyle = '#58A6FF';
      ctx.beginPath();
      ctx.moveTo(mx, my - dr);
      ctx.lineTo(mx + dr, my);
      ctx.lineTo(mx, my + dr);
      ctx.lineTo(mx - dr, my);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.4 / state.zoom;
      ctx.stroke();
    } else {
      // Standard Solid Vector Wall
      ctx.lineWidth = isHover ? lw * 1.85 : lw;
      ctx.strokeStyle = isHover ? '#FFF5E0' : '#D4A24C';
      ctx.beginPath();
      ctx.moveTo(w.a.x, w.a.y);
      ctx.lineTo(w.b.x, w.b.y);
      ctx.stroke();

      // Endpoints
      ctx.fillStyle = '#F3ECE0';
      ctx.beginPath();
      ctx.arc(w.a.x, w.a.y, dotR * 0.72, 0, Math.PI * 2);
      ctx.arc(w.b.x, w.b.y, dotR * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}

function drawCanvasBadge(x, y, text, accentHex) {
  ctx.save();
  const fs = 10.5 / state.zoom;
  ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const tw = ctx.measureText(text).width;
  const padX = 7 / state.zoom;
  const padY = 4 / state.zoom;
  const bw = tw + padX * 2;
  const bh = fs + padY * 2;
  const bx = x - bw * 0.5;
  const by = y - bh * 0.5;

  ctx.fillStyle = 'rgba(18, 16, 14, 0.92)';
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 1.2 / state.zoom;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, 4 / state.zoom);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#F3ECE0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5 / state.zoom);
  ctx.restore();
}

function drawLights() {
  for (const l of state.lights) {
    const col = l.color || '#F5A623';
    const [r, g, b] = hexToRgbTuple(col);
    const coreColor = LIGHT_PRESETS[col.toUpperCase()]?.core || '#FFF8E6';
    const showRangeStrong = state.mode === 'light';

    ctx.save();
    // Subtle dashed radius indicator
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${showRangeStrong ? 0.5 : 0.18})`;
    ctx.lineWidth = (showRangeStrong ? 1.5 : 1.0) / state.zoom;
    ctx.setLineDash([5 / state.zoom, 5 / state.zoom]);
    ctx.beginPath();
    ctx.arc(l.x, l.y, l.rangePx || state.ppg * 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Outer luminous glow orb
    const orbR = 7.5 / state.zoom;
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.28)`;
    ctx.beginPath();
    ctx.arc(l.x, l.y, orbR * 2.1, 0, Math.PI * 2);
    ctx.fill();

    // Brazier / Lantern crystal center
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(l.x, l.y, orbR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.6 / state.zoom;
    ctx.stroke();

    ctx.fillStyle = coreColor;
    ctx.beginPath();
    ctx.arc(l.x, l.y, orbR * 0.44, 0, Math.PI * 2);
    ctx.fill();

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
  const preset = LIGHT_PRESETS[state.activeLightColor.toUpperCase()] || LIGHT_PRESETS['#F5A623'];
  const [cr, cg, cb] = preset.rgb;

  ctx.save();
  // Outer candle/arcane halo
  ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, 0.28)`;
  ctx.beginPath();
  ctx.arc(state.torch.x, state.torch.y, r * 1.85, 0, Math.PI * 2);
  ctx.fill();

  // Four crisp compass-star light ticks matching GridWallVTT emblem
  ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, 0.72)`;
  ctx.lineWidth = 1.6 / state.zoom;
  ctx.lineCap = 'round';
  const r1 = r * 1.28;
  const r2 = r * 1.75;
  ctx.beginPath();
  ctx.moveTo(state.torch.x, state.torch.y - r1); ctx.lineTo(state.torch.x, state.torch.y - r2);
  ctx.moveTo(state.torch.x, state.torch.y + r1); ctx.lineTo(state.torch.x, state.torch.y + r2);
  ctx.moveTo(state.torch.x - r1, state.torch.y); ctx.lineTo(state.torch.x - r2, state.torch.y);
  ctx.moveTo(state.torch.x + r1, state.torch.y); ctx.lineTo(state.torch.x + r2, state.torch.y);
  ctx.stroke();

  // Core flame sphere
  ctx.fillStyle = preset.hex;
  ctx.beginPath();
  ctx.arc(state.torch.x, state.torch.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2 / state.zoom;
  ctx.stroke();

  ctx.fillStyle = preset.core;
  ctx.beginPath();
  ctx.arc(state.torch.x, state.torch.y, r * 0.44, 0, Math.PI * 2);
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

function findNearestDoorIndex(pt, maxDistPx = 18) {
  const thresh = maxDistPx / state.zoom;
  let bestIdx = -1;
  let bestDist = thresh;
  for (let i = 0; i < state.walls.length; i++) {
    const w = state.walls[i];
    if (w.type !== 'door') continue;
    const dSeg = pointToSegmentDist(pt, w.a, w.b);
    const mx = (w.a.x + w.b.x) * 0.5;
    const my = (w.a.y + w.b.y) * 0.5;
    const dMid = Math.hypot(pt.x - mx, pt.y - my);
    const d = Math.min(dSeg, dMid);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function toggleDoorAtIndex(idx) {
  const d = state.walls[idx];
  if (!d || d.type !== 'door') return;
  pushUndo();
  d.doorState = d.doorState === 'open' ? 'closed' : 'open';
  const mx = (d.a.x + d.b.x) * 0.5;
  const my = (d.a.y + d.b.y) * 0.5;
  state.doorPulse = {
    x: mx,
    y: my,
    color: d.doorState === 'open' ? '#3FB984' : '#E57A35',
    startTs: performance.now(),
  };
  updateAllMetricsUI();
  scheduleRender();
  setStatus(
    d.doorState === 'open'
      ? '🚪 Door swung OPEN — live torchlight floods through the corridor!'
      : '🚪 Door CLOSED — corridor line-of-sight sealed.'
  );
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
    const doorIdx = findNearestDoorIndex(pt, 18);
    if (doorIdx >= 0) {
      toggleDoorAtIndex(doorIdx);
      return;
    }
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
    const preset = LIGHT_PRESETS[state.activeLightColor.toUpperCase()] || LIGHT_PRESETS['#F5A623'];
    pushUndo();
    state.lights.push({
      id: `l_${Date.now()}_${state.lights.length}`,
      x: p.x,
      y: p.y,
      rangePx: Math.round(state.ppg * 4),
      color: preset.hex,
      label: preset.name,
    });
    updateAllMetricsUI();
    scheduleRender();
    setStatus(`Placed ${preset.name} light at (${Math.round(p.x)}, ${Math.round(p.y)}).`);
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
    state.lastSnappedLabel = '';
    updateAllMetricsUI();
    scheduleRender();
    return;
  }

  if (state.draggingHandle === 'B') {
    const clamped = clampToMap(pt);
    state.cal.x2 = clamped.x;
    state.cal.y2 = clamped.y;
    state.lastSnappedLabel = '';
    updateAllMetricsUI();
    scheduleRender();
    return;
  }

  if (state.draggingHandle === 'torch') {
    state.torch = clampToMap(pt);
    scheduleRender();
    return;
  }

  if (state.mode === 'torch') {
    const doorIdx = findNearestDoorIndex(pt, 18);
    if (doorIdx !== state.hoveredWallIdx) {
      state.hoveredWallIdx = doorIdx;
      els.viewport.style.cursor = doorIdx >= 0 ? 'pointer' : state.spaceHeld ? 'grab' : 'crosshair';
      scheduleRender();
    }
  } else if (state.mode === 'portal') {
    const idx = findNearestWallIndex(pt, 14);
    if (idx !== state.hoveredWallIdx) {
      state.hoveredWallIdx = idx;
      els.viewport.style.cursor = idx >= 0 ? 'pointer' : state.spaceHeld ? 'grab' : 'crosshair';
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
  // Light Color Presets (Campfire Amber / Arcane Sapphire / Eldritch Emerald)
  document.querySelectorAll('.light-swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hex = btn.dataset.lightColor || '#F5A623';
      setActiveLightColor(hex);
    });
  });
  els.btnRoomFloodMode.addEventListener('click', () => {
    setMode('flood');
    setStatus('Room Flood-Fill active — click directly inside any room floor to trace its perimeter walls!');
  });

  // Grid and image controls
  [els.calCols, els.calRows, els.targetPpg, els.lockSquare, els.cropWhole].forEach((el) => {
    el.addEventListener('input', () => {
      state.lastSnappedLabel = '';
      updateAllMetricsUI();
      scheduleRender();
    });
  });
  configureImageFormats();
  els.mapFormat.addEventListener('change', () => refreshMapImage());
  els.webpQuality.addEventListener('input', () => {
    els.webpQualityVal.textContent = `${els.webpQuality.value}%`;
    refreshMapImage();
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
  if (els.btnRedo) els.btnRedo.addEventListener('click', popRedo);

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
  els.btnExportFoundry.addEventListener('click', () => handleExportFoundry(false));
  els.btnFoundryBundle.addEventListener('click', () => handleExportFoundry(true));
  els.btnExportWebP.addEventListener('click', () => downloadMapImage(false));
  els.btnImageZip.addEventListener('click', () => downloadMapImage(true));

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
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      popUndo();
      return;
    }
    if (
      (e.metaKey || e.ctrlKey) &&
      (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
    ) {
      e.preventDefault();
      popRedo();
      return;
    }
    if (e.key === 'Escape') {
      state.activeChainStart = null;
      scheduleRender();
      return;
    }
    if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      const modeMap = {
        '1': 'calibrate',
        '2': 'flood',
        '3': 'draw',
        '4': 'portal',
        '5': 'light',
        '6': 'torch',
      };
      if (modeMap[e.key]) setMode(modeMap[e.key]);
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      state.spaceHeld = false;
      els.viewport.style.cursor = 'crosshair';
    }
  });
}

function setActiveLightColor(hex) {
  const key = String(hex || '#F5A623').toUpperCase();
  const preset = LIGHT_PRESETS[key] || LIGHT_PRESETS['#F5A623'];
  state.activeLightColor = preset.hex;
  document.querySelectorAll('.light-swatch').forEach((btn) => {
    const active = (btn.dataset.lightColor || '').toUpperCase() === preset.hex;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  scheduleRender();
  setStatus(`Active light preset: ${preset.name} (${preset.hex}).`);
}

function setMode(nextMode) {
  state.mode = nextMode;
  state.activeChainStart = null;
  state.hoveredWallIdx = -1;
  els.viewport.style.cursor = state.spaceHeld ? 'grab' : 'crosshair';
  document.querySelectorAll('.tool-btn').forEach((btn) => {
    const active = btn.dataset.mode === nextMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  els.modeHelp.innerHTML = MODE_DESCRIPTIONS[nextMode] || '';
  if (els.lightPresetRow) {
    els.lightPresetRow.hidden = nextMode !== 'light';
  }
  if (els.canvasTorchHint) {
    if (nextMode === 'calibrate') {
      els.canvasTorchHint.textContent = '📐 Drag brass handles A & B across 5–8 squares, then click Snap Grid';
    } else if (nextMode === 'light') {
      els.canvasTorchHint.textContent = '✨ Click map to place colored light · Right-click a light to remove';
    } else if (nextMode === 'portal') {
      els.canvasTorchHint.textContent = '🚪 Click wall to cycle Door/Window · Shift+Click splits · Right-click deletes';
    } else {
      els.canvasTorchHint.textContent = '🔥 Drag torch to test shadows · 🚪 Click door to open/close · Keys 1–6';
    }
  }
  updateAllMetricsUI();
  scheduleRender();
}

function snapshotGeometry(withMap = false) {
  const snapshot = {
    walls: state.walls.map((w) => ({ ...w, a: { ...w.a }, b: { ...w.b } })),
    lights: state.lights.map((l) => ({ ...l })),
  };
  if (withMap) {
    // A resample replaces the canvas. Regular wall edits keep no pixel copies.
    snapshot.map = {
      canvas: state.mapCanvas,
      png: state.sourcePng,
      ppg: state.ppg,
      label: state.lastSnappedLabel,
      torch: { ...state.torch },
      cal: { ...state.cal },
      cols: els.calCols.value,
      rows: els.calRows.value,
      target: els.targetPpg.value,
      crop: els.cropWhole.checked,
      square: els.lockSquare.checked,
    };
  }
  return snapshot;
}

function updateHistoryButtons() {
  if (els.btnUndo) els.btnUndo.disabled = state.undoStack.length === 0;
  if (els.btnRedo) els.btnRedo.disabled = state.redoStack.length === 0;
}

function pushUndo(withMap = false) {
  state.undoStack.push(snapshotGeometry(withMap));
  state.redoStack = [];
  if (withMap) {
    // Keep at most 32 megapixels of older resamples plus the most recent
    // change if it alone exceeds the budget. Drop only whole history prefixes.
    let pixels = 0;
    for (let i = state.undoStack.length - 1; i >= 0; i--) {
      const map = state.undoStack[i].map;
      if (!map) continue;
      pixels += map.canvas.width * map.canvas.height;
      if (pixels > 32_000_000 && i < state.undoStack.length - 1) {
        state.undoStack.splice(0, i + 1);
        break;
      }
    }
  }
  if (state.undoStack.length > 30) state.undoStack.shift();
  updateHistoryButtons();
}

function moveHistory(from, to, verb) {
  const snapshot = from.pop();
  if (!snapshot) return;
  const map = snapshot.map;
  to.push(snapshotGeometry(Boolean(map)));
  if (map) {
    state.mapCanvas = map.canvas;
    state.sourcePng = map.png;
    state.ppg = map.ppg;
    state.lastSnappedLabel = map.label;
    state.cal = map.cal;
    state.torch = map.torch;
    els.calCols.value = map.cols;
    els.calRows.value = map.rows;
    els.targetPpg.value = map.target;
    els.cropWhole.checked = map.crop;
    els.lockSquare.checked = map.square;
    fitMapToViewport();
    refreshMapImage();
  }
  state.walls = snapshot.walls;
  state.lights = snapshot.lights;
  state.activeChainStart = null;
  state.doorPulse = null;
  state.hoveredWallIdx = -1;
  updateHistoryButtons();
  updateAllMetricsUI();
  scheduleRender();
  setStatus(map ? `${verb} grid change. Map and geometry restored at ${state.ppg}px per cell.`
    : `${verb} wall, door or light edit.`);
}

function popUndo() {
  moveHistory(state.undoStack, state.redoStack, 'Undid');
}

function popRedo() {
  moveHistory(state.redoStack, state.undoStack, 'Redid');
}

function updateAllMetricsUI() {
  const w = state.mapCanvas.width;
  const h = state.mapCanvas.height;
  const plan = getActiveResamplePlan();
  const { cols, rows } = getCurrentGridDims();

  els.mapTitle.textContent = state.mapName;
  els.mapMeta.textContent = `${w}×${h}px · ${cols.toFixed(1)}×${rows.toFixed(1)} sq @ ${state.ppg.toFixed(1)}px`;

  if (plan) {
    const hasDrift =
      plan.driftPer20CellsPx > 1 ||
      Math.abs(plan.srcCellW - plan.targetPpg) > 0.05 ||
      plan.originX > 0.35 ||
      plan.originY > 0.35;

    let readoutText;
    let isExactState = false;
    if (hasDrift) {
      els.driftBadge.textContent = `${plan.srcCellW.toFixed(1)}px drift`;
      els.driftBadge.classList.add('is-drift');
      els.driftBadge.classList.remove('is-exact');
      readoutText = `${plan.srcCellW.toFixed(1)} → ${plan.targetPpg}px per cell · ${plan.cropToWholeCells ? "trim edges" : "keep margins"}`;
    } else if (state.lastSnappedLabel) {
      isExactState = true;
      els.driftBadge.textContent = `${state.ppg.toFixed(1)}px/cell`;
      els.driftBadge.classList.remove('is-drift');
      els.driftBadge.classList.add('is-exact');
      readoutText = `✓ ${state.lastSnappedLabel}`;
    } else {
      isExactState = true;
      els.driftBadge.textContent = `${state.ppg.toFixed(1)}px/cell`;
      els.driftBadge.classList.remove('is-drift');
      els.driftBadge.classList.add('is-exact');
      readoutText = `${state.ppg.toFixed(1)}px per cell · check the far edge`;
    }

    if (els.calibrationReadout && els.calibrationReadoutText) {
      els.calibrationReadoutText.textContent = readoutText;
      els.calibrationReadout.classList.toggle('is-drift', !isExactState);
      els.calibrationReadout.classList.toggle('is-exact', isExactState);
    }

    if (els.canvasCalPill && els.canvasCalPillText) {
      const showCalPill = state.mode === 'calibrate' || Boolean(state.lastSnappedLabel);
      els.canvasCalPill.hidden = !showCalPill;
      els.canvasCalPillText.textContent = readoutText;
      els.canvasCalPill.classList.toggle('is-exact', isExactState);
    }
  }

  let wallCnt = 0;
  let doorCnt = 0;
  let winCnt = 0;
  for (const s of state.walls) {
    if (s.type === 'door') doorCnt++;
    else if (s.type === 'window') winCnt++;
    else wallCnt++;
  }
  const wallWord = wallCnt === 1 ? 'Wall' : 'Walls';
  const doorWord = doorCnt === 1 ? 'Door' : 'Doors';
  const lightWord = state.lights.length === 1 ? 'Light' : 'Lights';
  els.wallStats.textContent = `${wallCnt} ${wallWord} · ${doorCnt} ${doorWord} · ${winCnt} Win · ${state.lights.length} ${lightWord}`;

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
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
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
