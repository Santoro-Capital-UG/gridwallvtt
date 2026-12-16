#!/usr/bin/env node
/**
 * GridWallVTT — Automated End-to-End Verification Suite
 * Zero external dependencies — runs directly with `node workspace/tests/verify.mjs`.
 */

import {temporaryLicenses} from './temporary-licenses.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import {
  FREE_LIMITS,
  readCanvasImage,
  buildMapZip,
  reusablePng,
  PRO_PUBLIC_KEY_SPKI_B64URL,
  autoDetectWallsFromRGBA,
  computeGridResamplePlan,
  computeVisibilityPolygon,
  douglasPeucker,
  evaluateTierGate,
  exportDD2VTT,
  exportFoundryScene,
  extractJpegsFromPdfBytes,
  floodFillRoomWalls,
  isPointVisible,
  resampleImageRGBA,
  transformGeometryToPlan,
  verifyProLicenseKey,
} from '../site/core.js';
import { SAMPLES } from '../site/samples_bundle.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_DIR = path.resolve(__dirname, '..');
const SITE_DIR = path.join(WORKSPACE_DIR, 'site');


let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL  ${name}`);
    console.error(`           ${err?.stack || err}`);
  }
}

// Minimal pure-JS PNG decoder (supports 8-bit RGB/RGBA non-interlaced PNGs produced by Pillow)
function decodePngToRGBA(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(buf.subarray(0, 8).equals(sig), `Invalid PNG signature: ${filePath}`);

  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  while (pos < buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    const data = buf.subarray(pos + 8, pos + 8 + length);
    pos += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  assert.equal(bitDepth, 8, 'Expected 8-bit PNG');
  assert.ok(colorType === 2 || colorType === 6, `Unsupported PNG colorType: ${colorType}`);
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const recon = new Uint8Array(height * stride);

  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  let inPos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[inPos++];
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const xVal = raw[inPos++];
      const a = x >= bpp ? recon[rowOff + x - bpp] : 0;
      const b = y > 0 ? recon[prevOff + x] : 0;
      const c = y > 0 && x >= bpp ? recon[prevOff + x - bpp] : 0;
      let v;
      if (filter === 0) v = xVal;
      else if (filter === 1) v = (xVal + a) & 0xff;
      else if (filter === 2) v = (xVal + b) & 0xff;
      else if (filter === 3) v = (xVal + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) v = (xVal + paeth(a, b, c)) & 0xff;
      else throw new Error(`Unknown PNG filter ${filter}`);
      recon[rowOff + x] = v;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++) {
    rgba[i * 4] = recon[j++];
    rgba[i * 4 + 1] = recon[j++];
    rgba[i * 4 + 2] = recon[j++];
    rgba[i * 4 + 3] = bpp === 4 ? recon[j++] : 255;
  }
  return { width, height, rgba };
}

console.log('\n🧪 GridWallVTT Automated Verification Suite\n');

await test('Map images use the actual encoder, signature and byte size', () => {
  const png = fs.readFileSync(path.join(SITE_DIR, 'samples/dungeon_bw.png'));
  const prefix = 'data:image/png;base64,';
  const picture = readCanvasImage(prefix + png.toString('base64'));
  assert.equal(picture.mime, 'image/png');
  assert.equal(picture.extension, 'png');
  assert.equal(picture.bytes, png.length);
  const webp = 'UklGRhoAAABXRUJQVlA4TA4AAAAvAAAAAAcQEf0PRET/Aw==';
  const result = readCanvasImage('data:image/webp;base64,' + webp);
  assert.equal(result.label, 'WebP');
  assert.equal(result.extension, 'webp');
  assert.equal(result.bytes, Buffer.from(webp, 'base64').length);
  for (const bad of ['data:,', 'data:image/jpeg;base64,/9j/', prefix + 'AAA=', prefix + webp,
    'data:image/webp;base64,' + png.toString('base64')]) {
    assert.throws(() => readCanvasImage(bad));
  }
});

await test('Reuse only unmodified, matching static PNGs without extra data', () => {
  const png = fs.readFileSync(path.join(SITE_DIR, 'samples/dungeon_bw.png'));
  assert.ok(reusablePng(png, 980, 700));
  assert.equal(reusablePng(png, 700, 980), false);
  assert.equal(reusablePng(png.subarray(0, -1), 980, 700), false);
  assert.equal(reusablePng(Buffer.concat([png, Buffer.from('extra')]), 980, 700), false);
  const damaged = Buffer.from(png);
  damaged[62] ^= 1;
  assert.equal(reusablePng(damaged, 980, 700), false);
  const hugeChunk = Buffer.from(png);
  hugeChunk.writeUInt32BE(0xffffffff, 33);
  assert.equal(reusablePng(hugeChunk, 980, 700), false);
  // A valid ancillary tEXt chunk must still go through the canvas.
  const text = Buffer.from('0000000974455874696e666f00746573743d7869c5', 'hex');
  const extra = Buffer.concat([png.subarray(0, 33), text, png.subarray(33)]);
  assert.equal(reusablePng(extra, 980, 700), false);
});

await test('Foundry ZIP pairs a map with its scene and rejects mismatched paths', async () => {
  const png = fs.readFileSync(path.join(SITE_DIR, 'samples/dungeon_bw.png'));
  const name = 'sunken-crypt.png';
  const scene = exportFoundryScene({ name: 'Sunken Crypt', imageFileName: name, mapWidth: 980, mapHeight: 700 });
  const image = buildMapZip(name, png);
  const pair = buildMapZip(name, png, scene);
  assert.equal(pair.type, 'application/zip');
  assert.ok(pair.size > image.size && image.size > png.length);
  const data = Buffer.from(await pair.arrayBuffer());
  assert.equal(data.readUInt32LE(0), 0x04034b50);
  assert.equal(data.readUInt32LE(data.length - 22), 0x06054b50);
  assert.equal(data.readUInt16LE(data.length - 12), 2);
  assert.ok(data.includes(png));
  assert.ok(data.includes('sunken-crypt-foundry-v13.json'));
  assert.ok(data.includes(JSON.stringify(scene, null, 2)));
  assert.throws(() => buildMapZip('another.png', png, scene));
  assert.throws(() => buildMapZip('../bad.png', png));
  assert.throws(() => buildMapZip('a/b.png', png));
  assert.throws(() => buildMapZip('empty.png', new Uint8Array()));
});

// ----------------------------------------------------------------------------
// 1. Sub-Pixel 2-Point Grid Resampler (Math + Pixel-Level Drift Removal)
// ----------------------------------------------------------------------------
await test('1. Sub-Pixel 2-Point Grid Resampler eliminates 71.3px fractional drift', () => {
  const cal = SAMPLES.tavern.defaultCalibration;
  const plan = computeGridResamplePlan({
    srcWidth: SAMPLES.tavern.width,
    srcHeight: SAMPLES.tavern.height,
    x1: cal.x1,
    y1: cal.y1,
    x2: cal.x2,
    y2: cal.y2,
    cols: cal.cols,
    rows: cal.rows,
    targetPpg: 70,
    lockSquare: true,
    cropToWholeCells: true,
  });

  assert.ok(Math.abs(plan.srcCellW - 71.3) < 0.05, `Expected ~71.3px cell, got ${plan.srcCellW}`);
  assert.ok(Math.abs(plan.originX - 13.4) < 0.1, `Expected originX ~13.4, got ${plan.originX}`);
  assert.ok(Math.abs(plan.originY - 9.7) < 0.1, `Expected originY ~9.7, got ${plan.originY}`);
  assert.equal(plan.gridCols, 16);
  assert.equal(plan.gridRows, 12);
  assert.equal(plan.outWidth, 16 * 70);
  assert.equal(plan.outHeight, 12 * 70);
  assert.equal(plan.residualDriftPx, 0);
  assert.ok(plan.driftPer20CellsPx > 24, 'Should report >24px drift over 20 cells');

  // Pixel-level bilinear resampling proof on synthetic 71.3px drifted vertical gridlines
  const sw = 600;
  const sh = 160;
  const src = new Uint8ClampedArray(sw * sh * 4);
  src.fill(255);
  const ox = 13.4;
  const cell = 71.3;
  for (let k = 0; k <= 8; k++) {
    const gx = Math.round(ox + k * cell);
    if (gx >= 0 && gx < sw) {
      for (let y = 0; y < sh; y++) {
        const idx = (y * sw + gx) * 4;
        src[idx] = 0;
        src[idx + 1] = 0;
        src[idx + 2] = 0;
      }
    }
  }

  const synthPlan = computeGridResamplePlan({
    srcWidth: sw,
    srcHeight: sh,
    x1: ox + 1 * cell,
    y1: 10,
    x2: ox + 6 * cell,
    y2: 10 + 2 * cell,
    cols: 5,
    rows: 2,
    targetPpg: 70,
    lockSquare: true,
    cropToWholeCells: true,
  });
  const resampled = resampleImageRGBA(src, sw, sh, synthPlan);
  assert.equal(resampled.width, synthPlan.gridCols * 70);

  // Verify dark gridlines land within <= 1px of exact multiples of 70px across the entire width!
  for (let k = 1; k < synthPlan.gridCols; k++) {
    const expectedX = k * 70;
    let minLum = 255;
    for (let dx = -1; dx <= 1; dx++) {
      const idx = (35 * resampled.width + (expectedX + dx)) * 4;
      minLum = Math.min(minLum, resampled.rgba[idx]);
    }
    assert.ok(
      minLum < 170,
      `Resampled gridline #${k} missed exact x=${expectedX}px (minLum=${minLum})`
    );
  }

  // Geometry remap check
  const remapped = transformGeometryToPlan(
    {
      walls: [
        {
          id: 'w1',
          a: { x: ox + 2 * cell, y: 10 + 1 * cell },
          b: { x: ox + 4 * cell, y: 10 + 1 * cell },
          type: 'wall',
        },
      ],
      lights: [{ id: 'l1', x: ox + 3 * cell, y: 10 + 1 * cell, rangePx: cell * 3 }],
    },
    synthPlan
  );
  assert.ok(Math.abs(remapped.walls[0].a.x - 140) < 0.2);
  assert.ok(Math.abs(remapped.walls[0].b.x - 280) < 0.2);
  assert.ok(Math.abs(remapped.lights[0].x - 210) < 0.2);
});

