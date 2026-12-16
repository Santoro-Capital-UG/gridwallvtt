/**
 * GridWallVTT — Pure Zero-Dependency Core Engine (Browser & Node.js ES Module)
 * ---------------------------------------------------------------------------
 * 1. Sub-Pixel 2-Point Grid Resampler (computeGridResamplePlan + bilinear RGBA resampler)
 * 2. Douglas-Peucker Polyline Simplifier & Wall Vertex Snapper
 * 3. 1-Click Auto-Wall Contour Detector (for high-contrast B&W / Dungeon / PDF maps)
 * 4. Smart Color-Flood Room Wall Tracer (for full-color Patreon maps)
 * 5. Live  2D-Raycast Fog-of-War Visibility Engine
 * 6. Norm-Compliant `.dd2vtt` (Universal VTT 0.3) & Foundry VTT v12/v13 Scene JSON Exporters
 * 7. Free-Tier Limit Gate & Offline WebCrypto Ed25519 Pro License Verifier
 * 8. Zero-CDN Local PDF Embedded-JPEG Extractor
 */

export const FREE_LIMITS = Object.freeze({
  maxCols: 20,
  maxRows: 20,
  maxWalls: 40,
});

// Embedded Ed25519 SPKI Public Key (base64url). Private key is strictly offline & never shipped.
export const PRO_PUBLIC_KEY_SPKI_B64URL =
  'MCowBQYDK2VwAyEAZY3_bKGyeKbRTwjFFUbgVbllsk0gqU4UlJdue73hWjU';

// ============================================================================
// 1. SUB-PIXEL 2-POINT GRID RESAMPLER
// ============================================================================

/**
 * Computes an exact sub-pixel resampling plan from two user-selected grid intersections.
 * Eliminates fractional grid drift (e.g. 71.3 px/cell -> exact 70 / 100 / 140 px/cell).
 */
export function computeGridResamplePlan({
  srcWidth,
  srcHeight,
  x1,
  y1,
  x2,
  y2,
  cols,
  rows,
  targetPpg = 70,
  lockSquare = false,
  cropToWholeCells = true,
}) {
  const safeCols = Math.max(1, Number(cols) || 1);
  const safeRows = Math.max(1, Number(rows) || 1);
  const safeTarget = Math.max(16, Math.min(512, Math.round(Number(targetPpg) || 70)));

  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  if (dx < 4 || dy < 4) {
    throw new Error('Calibration points are too close. Span at least 1 full grid square.');
  }

  let srcCellW = dx / safeCols;
  let srcCellH = dy / safeRows;
  if (lockSquare) {
    const avg = (srcCellW + srcCellH) * 0.5;
    srcCellW = avg;
    srcCellH = avg;
  }

  const minX = Math.min(x1, x2);
  const minY = Math.min(y1, y2);

  // Exact sub-pixel fractional grid origin in [0, srcCell)
  const originX = ((minX % srcCellW) + srcCellW) % srcCellW;
  const originY = ((minY % srcCellH) + srcCellH) % srcCellH;

  const scaleX = safeTarget / srcCellW;
  const scaleY = safeTarget / srcCellH;

  let cropX = 0;
  let cropY = 0;
  let cropW = srcWidth;
  let cropH = srcHeight;
  let outWidth;
  let outHeight;
  let gridCols;
  let gridRows;
  let outOffsetX = 0;
  let outOffsetY = 0;

  if (cropToWholeCells) {
    gridCols = Math.max(1, Math.floor((srcWidth - originX + 1e-6) / srcCellW));
    gridRows = Math.max(1, Math.floor((srcHeight - originY + 1e-6) / srcCellH));
    cropX = originX;
    cropY = originY;
    cropW = gridCols * srcCellW;
    cropH = gridRows * srcCellH;
    outWidth = gridCols * safeTarget;
    outHeight = gridRows * safeTarget;
  } else {
    outWidth = Math.max(1, Math.round(srcWidth * scaleX));
    outHeight = Math.max(1, Math.round(srcHeight * scaleY));
    gridCols = Math.max(1, Math.round(outWidth / safeTarget));
    gridRows = Math.max(1, Math.round(outHeight / safeTarget));
    outOffsetX = originX * scaleX;
    outOffsetY = originY * scaleY;
  }

  // Drift over 20 cells before resampling (both irreducible fractional drift & drift vs target PPG)
  const nearestIntCell = Math.round(srcCellW);
  const fractionalDriftPer20CellsPx = Math.abs(srcCellW - nearestIntCell) * 20;
  const driftVsTargetPer20CellsPx = Math.abs(srcCellW - safeTarget) * 20;
  const driftPer20CellsPx = Math.max(fractionalDriftPer20CellsPx, driftVsTargetPer20CellsPx);

  return {
    srcWidth,
    srcHeight,
    srcCellW,
    srcCellH,
    originX,
    originY,
    targetPpg: safeTarget,
    scaleX,
    scaleY,
    cropToWholeCells,
    cropX,
    cropY,
    cropW,
    cropH,
    outWidth,
    outHeight,
    gridCols,
    gridRows,
    outOffsetX,
    outOffsetY,
    fractionalDriftPer20CellsPx,
    driftVsTargetPer20CellsPx,
    driftPer20CellsPx,
    residualDriftPx: cropToWholeCells ? 0 : Math.abs(outWidth / scaleX - srcWidth),
  };
}

/**
 * Pure-JS Bilinear RGBA Resampler following a GridResamplePlan.
 * Used for deterministic headless/Node verification and non-DOM processing.
 */
export function resampleImageRGBA(srcRgba, srcW, srcH, plan) {
  const outW = plan.outWidth;
  const outH = plan.outHeight;
  const dst = new Uint8ClampedArray(outW * outH * 4);

  const stepX = plan.cropW / outW;
  const stepY = plan.cropH / outH;

  for (let y = 0; y < outH; y++) {
    const sy = plan.cropY + (y + 0.5) * stepY - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    const row0 = y0 * srcW * 4;
    const row1 = y1 * srcW * 4;

    for (let x = 0; x < outW; x++) {
      const sx = plan.cropX + (x + 0.5) * stepX - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const i00 = row0 + x0 * 4;
      const i10 = row0 + x1 * 4;
      const i01 = row1 + x0 * 4;
      const i11 = row1 + x1 * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const di = (y * outW + x) * 4;
      dst[di] = Math.round(srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11);
      dst[di + 1] = Math.round(srcRgba[i00 + 1] * w00 + srcRgba[i10 + 1] * w10 + srcRgba[i01 + 1] * w01 + srcRgba[i11 + 1] * w11);
      dst[di + 2] = Math.round(srcRgba[i00 + 2] * w00 + srcRgba[i10 + 2] * w10 + srcRgba[i01 + 2] * w01 + srcRgba[i11 + 2] * w11);
      dst[di + 3] = Math.round(srcRgba[i00 + 3] * w00 + srcRgba[i10 + 3] * w10 + srcRgba[i01 + 3] * w01 + srcRgba[i11 + 3] * w11);
    }
  }

  return { rgba: dst, width: outW, height: outH };
}

