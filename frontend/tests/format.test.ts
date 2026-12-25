import { describe, expect, it } from 'vitest';
import {
  formatDateTime, formatDuration, formatMiles, nextFullHour, toIsoWithOffset, toLocalInputValue,
} from '../src/lib/format.ts';
import { fieldFromServer, parseLoad, validateForm, type FormValues } from '../src/lib/validation.ts';
import { levelMeta } from '../src/lib/risk.ts';

describe('format', () => {
  it('formats distance and duration', () => {
    expect(formatMiles(12.34)).toBe('12.3 mi');
    expect(formatMiles(1234.5)).toBe('1,235 mi');
    expect(formatMiles(0)).toBe('0 mi');
    expect(formatDuration(0.5)).toBe('30 min');
    expect(formatDuration(2.999)).toBe('3 h 00 min');
    expect(formatDuration(14.25)).toBe('14 h 15 min');
  });
  it('formats times in a given zone', () => {
    expect(formatDateTime('2026-12-26T14:00:00Z', 'America/Chicago')).toBe('Sat, Dec 26, 8:00 AM');
  });
  it('defaults to the next full hour', () => {
    expect(toLocalInputValue(nextFullHour(new Date(2026, 11, 31, 23, 10)))).toBe('2027-01-01T00:00');
    expect(toLocalInputValue(nextFullHour(new Date(2026, 5, 1, 9, 0)))).toBe('2026-06-01T10:00');
  });
  it('produces ISO strings with an offset that denote the same instant', () => {
    const date = new Date(2026, 11, 26, 8, 0);
    const iso = toIsoWithOffset(date);
    expect(iso).toMatch(/^2026-12-26T08:00:00[+-]\d{2}:\d{2}$/);
    expect(new Date(iso).getTime()).toBe(date.getTime());
  });
});

describe('validation', () => {
  const now = new Date(2026, 11, 25, 12, 0);
  const valid: FormValues = {
    origin: { label: 'A', lat: 1, lon: 1 },
    destination: { label: 'B', lat: 2, lon: 2 },
    departure: '2026-12-25T13:00',
    load: '42,000',
  };

  it('accepts a complete form', () => {
    expect(validateForm(valid, now)).toEqual({});
  });
  it('flags missing places, past and too-distant departures, and overweight loads', () => {
    const errors = validateForm({ ...valid, origin: null, departure: '2026-12-25T10:00', load: '90000' }, now);
    expect(Object.keys(errors).sort()).toEqual(['departure', 'load', 'origin']);
    expect(validateForm({ ...valid, departure: '2027-01-20T10:00' }, now).departure).toMatch(/forecast/);
    expect(validateForm({ ...valid, destination: valid.origin }, now).destination).toBeDefined();
  });
  it('parses load weights strictly', () => {
    expect(parseLoad('0')).toBe(0);
    expect(parseLoad(' 30,000 ')).toBe(30000);
    expect(parseLoad('-5')).toBeNull();
    expect(parseLoad('1e4')).toBeNull();
    expect(parseLoad('')).toBeNull();
  });
  it('maps server field names', () => {
    expect(fieldFromServer('load_lbs')).toBe('load');
    expect(fieldFromServer('origin.lat')).toBe('origin');
    expect(fieldFromServer('routes')).toBeNull();
    expect(fieldFromServer(undefined)).toBeNull();
  });
  it('clamps risk levels', () => {
    expect(levelMeta(9).name).toBe('No Travel');
    expect(levelMeta(-1).name).toBe('Low');
  });
});