// ----------------------------------------------------------------------------
// 2. Douglas-Peucker Polyline Simplification
// ----------------------------------------------------------------------------
await test('2. Douglas-Peucker reduces jagged staircase room contour by >90%', () => {
  // Build a closed 100x100 square with 120 noisy staircase points along the 4 sides
  const pts = [];
  for (let i = 0; i < 30; i++) pts.push({ x: i * 10, y: (i % 2) * 1.4 });
  for (let i = 0; i < 30; i++) pts.push({ x: 300 + (i % 2) * 1.4, y: i * 10 });
  for (let i = 0; i < 30; i++) pts.push({ x: 300 - i * 10, y: 300 + (i % 2) * 1.4 });
  for (let i = 0; i < 30; i++) pts.push({ x: (i % 2) * 1.4, y: 300 - i * 10 });
  pts.push({ x: pts[0].x, y: pts[0].y });

  const simplified = douglasPeucker(pts, 4.0);
  const reduction = ((pts.length - simplified.length) / pts.length) * 100;
  assert.ok(simplified.length <= 6, `Expected <=6 vertices for square, got ${simplified.length}`);
  assert.ok(reduction > 90, `Expected >90% reduction, got ${reduction.toFixed(1)}%`);
});

// ----------------------------------------------------------------------------
// 3. 1-Click Auto-Wall Detection on REAL Demo Dungeon PNG Pixel Data
// ----------------------------------------------------------------------------
let detectedDungeonWalls = [];