/**
 * Remaps wall, portal, and light coordinates into the resampled coordinate space.
 */
export function transformGeometryToPlan({ walls = [], lights = [] }, plan) {
  const mapPt = (pt) => ({
    x: roundCoord((pt.x - plan.cropX) * (plan.outWidth / plan.cropW)),
    y: roundCoord((pt.y - plan.cropY) * (plan.outHeight / plan.cropH)),
  });

  const nextWalls = walls
    .map((w) => ({
      ...w,
      a: mapPt(w.a),
      b: mapPt(w.b),
    }))
    .filter((w) => {
      const inBounds = (p) =>
        p.x >= -2 && p.x <= plan.outWidth + 2 && p.y >= -2 && p.y <= plan.outHeight + 2;
      return (inBounds(w.a) || inBounds(w.b)) && hypot(w.b.x - w.a.x, w.b.y - w.a.y) >= 2;
    });

  const avgScale = 0.5 * (plan.outWidth / plan.cropW + plan.outHeight / plan.cropH);
  const nextLights = lights
    .map((l) => {
      const p = mapPt(l);
      return {
        ...l,
        x: p.x,
        y: p.y,
        rangePx: Math.max(16, Math.round((l.rangePx || plan.targetPpg * 4) * avgScale)),
      };
    })
    .filter((l) => l.x >= 0 && l.x <= plan.outWidth && l.y >= 0 && l.y <= plan.outHeight);

  return { walls: nextWalls, lights: nextLights };
}

// ============================================================================
// 2. DOUGLAS-PEUCKER SIMPLIFICATION & WALL GEOMETRY CLEANUP
// ============================================================================

export function perpendicularDistance(pt, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) {
    return hypot(pt.x - a.x, pt.y - a.y);
  }
  const num = Math.abs(dy * pt.x - dx * pt.y + b.x * a.y - b.y * a.x);
  return num / Math.sqrt(lenSq);
}

/**
 * Exact Ramer-Douglas-Peucker polyline simplification.
 * Handles both open polylines and closed loops (when first ≈ last point).
 */
export function douglasPeucker(points, epsilon = 4.0) {
  if (!Array.isArray(points) || points.length <= 2) {
    return points ? points.slice() : [];
  }
  const eps = Math.max(0.1, Number(epsilon) || 1.0);

  const first = points[0];
  const last = points[points.length - 1];
  const isClosed =
    points.length >= 4 && hypot(first.x - last.x, first.y - last.y) < 1e-4;

  if (isClosed) {
    // Split closed ring at vertex farthest from points[0] to prevent chord collapse
    let splitIdx = 1;
    let maxDistSq = -1;
    for (let i = 1; i < points.length - 1; i++) {
      const dSq = (points[i].x - first.x) ** 2 + (points[i].y - first.y) ** 2;
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        splitIdx = i;
      }
    }
    const part1 = rdpOpen(points.slice(0, splitIdx + 1), eps);
    const part2 = rdpOpen(points.slice(splitIdx), eps);
    let combined = part1.slice(0, -1).concat(part2);

    // Also test if the seam vertex at index 0 is redundant on a straight wall edge
    if (combined.length >= 5) {
      const prev = combined[combined.length - 2];
      const curr = combined[0];
      const next = combined[1];
      if (perpendicularDistance(curr, prev, next) <= eps) {
        combined = combined.slice(1, -1);
        combined.push(combined[0]);
      }
    }
    return combined;
  }

  return rdpOpen(points, eps);
}

function rdpOpen(points, epsilon) {
  if (points.length <= 2) return points.slice();
  let maxDist = -1;
  let maxIdx = 0;
  const start = points[0];
  const end = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i], start, end);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpOpen(points.slice(0, maxIdx + 1), epsilon);
    const right = rdpOpen(points.slice(maxIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [start, end];
}

/**
 * Snaps nearby wall endpoints together to seal micro-cracks against VTT light leaks,
 * and filters out degenerate segments shorter than minLength.
 */
export function snapAndCleanWalls(walls, { snapRadius = 3.5, minLength = 6.0 } = {}) {
  const anchors = [];
  const snapPt = (p) => {
    for (let i = 0; i < anchors.length; i++) {
      if (hypot(anchors[i].x - p.x, anchors[i].y - p.y) <= snapRadius) {
        return { x: anchors[i].x, y: anchors[i].y };
      }
    }
    const clean = { x: roundCoord(p.x), y: roundCoord(p.y) };
    anchors.push(clean);
    return clean;
  };

  const cleaned = [];
  const seenKeys = new Set();
  for (const w of walls) {
    const a = snapPt(w.a);
    const b = snapPt(w.b);
    if (hypot(b.x - a.x, b.y - a.y) < minLength) continue;
    const k1 = `${a.x},${a.y}|${b.x},${b.y}`;
    const k2 = `${b.x},${b.y}|${a.x},${a.y}`;
    if (seenKeys.has(k1) || seenKeys.has(k2)) continue;
    seenKeys.add(k1);
    cleaned.push({
      id: w.id || `w_${cleaned.length + 1}`,
      a,
      b,
      type: w.type || 'wall',
      doorState: w.doorState || 'closed',
    });
  }
  return cleaned;
}

// ============================================================================
// 3. MARCHING SQUARES + MORPHOLOGY + 1-CLICK AUTO-WALL DETECTOR
// ============================================================================

/**
 * Computes Sobel edge magnitude on a grayscale luminance buffer (0..255).
 */
export function computeSobelMagnitude(gray, width, height) {
  const mag = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    const ym = (y - 1) * width;
    const y0 = y * width;
    const yp = (y + 1) * width;
    for (let x = 1; x < width - 1; x++) {
      const gx =
        -gray[ym + x - 1] +
        gray[ym + x + 1] -
        2 * gray[y0 + x - 1] +
        2 * gray[y0 + x + 1] -
        gray[yp + x - 1] +
        gray[yp + x + 1];
      const gy =
        -gray[ym + x - 1] -
        2 * gray[ym + x] -
        gray[ym + x + 1] +
        gray[yp + x - 1] +
        2 * gray[yp + x] +
        gray[yp + x + 1];
      const val = Math.min(255, Math.round(Math.sqrt(gx * gx + gy * gy) * 0.25));
      mag[y0 + x] = val;
    }
  }
  return mag;
}

function morphErode(mask, w, h, radius = 1) {
  if (radius <= 0) return mask.slice();
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let keep = 1;
      for (let dy = -radius; dy <= radius && keep; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        const row = ny * w;
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          if (mask[row + nx] === 0) {
            keep = 0;
            break;
          }
        }
      }
      out[y * w + x] = keep;
    }
  }
  return out;
}

function morphDilate(mask, w, h, radius = 1) {
  if (radius <= 0) return mask.slice();
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hit = 0;
      for (let dy = -radius; dy <= radius && !hit; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        const row = ny * w;
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          if (mask[row + nx] === 1) {
            hit = 1;
            break;
          }
        }
      }
      out[y * w + x] = hit;
    }
  }
  return out;
}

