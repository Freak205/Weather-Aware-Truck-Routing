/**
 * Inverse-distance-weighted interpolation of point values onto a Web Mercator raster
 * limited to a corridor around the routes.
 *
 * Everything that depends only on geometry (which pixels are inside the corridor, which
 * points influence them and by how much) is computed once in `buildGrid`. Rendering a
 * forecast hour is then a flat weighted sum, fast enough to run on every slider step.
 */
import type { LonLat } from '../api/types.ts';
import { latToY, lonToX, milesToWorld, xToLon, yToLat } from './mercator.ts';

export interface Grid {
  width: number;
  height: number;
  /** World coordinates of the top-left corner and the pixel size. */
  x0: number;
  y0: number;
  cell: number;
  /** Canvas corners for a MapLibre canvas source: TL, TR, BR, BL. */
  coordinates: [LonLat, LonLat, LonLat, LonLat];
  /** Indices of the pixels inside the corridor. */
  pixels: Int32Array;
  /** 0..1 edge feathering, parallel to `pixels`. */
  coverage: Float32Array;
  /** `k` point indices and normalised weights per active pixel. */
  k: number;
  neighbors: Uint16Array;
  weights: Float32Array;
  /** pixel index -> position in `pixels`, or -1 outside the corridor. */
  lookup: Int32Array;
}

export interface GridOptions {
  /** Half-width of the corridor. */
  radiusMiles: number;
  maxSize?: number;
  neighbors?: number;
}

type XY = [number, number];

/**
 * Modified Shepard weights over the k nearest points. Weights fall to zero at the distance of
 * the (k+1)-th point, so the surface stays continuous when the neighbour set changes.
 */
export function idwWeights(distances: number[], cutoff: number): number[] {
  const exact = distances.findIndex((d) => d < 1e-12);
  if (exact >= 0) return distances.map((_, i) => (i === exact ? 1 : 0));
  const raw = distances.map((d) => (Math.max(0, cutoff - d) / (cutoff * d)) ** 2);
  const total = raw.reduce((sum, w) => sum + w, 0);
  // All neighbours equidistant with the cutoff: fall back to a plain average.
  if (total === 0) return distances.map(() => 1 / distances.length);
  return raw.map((w) => w / total);
}

function thin(line: XY[], minStep: number): XY[] {
  const out: XY[] = [line[0]];
  for (let i = 1; i < line.length - 1; i++) {
    const [px, py] = out[out.length - 1];
    if (Math.hypot(line[i][0] - px, line[i][1] - py) >= minStep) out.push(line[i]);
  }
  if (line.length > 1) out.push(line[line.length - 1]);
  return out;
}

/** Raises `mask` to 1 near segment a-b, feathering to 0 at `radius` (all in pixel units). */
function stampSegment(mask: Float32Array, width: number, height: number, a: XY, b: XY, radius: number) {
  const feather = Math.max(1, radius * 0.25);
  const minX = Math.max(0, Math.floor(Math.min(a[0], b[0]) - radius));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(a[0], b[0]) + radius));
  const minY = Math.max(0, Math.floor(Math.min(a[1], b[1]) - radius));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(a[1], b[1]) + radius));
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  for (let row = minY; row <= maxY; row++) {
    for (let col = minX; col <= maxX; col++) {
      const px = col + 0.5 - a[0];
      const py = row + 0.5 - a[1];
      const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSq));
      const alpha = Math.min(1, (radius - Math.hypot(px - t * dx, py - t * dy)) / feather);
      const i = row * width + col;
      if (alpha > mask[i]) mask[i] = alpha;
    }
  }
}