await test('3. Auto-Wall detects real walls & pillars on dungeon_bw.png pixel data with high DP reduction', () => {
  const dungeonPng = path.join(SITE_DIR, 'samples', 'dungeon_bw.png');
  const { width, height, rgba } = decodePngToRGBA(dungeonPng);
  assert.equal(width, 980);
  assert.equal(height, 700);

  const result = autoDetectWallsFromRGBA(rgba, width, height);

  detectedDungeonWalls = result.walls;

  assert.equal(result.borderStyle, 'dark-stone-carved');
  assert.ok(
    result.contourCount >= 3,
    `Expected >=3 contours (outer room network + 2 stone pillars), got ${result.contourCount}`
  );
  assert.ok(
    result.walls.length >= 24 && result.walls.length <= 60,
    `Expected 24..60 simplified dungeon walls, got ${result.walls.length}`
  );
  assert.ok(
    result.reductionPercent >= 85,
    `Expected >=85% Douglas-Peucker vertex reduction, got ${result.reductionPercent}%`
  );

  // Functional proof: auto-detected dungeon walls MUST block line-of-sight through solid rock
  // between Entrance Hall (2.5, 2.5) and South-East Ritual Sanctum (10.5, 7.5),
  // AND between west/east sides of Central Pillar #1 (6.5, 2.5),
  // while keeping visibility OPEN within the open Central Grand Chamber floor!
  const entranceHall = { x: 2.5 * 70, y: 2.5 * 70 };
  const ritualSanctum = { x: 10.5 * 70, y: 7.5 * 70 };
  const centralNorth = { x: 7.5 * 70, y: 2.5 * 70 };
  const centralSouth = { x: 7.5 * 70, y: 4.2 * 70 };
  const leftOfPillar1 = { x: 5.5 * 70, y: 2.5 * 70 };
  const rightOfPillar1 = { x: 7.5 * 70, y: 2.5 * 70 };

  assert.equal(
    isPointVisible(entranceHall, ritualSanctum, result.walls),
    false,
    'Solid dungeon rock between Entrance Hall and Ritual Sanctum must block sight'
  );
  assert.equal(
    isPointVisible(leftOfPillar1, rightOfPillar1, result.walls),
    false,
    'Detected stone pillar inside Central Chamber must block sight'
  );
  assert.equal(
    isPointVisible(centralNorth, centralSouth, result.walls),
    true,
    'Open floor inside Central Chamber must have clear line of sight'
  );
});