/**
 * Exact Marching Squares contour extraction on a binary mask (0 or 1).
 * Pads the outer border with `borderPadValue` (0 or 1) so contours stay cleanly inside the map.
 * Returns array of ordered polylines in full image pixel coordinates.
 */
export function extractMarchingSquaresContours(mask, gw, gh, step = 1, borderPadValue = 0) {
  const pw = gw + 2;
  const ph = gh + 2;
  const padded = new Uint8Array(pw * ph);
  if (borderPadValue) padded.fill(1);
  for (let y = 0; y < gh; y++) {
    const srcRow = y * gw;
    const dstRow = (y + 1) * pw + 1;
    for (let x = 0; x < gw; x++) {
      padded[dstRow + x] = mask[srcRow + x];
    }
  }

  // Directed segments with `1` always on the LEFT in screen coords (x->right, y->down)
  // Coordinates are stored in doubled integer units (u = 2*x, v = 2*y) for exact hash stitching.
  const nextMap = new Map(); // key "u,v" -> array of [endKey, u2, v2]

  const addEdge = (u1, v1, u2, v2) => {
    const k1 = `${u1},${v1}`;
    let list = nextMap.get(k1);
    if (!list) {
      list = [];
      nextMap.set(k1, list);
    }
    list.push({ key: `${u2},${v2}`, u: u2, v: v2, used: false });
  };

  for (let y = 0; y < ph - 1; y++) {
    const r0 = y * pw;
    const r1 = (y + 1) * pw;
    for (let x = 0; x < pw - 1; x++) {
      const idx =
        (padded[r0 + x] << 3) |
        (padded[r0 + x + 1] << 2) |
        (padded[r1 + x + 1] << 1) |
        padded[r1 + x];
      if (idx === 0 || idx === 15) continue;

      // Edge midpoints in doubled coords (subtracting 1-cell padding offset -> 2*(x-1))
      const tu = 2 * x - 1;
      const tv = 2 * y - 2;
      const ru = 2 * x;
      const rv = 2 * y - 1;
      const bu = 2 * x - 1;
      const bv = 2 * y;
      const lu = 2 * x - 2;
      const lv = 2 * y - 1;

      switch (idx) {
        case 1:  addEdge(bu, bv, lu, lv); break;
        case 2:  addEdge(ru, rv, bu, bv); break;
        case 3:  addEdge(ru, rv, lu, lv); break;
        case 4:  addEdge(tu, tv, ru, rv); break;
        case 5:  addEdge(tu, tv, ru, rv); addEdge(bu, bv, lu, lv); break;
        case 6:  addEdge(tu, tv, bu, bv); break;
        case 7:  addEdge(tu, tv, lu, lv); break;
        case 8:  addEdge(lu, lv, tu, tv); break;
        case 9:  addEdge(bu, bv, tu, tv); break;
        case 10: addEdge(lu, lv, tu, tv); addEdge(ru, rv, bu, bv); break;
        case 11: addEdge(ru, rv, tu, tv); break;
        case 12: addEdge(lu, lv, ru, rv); break;
        case 13: addEdge(bu, bv, ru, rv); break;
        case 14: addEdge(lu, lv, bu, bv); break;
      }
    }
  }

  // Stitch directed edges into closed/open polylines
  const contours = [];
  const halfStep = step * 0.5;

  for (const [startKey, edges] of nextMap.entries()) {
    for (const firstEdge of edges) {
      if (firstEdge.used) continue;
      firstEdge.used = true;

      const [su, sv] = startKey.split(',').map(Number);
      const pts = [
        { x: su * halfStep, y: sv * halfStep },
        { x: firstEdge.u * halfStep, y: firstEdge.v * halfStep },
      ];

      let currKey = firstEdge.key;
      let guard = 0;
      const maxSteps = pw * ph * 4;
      while (currKey !== startKey && guard++ < maxSteps) {
        const candidates = nextMap.get(currKey);
        if (!candidates) break;
        const nextEdge = candidates.find((e) => !e.used);
        if (!nextEdge) break;
        nextEdge.used = true;
        pts.push({ x: nextEdge.u * halfStep, y: nextEdge.v * halfStep });
        currKey = nextEdge.key;
      }

      if (pts.length >= 3) {
        contours.push(pts);
      }
    }
  }

  return contours;
}

function polygonEnclosedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    a += pts[i].x * pts[i + 1].y - pts[i + 1].x * pts[i].y;
  }
  return Math.abs(a) * 0.5;
}

/**
 * 1-Click Auto-Wall Contour Detector for high-contrast B&W / Dungeon / PDF floorplans.
 * Strips thin gridlines/hatching via morphological opening, traces exact wall boundaries
 * via Marching Squares, and reduces WebGL wall count via Douglas-Peucker simplification.
 */
