import { describe, expect, it } from 'vitest';
import { buildGrid, idwWeights, paintFrame, sampleGrid } from '../src/lib/interpolate.ts';
import { colorFor, formatLayerValue, hexToRgb } from '../src/lib/colorScale.ts';
import { latToY, lonToX, milesToWorld, xToLon, yToLat } from '../src/lib/mercator.ts';
import type { LonLat } from '../src/api/types.ts';

const route: LonLat[] = [[-90, 40], [-88, 40]];
const points = [{ lat: 40, lon: -90 }, { lat: 40, lon: -89 }, { lat: 40, lon: -88 }];
const options = { radiusMiles: 20 };

describe('mercator', () => {
  it('round-trips coordinates', () => {
    expect(xToLon(lonToX(-87.6))).toBeCloseTo(-87.6);
    expect(yToLat(latToY(41.8))).toBeCloseTo(41.8);
  });
  it('stretches ground distance with latitude', () => {
    expect(milesToWorld(10, 60)).toBeCloseTo(2 * milesToWorld(10, 0));
  });
});

describe('idwWeights', () => {
  it('gives all weight to a coincident point', () => {
    expect(idwWeights([0, 1, 2], 3)).toEqual([1, 0, 0]);
  });
  it('normalises and favours nearer points', () => {
    const [near, far] = idwWeights([1, 2], 4);
    expect(near + far).toBeCloseTo(1);
    expect(near).toBeGreaterThan(far);
  });
  it('averages when every neighbour is on the cutoff', () => {
    expect(idwWeights([2, 2], 2)).toEqual([0.5, 0.5]);
  });
});

describe('corridor grid', () => {
  const grid = buildGrid(points, [route], options)!;

  it('returns null without points', () => {
    expect(buildGrid([], [route], options)).toBeNull();
  });

  it('is limited to the corridor radius', () => {
    const milesNorth = (miles: number) => 40 + miles / 69;
    expect(sampleGrid(grid, [5, 5, 5], -89, milesNorth(15))).not.toBeNull();
    expect(sampleGrid(grid, [5, 5, 5], -89, milesNorth(25))).toBeNull();
    expect(sampleGrid(grid, [5, 5, 5], -100, 40)).toBeNull();
  });

  it('shows values, not point density: a constant field stays constant', () => {
    const crowded = [...points, ...Array.from({ length: 20 }, () => ({ lat: 40.01, lon: -89 }))];
    const dense = buildGrid(crowded, [route], options)!;
    for (const lon of [-89.9, -89, -88.2]) {
      expect(sampleGrid(dense, crowded.map(() => 30), lon, 40)).toBeCloseTo(30, 3);
    }
  });

  it('interpolates between neighbouring points and stays within their range', () => {
    const values = [0, 20, 40];
    expect(sampleGrid(grid, values, -90, 40)).toBeLessThan(3);
    expect(sampleGrid(grid, values, -88, 40)).toBeGreaterThan(37);
    const middle = sampleGrid(grid, values, -89.5, 40)!;
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(20);
  });

  it('paints only corridor pixels', () => {
    const buffer = new Uint8ClampedArray(grid.width * grid.height * 4);
    paintFrame(grid, [4, 4, 4], colorFor('levels'), buffer);
    let painted = 0;
    for (let i = 3; i < buffer.length; i += 4) if (buffer[i] > 0) painted++;
    expect(painted).toBeGreaterThan(0);
    expect(painted).toBeLessThanOrEqual(grid.pixels.length);
    expect(buffer[3]).toBe(0); // the canvas corner is outside the corridor
  });

  it('keeps long trips within the size cap', () => {
    const long = buildGrid([{ lat: 34, lon: -118 }, { lat: 41, lon: -74 }], [[[-118, 34], [-74, 41]]], options)!;
    expect(Math.max(long.width, long.height)).toBeLessThanOrEqual(641);
    expect(long.pixels.length).toBeGreaterThan(0);
  });
});

describe('colour scales', () => {
  it('uses the discrete risk colours for levels', () => {
    expect(colorFor('levels')(2.4).slice(0, 3)).toEqual(hexToRgb('#ee7b11'));
  });
  it('clamps continuous values to the scale ends', () => {
    const wind = colorFor('wind');
    expect(wind(500)).toEqual(wind(55));
    expect(wind(-1)).toEqual(wind(0));
  });
  it('labels values with units or level names', () => {
    expect(formatLayerValue('wind', 31.6)).toBe('Wind 32 mph');
    expect(formatLayerValue('levels', 3.6)).toBe('No Travel risk');
  });
});

describe('risk levels on the heatmap', () => {
  const grid = buildGrid(points, [route], options)!;

  it('never invents a level between two different ones', () => {
    for (let lon = -89.9; lon < -88; lon += 0.05) {
      expect([0, 4]).toContain(sampleGrid(grid, [4, 0, 4], lon, 40, true));
    }
  });
});