// ----------------------------------------------------------------------------
// 4. Smart Color-Flood Room Wall Tracer on REAL Full-Color Tavern PNG Pixel Data
// ----------------------------------------------------------------------------
await test('4. Smart Color-Flood Room Tracer extracts clean rooms on full-color tavern_drift_71_3.png', () => {
  const tavernPng = path.join(SITE_DIR, 'samples', 'tavern_drift_71_3.png');
  const { width, height, rgba } = decodePngToRGBA(tavernPng);
  const ox = 13.4;
  const oy = 9.7;
  const cell = 71.3;

  // Seed inside Slate Cellar (NE room, cols 10..15, rows 1..6)
  const cellar = floodFillRoomWalls(rgba, width, height, ox + 12.2 * cell, oy + 3.5 * cell, {
    colorTolerance: 36,
    simplifyEpsilon: 6.0,
    closeRadius: 2,
    sampleStep: 2,
  });

  assert.ok(
    cellar.walls.length >= 4 && cellar.walls.length <= 24,
    `Expected 4..24 perimeter walls for Tavern Cellar room, got ${cellar.walls.length}`
  );
  assert.ok(
    cellar.reductionPercent >= 80,
    `Expected >=80% vertex reduction on flooded room, got ${cellar.reductionPercent}%`
  );
});

// ----------------------------------------------------------------------------
// 5. Live 2D-Raycast Fog-of-War Visibility & Portal Semantics
// ----------------------------------------------------------------------------
await test('5. 2D-Raycast blocks solid walls & closed doors, passes open doors & windows, zero wall leak', () => {
  const testWalls = [
    // Full vertical solid wall at x=200 (y: 0..400)
    { id: 'solid', a: { x: 200, y: 0 }, b: { x: 200, y: 400 }, type: 'wall', doorState: 'closed' },
    // Closed door on north wall at y=100 (x: 0..200)
    { id: 'doorClosed', a: { x: 0, y: 100 }, b: { x: 200, y: 100 }, type: 'door', doorState: 'closed' },
    // Open door on south wall at y=300 (x: 0..200)
    { id: 'doorOpen', a: { x: 0, y: 300 }, b: { x: 200, y: 300 }, type: 'door', doorState: 'open' },
    // Glass window on west wall at x=80 (y: 100..300)
    { id: 'win', a: { x: 80, y: 100 }, b: { x: 80, y: 300 }, type: 'window', doorState: 'closed' },
  ];

  const torch = { x: 140, y: 200 };

  assert.equal(isPointVisible(torch, { x: 180, y: 200 }, testWalls), true, 'Same side visible');
  assert.equal(isPointVisible(torch, { x: 260, y: 200 }, testWalls), false, 'Behind solid wall blocked');
  assert.equal(isPointVisible(torch, { x: 140, y: 50 }, testWalls), false, 'Behind closed door blocked');
  assert.equal(isPointVisible(torch, { x: 140, y: 360 }, testWalls), true, 'Through open door visible');
  assert.equal(isPointVisible(torch, { x: 30, y: 200 }, testWalls), true, 'Through glass window visible');

  // Verify visibility polygon NEVER penetrates behind solid wall (x=200) or closed door (y=100)
  const poly = computeVisibilityPolygon(torch, testWalls, {
    radius: 300,
    circleSteps: 64,
    bounds: { width: 400, height: 400 },
  });
  assert.ok(poly.length >= 16, 'Visibility polygon should have sufficient rays');
  for (const pt of poly) {
    assert.ok(pt.x <= 200.5, `Visibility ray leaked past solid wall at x=200 (got x=${pt.x})`);
    assert.ok(pt.y >= 99.5, `Visibility ray leaked past closed door at y=100 (got y=${pt.y})`);
  }
});