export function autoDetectWallsFromRGBA(
  rgba,
  width,
  height,
  {
    darkThreshold = 105,
    simplifyEpsilon = 6.5,
    openingRadius = 1,
    minLoopPerimeter = 48,
    minLoopArea = 700,
    minSegmentLength = 12,
    snapRadius = 6.0,
    sampleStep = 2,
  } = {}
) {
  const step = Math.max(1, Math.min(4, Math.round(sampleStep)));
  const gw = Math.max(2, Math.floor(width / step));
  const gh = Math.max(2, Math.floor(height / step));

  const gray = new Uint8Array(gw * gh);
  const rawMask = new Uint8Array(gw * gh);
  let darkCount = 0;

  for (let y = 0; y < gh; y++) {
    const sy = Math.min(height - 1, y * step);
    const rowOff = sy * width * 4;
    const dstOff = y * gw;
    for (let x = 0; x < gw; x++) {
      const sx = Math.min(width - 1, x * step);
      const idx = rowOff + sx * 4;
      const a = rgba[idx + 3];
      // Treat transparent pixels as light/open
      const lum =
        a < 128
          ? 255
          : Math.round(0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]);
      gray[dstOff + x] = lum;
      if (lum < darkThreshold) {
        rawMask[dstOff + x] = 1;
        darkCount++;
      }
    }
  }

  // Sobel edge strength diagnostic (helps confirm high-contrast structural edges exist)
  const sobel = computeSobelMagnitude(gray, gw, gh);
  let strongEdges = 0;
  for (let i = 0; i < sobel.length; i++) {
    if (sobel[i] > 45) strongEdges++;
  }

  // Morphological opening removes thin 1-2px gridlines & crosshatch noise while keeping solid walls
  const opened =
    openingRadius > 0
      ? morphDilate(morphErode(rawMask, gw, gh, openingRadius), gw, gh, openingRadius)
      : rawMask;

  // Detect whether outer border is solid carved stone (dark) or open white parchment (light)
  let borderDark = 0;
  let borderTotal = 0;
  for (let x = 0; x < gw; x++) {
    borderDark += opened[x] + opened[(gh - 1) * gw + x];
    borderTotal += 2;
  }
  for (let y = 1; y < gh - 1; y++) {
    borderDark += opened[y * gw] + opened[y * gw + gw - 1];
    borderTotal += 2;
  }
  const borderPadValue = borderDark / Math.max(1, borderTotal) > 0.55 ? 1 : 0;

  const contours = extractMarchingSquaresContours(opened, gw, gh, step, borderPadValue);

  let rawVertexCount = 0;
  let simplifiedVertexCount = 0;
  let validContours = 0;
  const rawSegments = [];

  for (const contour of contours) {
    const perimeter = polylineLength(contour);
    if (perimeter < minLoopPerimeter) continue;
    if (minLoopArea > 0 && polygonEnclosedArea(contour) < minLoopArea) continue;

    validContours++;
    rawVertexCount += contour.length;

    const simplified = douglasPeucker(contour, simplifyEpsilon);
    simplifiedVertexCount += simplified.length;

    for (let i = 0; i < simplified.length - 1; i++) {
      const a = clampPoint(simplified[i], width, height);
      const b = clampPoint(simplified[i + 1], width, height);
      if (hypot(b.x - a.x, b.y - a.y) >= minSegmentLength) {
        rawSegments.push({
          a,
          b,
          type: 'wall',
          doorState: 'closed',
        });
      }
    }
  }

  const walls = snapAndCleanWalls(rawSegments, {
    snapRadius,
    minLength: minSegmentLength,
  });

  const reductionPercent =
    rawVertexCount > 0
      ? Number((((rawVertexCount - simplifiedVertexCount) / rawVertexCount) * 100).toFixed(1))
      : 0;

  return {
    walls,
    contourCount: validContours,
    rawVertexCount,
    simplifiedVertexCount,
    reductionPercent,
    wallPixelRatio: Number((darkCount / Math.max(1, gw * gh)).toFixed(3)),
    strongEdgeRatio: Number((strongEdges / Math.max(1, gw * gh)).toFixed(3)),
    borderStyle: borderPadValue === 1 ? 'dark-stone-carved' : 'light-paper-ink',
  };
}

// ============================================================================
// 4. SMART COLOR-FLOOD ROOM WALL TRACER (FOR FULL-COLOR PATREON MAPS)
// ============================================================================

/**
 * Flood-fills a room floor starting at (seedX, seedY) by color similarity,
 * bridges subtle plank/tile variations, fills small furniture islands, and
 * extracts clean Douglas-Peucker room perimeter walls.
 */
export function floodFillRoomWalls(
  rgba,
  width,
  height,
  seedX,
  seedY,
  {
    colorTolerance = 42,
    simplifyEpsilon = 6.0,
    closeRadius = 2,
    minSegmentLength = 10,
    sampleStep = 2,
    maxFillRatio = 0.72,
  } = {}
) {
  const step = Math.max(1, Math.min(4, Math.round(sampleStep)));
  const gw = Math.max(2, Math.floor(width / step));
  const gh = Math.max(2, Math.floor(height / step));

  const gx0 = Math.max(0, Math.min(gw - 1, Math.floor(seedX / step)));
  const gy0 = Math.max(0, Math.min(gh - 1, Math.floor(seedY / step)));

  const getRgb = (gx, gy) => {
    const sx = Math.min(width - 1, gx * step);
    const sy = Math.min(height - 1, gy * step);
    const idx = (sy * width + sx) * 4;
    return [rgba[idx], rgba[idx + 1], rgba[idx + 2]];
  };

  // Sample average 3x3 seed color to avoid clicking directly on a single dark plank seam
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sc = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = Math.max(0, Math.min(gw - 1, gx0 + dx));
      const ny = Math.max(0, Math.min(gh - 1, gy0 + dy));
      const [r, g, b] = getRgb(nx, ny);
      sr += r;
      sg += g;
      sb += b;
      sc++;
    }
  }
  sr /= sc;
  sg /= sc;
  sb /= sc;

  const mask = new Uint8Array(gw * gh);
  const visited = new Uint8Array(gw * gh);
  const queue = new Int32Array(gw * gh);
  let head = 0;
  let tail = 0;

  const startIdx = gy0 * gw + gx0;
  visited[startIdx] = 1;
  mask[startIdx] = 1;
  queue[tail++] = startIdx;

  const tolSq = colorTolerance * colorTolerance * 3;
  const maxCells = Math.floor(gw * gh * maxFillRatio);
  let filled = 1;

  while (head < tail && filled < maxCells) {
    const cur = queue[head++];
    const cx = cur % gw;
    const cy = (cur - cx) / gw;

    // 4-connected neighbors
    const neighbors = [
      cx > 0 ? cur - 1 : -1,
      cx + 1 < gw ? cur + 1 : -1,
      cy > 0 ? cur - gw : -1,
      cy + 1 < gh ? cur + gw : -1,
    ];

    for (let k = 0; k < 4; k++) {
      const ni = neighbors[k];
      if (ni < 0 || visited[ni]) continue;
      visited[ni] = 1;
      const nx = ni % gw;
      const ny = (ni - nx) / gw;
      const [r, g, b] = getRgb(nx, ny);
      const distSq = (r - sr) ** 2 + (g - sg) ** 2 + (b - sb) ** 2;
      if (distSq <= tolSq) {
        mask[ni] = 1;
        queue[tail++] = ni;
        filled++;
      }
    }
  }

  // Morphological closing seals plank lines / small furniture / rugs inside the room
  const closed =
    closeRadius > 0
      ? morphErode(morphDilate(mask, gw, gh, closeRadius), gw, gh, closeRadius)
      : mask;

  // Fill interior holes (tables, chairs, rugs) by flood-filling exterior from border
  const exterior = new Uint8Array(gw * gh);
  const eq = new Int32Array(gw * gh);
  let eh = 0;
  let et = 0;
  const pushExt = (i) => {
    if (!exterior[i] && !closed[i]) {
      exterior[i] = 1;
      eq[et++] = i;
    }
  };
  for (let x = 0; x < gw; x++) {
    pushExt(x);
    pushExt((gh - 1) * gw + x);
  }
  for (let y = 0; y < gh; y++) {
    pushExt(y * gw);
    pushExt(y * gw + gw - 1);
  }
  while (eh < et) {
    const cur = eq[eh++];
    const cx = cur % gw;
    const cy = (cur - cx) / gw;
    if (cx > 0) pushExt(cur - 1);
    if (cx + 1 < gw) pushExt(cur + 1);
    if (cy > 0) pushExt(cur - gw);
    if (cy + 1 < gh) pushExt(cur + gw);
  }

  const solidRoom = new Uint8Array(gw * gh);
  for (let i = 0; i < solidRoom.length; i++) {
    solidRoom[i] = exterior[i] ? 0 : 1;
  }

  const contours = extractMarchingSquaresContours(solidRoom, gw, gh, step, 0);
  // Keep largest outer room contour
  contours.sort((a, b) => polylineLength(b) - polylineLength(a));

  let rawVertexCount = 0;
  let simplifiedVertexCount = 0;
  const rawSegments = [];

  if (contours.length > 0) {
    const outer = contours[0];
    rawVertexCount = outer.length;
    const simplified = douglasPeucker(outer, simplifyEpsilon);
    simplifiedVertexCount = simplified.length;

    for (let i = 0; i < simplified.length - 1; i++) {
      const a = clampPoint(simplified[i], width, height);
      const b = clampPoint(simplified[i + 1], width, height);
      if (hypot(b.x - a.x, b.y - a.y) >= minSegmentLength) {
        rawSegments.push({ a, b, type: 'wall', doorState: 'closed' });
      }
    }
  }

  const walls = snapAndCleanWalls(rawSegments, {
    snapRadius: 5.0,
    minLength: minSegmentLength,
  });

  return {
    walls,
    filledAreaPx: filled * step * step,
    rawVertexCount,
    simplifiedVertexCount,
    reductionPercent:
      rawVertexCount > 0
        ? Number((((rawVertexCount - simplifiedVertexCount) / rawVertexCount) * 100).toFixed(1))
        : 0,
  };
}