export function buildGrid(
  points: { lat: number; lon: number }[],
  routes: LonLat[][],
  { radiusMiles, maxSize = 640, neighbors = 6 }: GridOptions,
): Grid | null {
  if (points.length === 0) return null;
  // With no route geometry the corridor degenerates to discs around the points.
  const lines = routes.filter((route) => route.length > 0);
  const paths: LonLat[][] = lines.length ? lines : points.map((p) => [[p.lon, p.lat]]);

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxAbsLat = 0;
  for (const path of paths) {
    for (const [lon, lat] of path) {
      const x = lonToX(lon);
      const y = latToY(lat);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      maxAbsLat = Math.max(maxAbsLat, Math.abs(lat));
    }
  }
  const pad = milesToWorld(radiusMiles, maxAbsLat);
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;

  // No finer than 1/12 of the radius (short trips), no larger than maxSize (long trips).
  const cell = Math.max((maxX - minX) / maxSize, (maxY - minY) / maxSize, milesToWorld(radiusMiles, 0) / 12);
  const width = Math.max(1, Math.ceil((maxX - minX) / cell));
  const height = Math.max(1, Math.ceil((maxY - minY) / cell));
  const toPixel = ([lon, lat]: LonLat): XY => [(lonToX(lon) - minX) / cell, (latToY(lat) - minY) / cell];

  const mask = new Float32Array(width * height);
  for (const path of paths) {
    const line = thin(path.map(toPixel), 2);
    for (let i = 0; i < Math.max(1, line.length - 1); i++) {
      const a = line[i];
      const b = line[i + 1] ?? a;
      const midLat = yToLat(minY + ((a[1] + b[1]) / 2) * cell);
      stampSegment(mask, width, height, a, b, milesToWorld(radiusMiles, midLat) / cell);
    }
  }

  const lookup = new Int32Array(width * height).fill(-1);
  let count = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] > 0) lookup[i] = count++;

  const k = Math.min(neighbors, points.length);
  const pixels = new Int32Array(count);
  const coverage = new Float32Array(count);
  const indices = new Uint16Array(count * k);
  const weights = new Float32Array(count * k);
  const projected = points.map((p) => toPixel([p.lon, p.lat]));
  // Nearest k+1 found by insertion into a small sorted buffer: no per-pixel sort or allocation.
  const best = new Int32Array(k + 1);
  const bestDist = new Float64Array(k + 1);

  for (let i = 0; i < mask.length; i++) {
    const slot = lookup[i];
    if (slot < 0) continue;
    pixels[slot] = i;
    coverage[slot] = mask[i];
    const cx = (i % width) + 0.5;
    const cy = Math.floor(i / width) + 0.5;
    let found = 0;
    for (let p = 0; p < projected.length; p++) {
      const dx = projected[p][0] - cx;
      const dy = projected[p][1] - cy;
      const d = dx * dx + dy * dy;
      if (found === k + 1 && d >= bestDist[k]) continue;
      let j = found === k + 1 ? k : found++;
      while (j > 0 && bestDist[j - 1] > d) {
        bestDist[j] = bestDist[j - 1];
        best[j] = best[j - 1];
        j--;
      }
      bestDist[j] = d;
      best[j] = p;
    }
    const distances = Array.from({ length: k }, (_, j) => Math.sqrt(bestDist[j]));
    const cutoff = found > k ? Math.sqrt(bestDist[k]) : distances[k - 1] * 1.25 + 1;
    const w = idwWeights(distances, cutoff);
    for (let j = 0; j < k; j++) {
      indices[slot * k + j] = best[j];
      weights[slot * k + j] = w[j];
    }
  }

  const corner = (col: number, row: number): LonLat => [xToLon(minX + col * cell), yToLat(minY + row * cell)];
  return {
    width,
    height,
    x0: minX,
    y0: minY,
    cell,
    coordinates: [corner(0, 0), corner(width, 0), corner(width, height), corner(0, height)],
    pixels,
    coverage,
    k,
    neighbors: indices,
    weights,
    lookup,
  };
}

function interpolateSlot(grid: Grid, values: ArrayLike<number>, slot: number): number {
  let sum = 0;
  for (let j = slot * grid.k, end = j + grid.k; j < end; j++) sum += grid.weights[j] * values[grid.neighbors[j]];
  return sum;
}

/** Risk levels are categories: averaging them would invent levels, so take the nearest. */
function slotValue(grid: Grid, values: ArrayLike<number>, slot: number, categorical: boolean): number {
  return categorical ? values[grid.neighbors[slot * grid.k]] : interpolateSlot(grid, values, slot);
}

/** Writes one frame into an RGBA buffer; pixels outside the corridor stay transparent. */
export function paintFrame(
  grid: Grid,
  values: ArrayLike<number>,
  color: (value: number) => readonly [number, number, number, number],
  target: Uint8ClampedArray,
  categorical = false,
): void {
  target.fill(0);
  for (let slot = 0; slot < grid.pixels.length; slot++) {
    const [r, g, b, a] = color(slotValue(grid, values, slot, categorical));
    const offset = grid.pixels[slot] * 4;
    target[offset] = r;
    target[offset + 1] = g;
    target[offset + 2] = b;
    target[offset + 3] = a * grid.coverage[slot];
  }
}

/** Interpolated value under a geographic position, or null outside the corridor. */
export function sampleGrid(
  grid: Grid,
  values: ArrayLike<number>,
  lon: number,
  lat: number,
  categorical = false,
): number | null {
  const col = Math.floor((lonToX(lon) - grid.x0) / grid.cell);
  const row = Math.floor((latToY(lat) - grid.y0) / grid.cell);
  if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) return null;
  const slot = grid.lookup[row * grid.width + col];
  return slot < 0 ? null : slotValue(grid, values, slot, categorical);
}