// ----------------------------------------------------------------------------
// 6. Norm-Compliant `.dd2vtt` & Foundry VTT v12/v13 Scene JSON Export
// ----------------------------------------------------------------------------
await test('6. Norm-compliant .dd2vtt (0.3) and Foundry VTT v12/v13 Scene JSON schemas', () => {
  const sampleWalls = [
    { id: 'w1', a: { x: 70, y: 70 }, b: { x: 210, y: 70 }, type: 'wall', doorState: 'closed' },
    { id: 'w2', a: { x: 210, y: 70 }, b: { x: 210, y: 210 }, type: 'wall', doorState: 'closed' },
    { id: 'd1', a: { x: 210, y: 210 }, b: { x: 280, y: 210 }, type: 'door', doorState: 'closed' },
    { id: 'd2', a: { x: 280, y: 210 }, b: { x: 350, y: 210 }, type: 'door', doorState: 'open' },
    { id: 'g1', a: { x: 70, y: 70 }, b: { x: 70, y: 140 }, type: 'window', doorState: 'closed' },
  ];
  const sampleLights = [{ id: 'l1', x: 140, y: 140, rangePx: 280, color: '#ffc87a' }];

  const dd = exportDD2VTT({
    imageBase64: 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA4AAAAvAAAAAAcQEf0PRET/Aw==',
    mapWidth: 980,
    mapHeight: 700,
    ppg: 70,
    walls: sampleWalls,
    lights: sampleLights,
  });

  assert.equal(dd.format, 0.3);
  assert.deepEqual(dd.resolution.map_origin, { x: 0, y: 0 });
  assert.deepEqual(dd.resolution.map_size, { x: 14, y: 10 });
  assert.equal(dd.resolution.pixels_per_grid, 70);
  // Two connected solid walls chain into 1 polyline of 3 grid-unit points!
  assert.equal(dd.line_of_sight.length, 1);
  assert.equal(dd.line_of_sight[0].length, 3);
  assert.deepEqual(dd.line_of_sight[0][0], { x: 1, y: 1 });
  assert.deepEqual(dd.line_of_sight[0][1], { x: 3, y: 1 });
  assert.deepEqual(dd.line_of_sight[0][2], { x: 3, y: 3 });
  // Portals: closed door (closed=true), open door (closed=false), window (closed=false)
  assert.equal(dd.portals.length, 3);
  assert.equal(dd.portals[0].closed, true);
  assert.equal(dd.portals[1].closed, false);
  assert.equal(dd.portals[2].closed, false);
  assert.equal(dd.portals[0].bounds.length, 2);
  // Lights in grid coordinates
  assert.equal(dd.lights.length, 1);
  assert.deepEqual(dd.lights[0].position, { x: 2, y: 2 });
  assert.equal(dd.lights[0].range, 4);
  // Raw Base64 without data URL prefix
  assert.ok(!dd.image.startsWith('data:'), '.dd2vtt image must be raw base64 without data: prefix');
  assert.ok(dd.image.startsWith('UklGR'), 'Expected WebP base64 header');

  // Foundry v12/v13 Scene JSON
  const fvtt = exportFoundryScene({
    name: 'Sunken Crypt',
    imageFileName: 'sunken-crypt.webp',
    mapWidth: 980,
    mapHeight: 700,
    ppg: 70,
    walls: sampleWalls,
    lights: sampleLights,
  });

  assert.equal(fvtt.width, 980);
  assert.equal(fvtt.height, 700);
  assert.equal(fvtt.background.src, 'sunken-crypt.webp');
  assert.equal(fvtt.grid.type, 1);
  assert.equal(fvtt.grid.size, 70);
  assert.equal(fvtt.grid.distance, 5);
  assert.equal(fvtt.grid.units, 'ft');
  assert.equal(fvtt.tokenVision, true);
  assert.equal(fvtt.fog.exploration, true);
  assert.equal(fvtt.walls.length, 5);
  // Wall
  assert.deepEqual(fvtt.walls[0].c, [70, 70, 210, 70]);
  assert.equal(fvtt.walls[0].door, 0);
  assert.equal(fvtt.walls[0].sight, 20);
  // Closed door
  assert.equal(fvtt.walls[2].door, 1);
  assert.equal(fvtt.walls[2].ds, 0);
  // Open door
  assert.equal(fvtt.walls[3].door, 1);
  assert.equal(fvtt.walls[3].ds, 1);
  // Window (blocks move, lets sight & light pass)
  assert.equal(fvtt.walls[4].door, 0);
  assert.equal(fvtt.walls[4].move, 20);
  assert.equal(fvtt.walls[4].sight, 0);
  assert.equal(fvtt.walls[4].light, 0);
  // Lights
  assert.equal(fvtt.lights.length, 1);
  assert.equal(fvtt.lights[0].x, 140);
  assert.equal(fvtt.lights[0].config.dim, 20); // 4 squares * 5ft
  assert.equal(fvtt.lights[0].config.bright, 10);
});

