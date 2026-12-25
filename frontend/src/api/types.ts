/** Mirrors the contract in docs/SPEC.md. Coordinates are [lon, lat]; times are ISO 8601. */
export type LonLat = [number, number];
export type RiskLevel = 0 | 1 | 2 | 3 | 4;
export type IntervalMiles = 10 | 25 | 50;

export interface Place {
  label: string;
  lat: number;
  lon: number;
}

export interface PlanRequest {
  origin: Place;
  destination: Place;
  departure: string;
  load_lbs: number;
  interval_miles: IntervalMiles;
}

export interface Weather {
  wind_mph: number;
  gust_mph: number;
  rain_in_hr: number;
  snow_in_hr: number;
  temp_f: number;
}

export interface Checkpoint {
  index: number;
  lat: number;
  lon: number;
  mile: number;
  eta: string;
  level: RiskLevel;
  segment_miles: number;
  weather: Weather;
  reasons: string[];
}

export interface MilesByLevel {
  low: number;
  moderate: number;
  high: number;
  severe: number;
  no_travel: number;
}

export interface RouteSummary {
  distance_miles: number;
  duration_hours: number;
  arrival: string;
  miles_by_level: MilesByLevel;
  average_risk: number;
  max_level: RiskLevel;
  no_travel: boolean;
  max_wind_mph: number;
  max_rain_in_hr: number;
  max_snow_in_hr: number;
}

export interface Route {
  id: string;
  name: string;
  rank: number;
  recommended: boolean;
  geometry: LonLat[];
  summary: RouteSummary;
  checkpoints: Checkpoint[];
}

export interface PlanResponse {
  departure: string;
  load_lbs: number;
  interval_miles: IntervalMiles;
  recommended_route_id: string;
  recommendation_reason: string;
  warnings: string[];
  routes: Route[];
}

export interface HeatmapFrame {
  hour: number;
  time: string;
  levels: number[];
  wind: number[];
  rain: number[];
  snow: number[];
}

export interface HeatmapResponse {
  points: { lat: number; lon: number }[];
  frames: HeatmapFrame[];
  spacing_miles: number;
  warnings: string[];
}