// ============================================================================
// 5. LIVE interactive 2D-RAYCAST FOG-OF-WAR VISIBILITY ENGINE
// ============================================================================

/**
 * Determines whether a wall/portal segment currently blocks light & line of sight.
 */
export function segmentBlocksSight(seg) {
  if (!seg) return false;
  if (seg.type === 'window') return false;
  if (seg.type === 'door') return seg.doorState !== 'open';
  return true; // 'wall' and any default solid barrier
}

/**
 * Exact 2D ray-segment intersection.
 * Ray: P(t) = (ox, oy) + t * (dx, dy), t >= 0.
 * Segment: Q(u) = (ax, ay) + u * (bx - ax, by - ay), u in [0, 1].
 * Returns { t, u, x, y } or null.
 */
export function raySegmentIntersection(ox, oy, dx, dy, ax, ay, bx, by) {
  const sx = bx - ax;
  const sy = by - ay;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-10) return null;

  const qpx = ax - ox;
  const qpy = ay - oy;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * dy - qpy * dx) / denom;

  if (t >= 0 && u >= -1e-6 && u <= 1 + 1e-6) {
    return { t, u, x: ox + t * dx, y: oy + t * dy };
  }
  return null;
}

/**
 * Direct line-of-sight visibility test between `origin` and `target`.
 * Returns `true` if no sight-blocking segment strictly intersects the open chord (origin, target).
 */
export function isPointVisible(origin, target, segments = []) {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dist = hypot(dx, dy);
  if (dist < 1e-6) return true;

  const ndx = dx / dist;
  const ndy = dy / dist;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!segmentBlocksSight(seg)) continue;
    const hit = raySegmentIntersection(
      origin.x,
      origin.y,
      ndx,
      ndy,
      seg.a.x,
      seg.a.y,
      seg.b.x,
      seg.b.y
    );
    if (hit && hit.t > 1e-4 && hit.t < dist - 1e-4) {
      return false;
    }
  }
  return true;
}

/**
 * Exact 2D Visibility Polygon computation around a torch/token origin.
 * Casts rays toward every blocking segment endpoint (+- epsilon) plus an even radial ring
 * so circular torch falloff & crisp wall shadows render smoothly.
 */
export function computeVisibilityPolygon(
  origin,
  segments = [],
  { radius = 420, circleSteps = 64, bounds = null } = {}
) {
  const ox = origin.x;
  const oy = origin.y;
  const maxR = Math.max(20, radius);

  // Build list of active sight-blocking segments within range + bounding polygon
  const active = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!segmentBlocksSight(seg)) continue;
    const minX = Math.min(seg.a.x, seg.b.x);
    const maxX = Math.max(seg.a.x, seg.b.x);
    const minY = Math.min(seg.a.y, seg.b.y);
    const maxY = Math.max(seg.a.y, seg.b.y);
    if (maxX < ox - maxR || minX > ox + maxR || maxY < oy - maxR || minY > oy + maxR) {
      continue;
    }
    active.push(seg);
  }

  // Optional outer map boundary walls so rays never escape outside map bounds
  if (bounds && bounds.width > 0 && bounds.height > 0) {
    const { width: bw, height: bh } = bounds;
    active.push(
      { a: { x: 0, y: 0 }, b: { x: bw, y: 0 }, type: 'wall' },
      { a: { x: bw, y: 0 }, b: { x: bw, y: bh }, type: 'wall' },
      { a: { x: bw, y: bh }, b: { x: 0, y: bh }, type: 'wall' },
      { a: { x: 0, y: bh }, b: { x: 0, y: 0 }, type: 'wall' }
    );
  }

  // Gather unique ray angles
  const angles = [];
  const eps = 1e-4;
  for (let i = 0; i < active.length; i++) {
    const seg = active[i];
    const angA = Math.atan2(seg.a.y - oy, seg.a.x - ox);
    const angB = Math.atan2(seg.b.y - oy, seg.b.x - ox);
    angles.push(angA - eps, angA, angA + eps);
    angles.push(angB - eps, angB, angB + eps);
  }
  // Radial ring rays for clean circular torch perimeter
  for (let k = 0; k < circleSteps; k++) {
    angles.push(-Math.PI + (k / circleSteps) * Math.PI * 2);
  }

  const hits = [];
  for (let i = 0; i < angles.length; i++) {
    const angle = angles[i];
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let bestT = maxR;
    let bestX = ox + dx * maxR;
    let bestY = oy + dy * maxR;

    for (let j = 0; j < active.length; j++) {
      const seg = active[j];
      const hit = raySegmentIntersection(ox, oy, dx, dy, seg.a.x, seg.a.y, seg.b.x, seg.b.y);
      if (hit && hit.t < bestT) {
        bestT = hit.t;
        bestX = hit.x;
        bestY = hit.y;
      }
    }
    hits.push({ angle, x: bestX, y: bestY, dist: bestT });
  }

  hits.sort((a, b) => a.angle - b.angle);
  return hits.map(({ x, y }) => ({ x: roundCoord(x), y: roundCoord(y) }));
}

// ============================================================================
// 6. NORM-COMPLIANT `.dd2vtt` & FOUNDRY VTT v12/v13 SCENE JSON EXPORTERS
// ============================================================================

/**
 * Read the type the canvas actually produced. Canvas encoders may fall back
 * to PNG when a requested image format is unavailable. Never label that PNG
 * as a WebP, convert it to JPEG or estimate its size including Base64 padding.
 */