// ----------------------------------------------------------------------------
// 7. Free-Tier Limit Gate
// ----------------------------------------------------------------------------
await test('7. Free-Tier Limit Gate enforces 20x20 / 40-wall & Pro features cleanly', () => {
  assert.equal(FREE_LIMITS.maxCols, 20);
  assert.equal(FREE_LIMITS.maxRows, 20);
  assert.equal(FREE_LIMITS.maxWalls, 40);

  // Within free limits
  assert.equal(
    evaluateTierGate({ gridCols: 20, gridRows: 20, wallCount: 40, exportFormat: 'dd2vtt', isPro: false }).allowed,
    true
  );
  // Exceeds grid limit
  assert.equal(
    evaluateTierGate({ gridCols: 21, gridRows: 15, wallCount: 10, exportFormat: 'dd2vtt', isPro: false }).allowed,
    false
  );
  // Exceeds wall limit
  assert.equal(
    evaluateTierGate({ gridCols: 14, gridRows: 10, wallCount: 41, exportFormat: 'dd2vtt', isPro: false }).allowed,
    false
  );
  // Foundry v12/v13 requires Pro
  assert.equal(
    evaluateTierGate({ gridCols: 14, gridRows: 10, wallCount: 10, exportFormat: 'foundry', isPro: false }).allowed,
    false
  );
  // Batch > 1 requires Pro
  assert.equal(
    evaluateTierGate({ gridCols: 14, gridRows: 10, wallCount: 10, batchCount: 3, isPro: false }).allowed,
    false
  );
  // Pro unlocks everything
  assert.equal(
    evaluateTierGate({
      gridCols: 80,
      gridRows: 60,
      wallCount: 950,
      exportFormat: 'foundry',
      batchCount: 12,
      isPro: true,
    }).allowed,
    true
  );
});

