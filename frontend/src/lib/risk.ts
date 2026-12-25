import type { MilesByLevel, RiskLevel } from '../api/types.ts';

export interface LevelMeta {
  level: RiskLevel;
  key: keyof MilesByLevel;
  name: string;
  /** Fill colour. Lightness varies as well as hue, and the level number/name is always shown too. */
  color: string;
  /** Readable text colour on top of `color`. */
  ink: string;
}

export const LEVELS: readonly LevelMeta[] = [
  { level: 0, key: 'low', name: 'Low', color: '#0f8a6a', ink: '#ffffff' },
  { level: 1, key: 'moderate', name: 'Moderate', color: '#f2c200', ink: '#1b1b1b' },
  { level: 2, key: 'high', name: 'High', color: '#ee7b11', ink: '#1b1b1b' },
  { level: 3, key: 'severe', name: 'Severe', color: '#cf2238', ink: '#ffffff' },
  { level: 4, key: 'no_travel', name: 'No Travel', color: '#57187d', ink: '#ffffff' },
];

export function levelMeta(level: number): LevelMeta {
  const index = Math.min(4, Math.max(0, Math.round(level)));
  return LEVELS[index];
}