export function readCanvasImage(dataUrl) {
  const match = /^data:image\/(webp|png);base64,/.exec(dataUrl);
  if (!match) throw new Error('No supported map image was produced.');
  const extension = match[1];
  const start = match[0].length;
  const length = dataUrl.length - start;
  const head = dataUrl.slice(start, start + 16);
  if (length < 16 || length % 4 !== 0 || !/^[A-Za-z0-9+/]{16}$/.test(head)) {
    throw new Error('Map image is incomplete.');
  }
  const header = atob(head);
  const png = extension === 'png';
  const valid = png
    ? header.startsWith('\x89PNG\r\n\x1a\n') && header.slice(8) === '\x00\x00\x00\r'
    : header.startsWith('RIFF') && header.slice(8) === 'WEBP';
  if (!valid) throw new Error('Map image format does not match the data.');
  const padding = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0;
  const bytes = (length / 4) * 3 - padding;
  if (png) {
    if (bytes < 57) throw new Error('Map PNG is incomplete.');
  } else {
    const riffBytes = header.charCodeAt(4) + header.charCodeAt(5) * 256 +
      header.charCodeAt(6) * 65536 + header.charCodeAt(7) * 16777216;
    if (bytes < 24 || riffBytes + 8 !== bytes) throw new Error('Map WebP is incomplete.');
  }
  return { dataUrl, extension, mime: 'image/' + extension, label: png ? 'PNG' : 'WebP', bytes };
}

// The map is already compressed. Store it alongside the scene without a
// compression library, network requests or a second full-size archive buffer.
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** One map and, optionally, the matching JSON. Flat paths only. */
export function buildMapZip(imageName, imageBytes, scene = null) {
  if (!/^[a-z0-9][a-z0-9-]{0,159}\.(png|webp)$/.test(imageName) ||
      !(imageBytes instanceof Uint8Array) || !imageBytes.length) {
    throw new Error('Invalid map file.');
  }
  const encoder = new TextEncoder();
  const files = [[imageName, imageBytes]];
  if (scene !== null) {
    if (scene.background?.src !== imageName) throw new Error('The scene and map must use the same filename.');
    files.push([imageName.split('.')[0] + '-foundry-v13.json', encoder.encode(JSON.stringify(scene, null, 2))]);
  }

  const parts = [], directory = [];
  let pos = 0, dirBytes = 0;
  for (const [name, data] of files) {
    const filename = encoder.encode(name);
    if (pos + data.length + 4096 >= 0xffffffff) throw new Error('Map archive exceeds the ZIP size limit.');
    const local = new Uint8Array(30 + filename.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x800, true); // UTF-8
    lv.setUint16(12, 0x21, true); // ZIP epoch, no local creation time
    lv.setUint32(14, crc32(data), true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, filename.length, true);
    local.set(filename, 30);
    const central = new Uint8Array(46 + filename.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    central.set(local.subarray(4, 30), 6);
    cv.setUint32(42, pos, true);
    central.set(filename, 46);
    parts.push(local, data);
    pos += local.length + data.length;
    directory.push(central);
    dirBytes += central.length;
  }

  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, dirBytes, true);
  ev.setUint32(16, pos, true);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}

// An untouched static PNG that contains only image chunks needs no canvas
// round trip. This avoids inflating indexed maps or losing colour precision.
// Unknown metadata, animation, extra bytes or a bad CRC require a new render.
export function reusablePng(bytes, width, height) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 57) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return false;
  let hasPixels = false;
  for (let at = 8; at + 12 <= bytes.length; ) {
    const length = view.getUint32(at);
    const end = at + 12 + length;
    if (end > bytes.length) return false;
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (at === 8) {
      if (type !== 'IHDR' || length !== 13 ||
          view.getUint32(16) !== width || view.getUint32(20) !== height) return false;
    } else if (type === 'IDAT') {
      hasPixels ||= length > 0;
    } else if (type !== 'IEND' && type !== 'PLTE' && type !== 'tRNS') {
      return false;
    }
    if (view.getUint32(end - 4) !== crc32(bytes.subarray(at + 4, end - 4))) return false;
    if (type === 'IEND') return hasPixels && !length && end === bytes.length;
    at = end;
  }
  return false;
}

/**
 * Strips any Data URL prefix (`data:image/webp;base64,`) to obtain raw Base64.
 */
export function stripDataUrlPrefix(input = '') {
  const idx = input.indexOf(',');
  return idx >= 0 && input.slice(0, idx).includes(';base64') ? input.slice(idx + 1) : input;
}

/**
 * Chains individual wall segments sharing exact endpoints into compact polylines
 * for cleaner Universal VTT `.dd2vtt` `line_of_sight` output.
 */
function chainSegmentsToPolylines(segments) {
  const used = new Uint8Array(segments.length);
  const keyOf = (p) => `${roundCoord(p.x)},${roundCoord(p.y)}`;
  const adj = new Map();

  segments.forEach((seg, idx) => {
    const ka = keyOf(seg.a);
    const kb = keyOf(seg.b);
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka).push(idx);
    adj.get(kb).push(idx);
  });

  const polylines = [];
  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const chain = [segments[i].a, segments[i].b];

    // Extend forward
    let extended = true;
    while (extended) {
      extended = false;
      const tailKey = keyOf(chain[chain.length - 1]);
      const candidates = adj.get(tailKey) || [];
      for (const ci of candidates) {
        if (used[ci]) continue;
        used[ci] = 1;
        const s = segments[ci];
        if (keyOf(s.a) === tailKey) chain.push(s.b);
        else chain.push(s.a);
        extended = true;
        break;
      }
    }

    // Extend backward
    extended = true;
    while (extended) {
      extended = false;
      const headKey = keyOf(chain[0]);
      const candidates = adj.get(headKey) || [];
      for (const ci of candidates) {
        if (used[ci]) continue;
        used[ci] = 1;
        const s = segments[ci];
        if (keyOf(s.b) === headKey) chain.unshift(s.a);
        else chain.unshift(s.b);
        extended = true;
        break;
      }
    }

    polylines.push(chain);
  }
  return polylines;
}

/**
 * Exports a norm-compliant Universal VTT `.dd2vtt` (format 0.3) JSON object
 * compatible with Foundry VTT Universal Battlemap Importer, Owlbear Rodeo, Roll20, Fantasy Grounds & Arkenforge.
 */