// ----------------------------------------------------------------------------
// 8. Offline WebCrypto Ed25519 License Verification (Accept & Reject)
// ----------------------------------------------------------------------------
await test('8. Offline WebCrypto Ed25519 License Verification accepts genuine key & rejects tampered/forged keys', async () => {
  const tmp=temporaryLicenses();
  const kp={demoLicenseKey:tmp.fixture('GWPRO',{p:'GWPRO',t:'PRO',i:'fixture',v:1})};
  const verifyFixture=key=>verifyProLicenseKey(key,tmp.derUrl);
  assert.equal((await verifyProLicenseKey(kp.demoLicenseKey,PRO_PUBLIC_KEY_SPKI_B64URL)).valid,false);
  const validRes = await verifyFixture(kp.demoLicenseKey);
  assert.equal(validRes.valid, true, `Expected valid demo key, got error: ${validRes.error}`);
  assert.equal(validRes.payload.p, 'GWPRO');
  assert.equal(validRes.payload.t, 'PRO');

  // Tampered payload (flip one character) must be rejected
  const [prefixAndPayload, sig] = kp.demoLicenseKey.split('.');
  const body = prefixAndPayload.slice('GWPRO-'.length);
  const flippedChar = body[5] === 'A' ? 'B' : 'A';
  const tamperedPayloadKey = `GWPRO-${body.slice(0, 5)}${flippedChar}${body.slice(6)}.${sig}`;
  const badPayloadRes = await verifyFixture(tamperedPayloadKey);
  assert.equal(badPayloadRes.valid, false, 'Tampered payload must be rejected');

  // Tampered signature must be rejected
  const flippedSigChar = sig[4] === 'A' ? 'B' : 'A';
  const tamperedSigKey = `${prefixAndPayload}.${sig.slice(0, 4)}${flippedSigChar}${sig.slice(5)}`;
  const badSigRes = await verifyFixture(tamperedSigKey);
  assert.equal(badSigRes.valid, false, 'Tampered signature must be rejected');

  // Forged key signed with a rogue Ed25519 keypair must be rejected
  const rogue = crypto.generateKeyPairSync('ed25519');
  const forgedPayload = Buffer.from(JSON.stringify({ p: 'GWPRO', t: 'PRO', i: 'FORGED' })).toString('base64url');
  const forgedSig = crypto.sign(null, Buffer.from(forgedPayload, 'utf8'), rogue.privateKey).toString('base64url');
  const forgedRes = await verifyFixture(`GWPRO-${forgedPayload}.${forgedSig}`);
  assert.equal(forgedRes.valid, false, 'Key signed by rogue private key must be rejected');

  // Malformed prefix must be rejected
  const malformedRes = await verifyFixture('FAKE-12345.67890');
  assert.equal(malformedRes.valid, false);
});

// ----------------------------------------------------------------------------
// 9. Zero-CDN Local PDF Embedded-JPEG Extractor
// ----------------------------------------------------------------------------
await test('9. Local PDF Embedded-JPEG Extractor pulls battlemap JPEG streams offline', () => {
  // Construct a synthetic PDF wrapper containing a valid JPEG SOI + SOF0 (640x480) + SOS + EOI
  const header = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Subtype /Image /Filter /DCTDecode >>\nstream\n', 'ascii');
  const jpegHeader = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    // SOF0 marker with height=480 (0x01E0), width=640 (0x0280)
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x01, 0x01, 0x11, 0x00,
    // SOS marker
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  ]);
  const entropyBody = Buffer.alloc(5000, 0x42);
  const jpegEnd = Buffer.from([0xff, 0xd9]);
  const footer = Buffer.from('\nendstream\nendobj\n%%EOF\n', 'ascii');
  const fakePdf = Buffer.concat([header, jpegHeader, entropyBody, jpegEnd, footer]);

  const found = extractJpegsFromPdfBytes(fakePdf, 4096);
  assert.equal(found.length, 1);
  assert.equal(found[0].width, 640);
  assert.equal(found[0].height, 480);
  assert.equal(found[0].bytes[0], 0xff);
  assert.equal(found[0].bytes[1], 0xd8);
  assert.equal(found[0].bytes[found[0].bytes.length - 2], 0xff);
  assert.equal(found[0].bytes[found[0].bytes.length - 1], 0xd9);
});

