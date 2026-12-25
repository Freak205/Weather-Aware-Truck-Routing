import { LEVELS, levelMeta } from './risk.ts';

export type HeatLayer = 'levels' | 'wind' | 'rain' | 'snow';
export type Rgba = readonly [number, number, number, number];

interface Stop {
  value: number;
  color: string;
  alpha: number;
}

interface LayerSpec {
  label: string;
  unit: string;
  decimals: number;
  /** Continuous layers only; stops sit on the risk thresholds of the spec. */
  stops?: Stop[];
}

// One hue per variable, light to dark, so more is always darker.
export const LAYERS: Record<HeatLayer, LayerSpec> = {
  levels: { label: 'Risk', unit: '', decimals: 0 },
  wind: {
    label: 'Wind',
    unit: 'mph',
    decimals: 0,
    stops: [
      { value: 0, color: '#e9e3f7', alpha: 110 },
      { value: 25, color: '#b3a1e3', alpha: 180 },
      { value: 35, color: '#8a6fd0', alpha: 210 },
      { value: 45, color: '#5f3fb0', alpha: 230 },
      { value: 55, color: '#35186f', alpha: 245 },
    ],
  },
  rain: {
    label: 'Rain',
    unit: 'in/hr',
    decimals: 2,
    stops: [
      { value: 0, color: '#e3eefb', alpha: 110 },
      { value: 0.1, color: '#9cc5f0', alpha: 175 },
      { value: 0.25, color: '#5a9be0', alpha: 205 },
      { value: 0.5, color: '#2468bd', alpha: 230 },
      { value: 1, color: '#0b3572', alpha: 245 },
    ],
  },
  snow: {
    label: 'Snow',
    unit: 'in/hr',
    decimals: 2,
    stops: [
      { value: 0, color: '#e0f4f6', alpha: 110 },
      { value: 0.5, color: '#8fd3da', alpha: 180 },
      { value: 1, color: '#3fadbb', alpha: 210 },
      { value: 2, color: '#157886', alpha: 230 },
      { value: 3, color: '#06434d', alpha: 245 },
    ],
  },
};

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const TABLE_SIZE = 256;

/** Returns a value -> RGBA function backed by a lookup table (called once per pixel). */
export function colorFor(layer: HeatLayer): (value: number) => Rgba {
  const { stops } = LAYERS[layer];
  if (!stops) {
    const table = LEVELS.map((l): Rgba => [...hexToRgb(l.color), 215]);
    return (value) => table[levelMeta(value).level];
  }
  const max = stops[stops.length - 1].value;
  const table = Array.from({ length: TABLE_SIZE }, (_, i): Rgba => {
    const value = (i / (TABLE_SIZE - 1)) * max;
    const upper = Math.max(1, stops.findIndex((s) => s.value >= value));
    const a = stops[upper - 1];
    const b = stops[upper];
    const t = (value - a.value) / (b.value - a.value);
    const from = hexToRgb(a.color);
    const to = hexToRgb(b.color);
    const mix = (x: number, y: number) => Math.round(x + (y - x) * t);
    return [mix(from[0], to[0]), mix(from[1], to[1]), mix(from[2], to[2]), mix(a.alpha, b.alpha)];
  });
  return (value) => table[Math.round(Math.min(1, Math.max(0, value / max)) * (TABLE_SIZE - 1))];
}

export function formatLayerValue(layer: HeatLayer, value: number): string {
  if (layer === 'levels') {
    const meta = levelMeta(value);
    return `${meta.name} risk`;
  }
  const { decimals, unit, label } = LAYERS[layer];
  return `${label} ${value.toFixed(decimals)} ${unit}`;
}