export function exportDD2VTT({
  imageBase64 = '',
  mapWidth,
  mapHeight,
  ppg = 70,
  walls = [],
  lights = [],
  ambientLight = 'ffffffff',
}) {
  const safePpg = Math.max(16, Number(ppg) || 70);
  const toGrid = (pt) => ({
    x: Number((pt.x / safePpg).toFixed(4)),
    y: Number((pt.y / safePpg).toFixed(4)),
  });

  const solidWalls = walls.filter((w) => w.type === 'wall' || !w.type);
  const portalWalls = walls.filter((w) => w.type === 'door' || w.type === 'window');

  const losPolylines = chainSegmentsToPolylines(solidWalls).map((poly) => poly.map(toGrid));

  const portals = portalWalls.map((p) => {
    const ga = toGrid(p.a);
    const gb = toGrid(p.b);
    return {
      position: {
        x: Number(((ga.x + gb.x) * 0.5).toFixed(4)),
        y: Number(((ga.y + gb.y) * 0.5).toFixed(4)),
      },
      bounds: [ga, gb],
      rotation: Number(Math.atan2(gb.y - ga.y, gb.x - ga.x).toFixed(5)),
      closed: p.type === 'door' ? p.doorState !== 'open' : false,
      freestanding: false,
    };
  });

  const ddLights = lights.map((l) => ({
    position: toGrid(l),
    range: Number(((l.rangePx || safePpg * 4) / safePpg).toFixed(3)),
    intensity: Number((l.intensity ?? 1.0).toFixed(2)),
    color: normalizeHex8(l.color || '#ffc87a'),
    shadows: l.shadows !== false,
  }));

  return {
    format: 0.3,
    resolution: {
      map_origin: { x: 0, y: 0 },
      map_size: {
        x: Number((mapWidth / safePpg).toFixed(4)),
        y: Number((mapHeight / safePpg).toFixed(4)),
      },
      pixels_per_grid: Math.round(safePpg),
    },
    line_of_sight: losPolylines,
    objects_line_of_sight: [],
    portals,
    environment: {
      baked_lighting: false,
      ambient_light: ambientLight,
    },
    lights: ddLights,
    image: stripDataUrlPrefix(imageBase64),
  };
}

/**
 * Exports a norm-compliant Foundry VTT v12 / v13 native Scene JSON object.
 */
export function exportFoundryScene({
  name = 'GridWallVTT Scene',
  imageFileName = 'battlemap.webp',
  mapWidth,
  mapHeight,
  ppg = 70,
  walls = [],
  lights = [],
  gridDistance = 5,
  gridUnits = 'ft',
}) {
  const safePpg = Math.max(16, Math.round(Number(ppg) || 70));

  const foundryWalls = walls.map((w, idx) => {
    const isDoor = w.type === 'door';
    const isWindow = w.type === 'window';
    return {
      _id: makeFoundryId(`wall${idx}`),
      c: [
        Math.round(w.a.x),
        Math.round(w.a.y),
        Math.round(w.b.x),
        Math.round(w.b.y),
      ],
      move: 20, // NORMAL
      light: isWindow ? 0 : 20,
      sight: isWindow ? 0 : 20,
      sound: 20,
      dir: 0, // BOTH
      door: isDoor ? 1 : 0, // 0=NONE, 1=DOOR
      ds: isDoor && w.doorState === 'open' ? 1 : 0, // 0=CLOSED, 1=OPEN
      threshold: {
        light: null,
        sight: null,
        sound: null,
        attenuation: false,
      },
      flags: {},
    };
  });

  const foundryLights = lights.map((l, idx) => {
    const rangeSquares = (l.rangePx || safePpg * 4) / safePpg;
    const dimDist = Number((rangeSquares * gridDistance).toFixed(2));
    const brightDist = Number((dimDist * 0.5).toFixed(2));
    return {
      _id: makeFoundryId(`lght${idx}`),
      x: Math.round(l.x),
      y: Math.round(l.y),
      elevation: 0,
      rotation: 0,
      walls: l.shadows !== false,
      vision: false,
      hidden: false,
      config: {
        negative: false,
        priority: 0,
        alpha: 0.45,
        angle: 360,
        bright: brightDist,
        color: normalizeHex6(l.color || '#ffc87a'),
        coloration: 1,
        dim: dimDist,
        attenuation: 0.5,
        luminosity: 0.5,
        saturation: 0,
        contrast: 0,
        shadows: 0,
        animation: {
          type: 'torch',
          speed: 4,
          intensity: 3,
          reverse: false,
        },
        darkness: { min: 0, max: 1 },
      },
      flags: {},
    };
  });

  return {
    name,
    navigation: true,
    navOrder: 0,
    width: Math.round(mapWidth),
    height: Math.round(mapHeight),
    padding: 0.1,
    initial: {
      x: Math.round(mapWidth / 2),
      y: Math.round(mapHeight / 2),
      scale: 0.75,
    },
    backgroundColor: '#121318',
    background: {
      src: imageFileName,
      anchorX: 0,
      anchorY: 0,
      offsetX: 0,
      offsetY: 0,
      fit: 'fill',
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      tint: '#ffffff',
      alphaThreshold: 0,
    },
    grid: {
      type: 1, // SQUARE
      size: safePpg,
      style: 'solidLines',
      thickness: 1,
      color: '#000000',
      alpha: 0.2,
      distance: gridDistance,
      units: gridUnits,
    },
    tokenVision: true,
    fog: {
      exploration: true,
      overlay: null,
      colors: {
        explored: null,
        unexplored: null,
      },
    },
    environment: {
      darknessLevel: 0,
      darknessLock: false,
      globalLight: {
        enabled: false,
        alpha: 0.5,
        bright: false,
        color: null,
        coloration: 1,
        luminosity: 0,
        saturation: 0,
        contrast: 0,
        shadows: 0,
        darkness: { min: 0, max: 1 },
      },
    },
    walls: foundryWalls,
    lights: foundryLights,
    tokens: [],
    notes: [],
    sounds: [],
    tiles: [],
    drawings: [],
    templates: [],
    flags: {
      gridwallvtt: {
        schema: 'foundry-v12-v13',
        version: '1.0.0',
        exportedAt: new Date().toISOString(),
      },
    },
  };
}

// ============================================================================
// 7. FREE-TIER LIMIT GATE & OFFLINE WEBCRYPTO ED25519 LICENSE VERIFIER
// ============================================================================

/**
 * Evaluates Free vs Pro export/feature permissions cleanly and transparently.
 * Free Tier: Full resampler, auto-waller, live raycast & .dd2vtt export up to 20x20 cells & 40 walls.
 * Pro Tier ($15 one-time): Unlimited map size (8K), unlimited walls, Foundry v12/v13 JSON, Batch & PDF extract.
 */
export function evaluateTierGate({
  gridCols = 0,
  gridRows = 0,
  wallCount = 0,
  exportFormat = 'dd2vtt',
  batchCount = 1,
  isPro = false,
}) {
  if (isPro) {
    return {
      allowed: true,
      tier: 'pro',
      reason: null,
      exceeded: [],
      limits: FREE_LIMITS,
    };
  }

  const exceeded = [];
  if (exportFormat === 'foundry') {
    exceeded.push('Foundry VTT v12/v13 native Scene JSON export requires Pro ($15 one-time).');
  }
  if (exportFormat === 'pdf-extract') {
    exceeded.push('Local Adventure PDF Map Extractor requires Pro ($15 one-time).');
  }
  if (batchCount > 1) {
    exceeded.push(`Batch folder processing (${batchCount} maps) requires Pro ($15 one-time).`);
  }
  if (gridCols > FREE_LIMITS.maxCols || gridRows > FREE_LIMITS.maxRows) {
    exceeded.push(
      `Map grid (${Math.ceil(gridCols)}×${Math.ceil(gridRows)}) exceeds Free export limit (${FREE_LIMITS.maxCols}×${FREE_LIMITS.maxRows} squares).`
    );
  }
  if (wallCount > FREE_LIMITS.maxWalls) {
    exceeded.push(
      `Wall/portal count (${wallCount}) exceeds Free export limit (${FREE_LIMITS.maxWalls} segments).`
    );
  }

  return {
    allowed: exceeded.length === 0,
    tier: 'free',
    reason: exceeded.length > 0 ? exceeded[0] : null,
    exceeded,
    limits: FREE_LIMITS,
  };
}

