import type { HeatmapResponse, LonLat, Place, PlanRequest, PlanResponse } from './types.ts';

export class ApiError extends Error {
  readonly code: string;
  readonly field?: string;

  constructor(message: string, code: string, field?: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.field = field;
  }
}

export const isAbort = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'AbortError';

async function request<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 'network');
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (isAbort(error)) throw error;
    body = undefined;
  }

  if (!response.ok || body === undefined) {
    const detail = (body as { error?: { message?: string; code?: string; field?: string } } | undefined)?.error;
    throw new ApiError(
      detail?.message ?? `The server returned an unexpected response (HTTP ${response.status}).`,
      detail?.code ?? 'bad_response',
      detail?.field,
    );
  }
  return body as T;
}

const post = <T>(url: string, payload: unknown, signal: AbortSignal) =>
  request<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

export async function geocode(query: string, signal: AbortSignal): Promise<Place[]> {
  const body = await request<{ results: Place[] }>(`/api/geocode?q=${encodeURIComponent(query)}`, { signal });
  return body.results;
}

export const planRoutes = (payload: PlanRequest, signal: AbortSignal) =>
  post<PlanResponse>('/api/plan', payload, signal);

export const fetchHeatmap = (
  payload: { departure: string; load_lbs: number; routes: LonLat[][] },
  signal: AbortSignal,
) => post<HeatmapResponse>('/api/heatmap', payload, signal);