// ----------------------------------------------------------------------------
// 10. Strict Zero-Upload CSP, Zero-CDN, Zero-fetch() & Anonymity Audit
// ----------------------------------------------------------------------------
await test('10. Strict Zero-Upload CSP, OG/Twitter share card, 0 CDNs, 0 fetch(), modern theme/dialog & zero PII in site/', () => {
  const html = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(SITE_DIR, 'styles.css'), 'utf8');
  const guideCss = fs.readFileSync(path.join(SITE_DIR, 'guide.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(SITE_DIR, 'app.js'), 'utf8');
  const coreJs = fs.readFileSync(path.join(SITE_DIR, 'core.js'), 'utf8');
  const samplesJs = fs.readFileSync(path.join(SITE_DIR, 'samples_bundle.js'), 'utf8');

  const ogCardPath = path.join(SITE_DIR, 'assets', 'og-card.png');
  assert.ok(fs.existsSync(ogCardPath), 'site/assets/og-card.png must exist for rich social shares');

  const htmlFiles = fs
    .readdirSync(SITE_DIR)
    .filter((f) => f.endsWith('.html'))
    .sort();
  assert.ok(htmlFiles.length >= 5, `Expected >=5 HTML pages in site/, got ${htmlFiles.length}`);

  const expectedOgImage = 'https://santoro-capital-ug.github.io/gridwallvtt/assets/og-card.png';
  const allSiteCode = [
    ['styles.css', css],
    ['guide.css', guideCss],
    ['app.js', appJs],
    ['core.js', coreJs],
    ['samples_bundle.js', samplesJs],
  ];

  for (const hfile of htmlFiles) {
    const src = fs.readFileSync(path.join(SITE_DIR, hfile), 'utf8');
    assert.ok(
      src.includes("default-src 'self' 'unsafe-inline' blob: data:; connect-src 'none';"),
      `${hfile} must enforce exact Zero-Upload CSP`
    );
    assert.ok(
      src.includes(`<meta property="og:image" content="${expectedOgImage}" />`),
      `${hfile} must include og:image pointing to og-card.png`
    );
    assert.ok(src.includes('<meta property="og:image:width" content="1280" />'), `${hfile} must set og:image:width=1280`);
    assert.ok(src.includes('<meta property="og:image:height" content="720" />'), `${hfile} must set og:image:height=720`);
    assert.ok(src.includes('<meta name="twitter:card" content="summary_large_image" />'), `${hfile} must set twitter:card=summary_large_image`);
    assert.ok(
      src.includes(`<meta name="twitter:image" content="${expectedOgImage}" />`),
      `${hfile} must include twitter:image pointing to og-card.png`
    );
    allSiteCode.push([hfile, src]);
  }

  // Modern theme & accessible <dialog closedby="any"> + Safari fallback
  assert.ok(html.includes('<meta name="color-scheme" content="light dark" />'));
  assert.ok(css.includes('color-scheme: light dark;'));
  assert.ok(html.includes('<dialog id="proDialog" closedby="any"'));
  assert.ok(appJs.includes('if (e.target === els.proDialog)'));

  for (const [fname, src] of allSiteCode) {
    assert.ok(!/\bfetch\s*\(/.test(src), `${fname} must contain ZERO fetch() calls`);
    assert.ok(!/\bXMLHttpRequest\b/.test(src), `${fname} must contain ZERO XMLHttpRequest`);
    assert.ok(!/\bWebSocket\b/.test(src), `${fname} must contain ZERO WebSocket`);
    assert.ok(!/\bsendBeacon\b/.test(src), `${fname} must contain ZERO sendBeacon`);
    assert.ok(
      !/(https?:\/\/)(cdn|unpkg|jsdelivr|fonts\.googleapis|fonts\.gstatic|cdnjs)/i.test(src),
      `${fname} must contain ZERO external CDNs`
    );
    assert.ok(
      !/(<script[^>]+src=["']https?:|<link[^>]+rel=["'](?:stylesheet|preload)["'][^>]+href=["']https?:|<link[^>]+href=["']https?:[^>]+rel=["'](?:stylesheet|preload)["'])/i.test(src),
      `${fname} must not load any external scripts or stylesheets`
    );
    assert.ok(!/privateKeyPkcs8/i.test(src), `${fname} must never expose private keys`);
    const forbiddenAuthorPattern = new RegExp(['\\/Us' + 'ers\\/', 'life' + 'And' + 'Death', 'andreas\\s*santoro', 'andreassantoro'].join('|'), 'i');
    assert.ok(!forbiddenAuthorPattern.test(src), `${fname} must strictly preserve anonymity`);
  }
});

console.log(`\n📊 Summary: ${passed} passed, ${failed} failed (Dungeon Auto-Wall produced ${detectedDungeonWalls.length} walls).\n`);

if (failed > 0) {
  process.exit(1);
}