/**
 * Parses a `GWPRO-<base64urlPayload>.<base64urlSignature>` license key.
 */
export function parseLicenseKey(rawKey) {
  if (typeof rawKey !== 'string') {
    return { ok: false, error: 'License key must be a string.' };
  }
  const trimmed = rawKey.trim();
  if (!trimmed.startsWith('GWPRO-')) {
    return { ok: false, error: 'Invalid license key prefix (expected GWPRO-).' };
  }
  const body = trimmed.slice('GWPRO-'.length);
  const parts = body.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: 'Malformed license key structure.' };
  }

  const [payloadB64Url, sigB64Url] = parts;
  try {
    const payloadBytes = base64UrlToBytes(payloadB64Url);
    const sigBytes = base64UrlToBytes(sigB64Url);
    if (sigBytes.length !== 64) {
      return { ok: false, error: 'Invalid Ed25519 signature length.' };
    }
    const payloadJson = new TextDecoder().decode(payloadBytes);
    const payload = JSON.parse(payloadJson);
    if (!payload || payload.p !== 'GWPRO' || payload.t !== 'PRO') {
      return { ok: false, error: 'License payload does not match GridWallVTT Pro product.' };
    }
    return {
      ok: true,
      payload,
      payloadB64Url,
      sigBytes,
    };
  } catch {
    return { ok: false, error: 'Corrupted license key encoding or JSON payload.' };
  }
}

/**
 * Verifies a GridWallVTT Pro license key completely offline using WebCrypto Ed25519.
 * Works identically in modern browsers and Node.js 20+.
 */
export async function verifyProLicenseKey(
  rawKey,
  publicKeySpkiB64Url = PRO_PUBLIC_KEY_SPKI_B64URL
) {
  const parsed = parseLicenseKey(rawKey);
  if (!parsed.ok) {
    return { valid: false, error: parsed.error, payload: null };
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return { valid: false, error: 'WebCrypto API unavailable in this environment.', payload: null };
  }

  try {
    const spkiBytes = base64UrlToBytes(publicKeySpkiB64Url);
    const cryptoKey = await subtle.importKey(
      'spki',
      spkiBytes,
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    const msgBytes = new TextEncoder().encode(parsed.payloadB64Url);
    const isValid = await subtle.verify('Ed25519', cryptoKey, parsed.sigBytes, msgBytes);
    if (!isValid) {
      return { valid: false, error: 'Invalid cryptographic Ed25519 signature.', payload: null };
    }
    // Public test credentials from early releases must not confer paid access.
    // Match only those exact, signed payloads, never names, prefixes or purchase dates.
    const retired = [
      'f89ed42161cdb268c434adc12c41a370eb1b0d06f6e78fe066385992c7013c20',
    ];
    const fingerprint = new Uint8Array(await globalThis.crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(parsed.payloadB64Url)
    ));
    if (retired.includes(Array.from(fingerprint, octet => octet.toString(16).padStart(2, '0')).join(''))) {
      return { valid: false, error: 'This published test credential cannot activate a purchase. Please use your receipt.', payload: null };
    }

    return {
      valid: true,
      error: null,
      payload: parsed.payload,
    };
  } catch (err) {
    return {
      valid: false,
      error: `Ed25519 verification error: ${err?.message || String(err)}`,
      payload: null,
    };
  }
}

// ============================================================================
// 8. ZERO-CDN LOCAL PDF EMBEDDED-JPEG EXTRACTOR
// ============================================================================

/**
 * Extracts embedded JPEG battlemap streams (SOI 0xFFD8 .. EOI 0xFFD9) directly from
 * raw adventure PDF bytes — 100% local, zero uploads, zero external PDF libraries.
 */
export function extractJpegsFromPdfBytes(pdfBytes, minByteLength = 4096) {
  const bytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  const images = [];
  let i = 0;

  while (i < bytes.length - 4) {
    // JPEG Start Of Image (FF D8 FF)
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      const start = i;
      i += 3;
      let width = 0;
      let height = 0;
      let end = -1;

      // Walk JPEG markers cleanly to avoid false EOI inside entropy-coded data
      while (i < bytes.length - 1) {
        if (bytes[i] !== 0xff) {
          i++;
          continue;
        }
        while (i < bytes.length && bytes[i] === 0xff) i++;
        if (i >= bytes.length) break;
        const marker = bytes[i++];

        if (marker === 0xd9) {
          end = i;
          break;
        }
        // Standalone markers without length
        if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
          continue;
        }
        if (i + 1 >= bytes.length) break;
        const segLen = (bytes[i] << 8) | bytes[i + 1];
        if (segLen < 2 || i + segLen > bytes.length) break;

        // SOF0..SOF2 carry image dimensions
        if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && i + 7 < bytes.length) {
          height = (bytes[i + 3] << 8) | bytes[i + 4];
          width = (bytes[i + 5] << 8) | bytes[i + 6];
        }

        if (marker === 0xda) {
          // Start of Scan: skip header, then scan until FF D9
          i += segLen;
          while (i < bytes.length - 1) {
            if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
              end = i + 2;
              i = end;
              break;
            }
            i++;
          }
          break;
        }
        i += segLen;
      }

      if (end > start && end - start >= minByteLength) {
        images.push({
          bytes: bytes.slice(start, end),
          byteLength: end - start,
          width,
          height,
          mime: 'image/jpeg',
        });
      }
    } else {
      i++;
    }
  }

  return images;
}

// ============================================================================
// INTERNAL HELPERS
// ============================================================================

function hypot(dx, dy) {
  return Math.sqrt(dx * dx + dy * dy);
}

function roundCoord(v) {
  return Math.round(v * 100) / 100;
}

function clampPoint(p, width, height) {
  return {
    x: roundCoord(Math.max(0, Math.min(width, p.x))),
    y: roundCoord(Math.max(0, Math.min(height, p.y))),
  };
}

function polylineLength(pts) {
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    len += hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  return len;
}

function normalizeHex6(color) {
  const clean = String(color || '#ffc87a').replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean.toLowerCase()}`;
  return '#ffc87a';
}

function normalizeHex8(color) {
  const clean = String(color || '#ffc87a').replace('#', '').trim();
  if (/^[0-9a-fA-F]{8}$/.test(clean)) return clean.toLowerCase();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return `ff${clean.toLowerCase()}`;
  return 'ffffc87a';
}

function makeFoundryId(seed) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let out = '';
  for (let i = 0; i < 16; i++) {
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 1274126177);
    out += chars[(hash >>> 0) % chars.length];
  }
  return out;
}

export function base64UrlToBytes(b64url) {
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
