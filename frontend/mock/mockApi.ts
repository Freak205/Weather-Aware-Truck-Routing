/** Dev-only fake of the API in docs/SPEC.md (`npm run dev:mock`). Never part of the build. */
import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';
import type {
  Checkpoint, HeatmapResponse, LonLat, MilesByLevel, PlanRequest, PlanResponse, RiskLevel, Route,
} from '../src/api/types.ts';

const PLACES = [
  { label: 'Chicago, Illinois, United States', lat: 41.8781, lon: -87.6298 },
  { label: 'Denver, Colorado, United States', lat: 39.7392, lon: -104.9903 },
  { label: 'Dallas, Texas, United States', lat: 32.7767, lon: -96.797 },
  { label: 'St. Louis, Missouri, United States', lat: 38.627, lon: -90.1994 },
];
const HOUR = 3_600_000;
const MPH = 52;
const KEYS: (keyof MilesByLevel)[] = ['low', 'moderate', 'high', 'severe', 'no_travel'];

const distance = (a: LonLat, b: LonLat) =>
  Math.hypot((b[0] - a[0]) * 69 * Math.cos(((a[1] + b[1]) * Math.PI) / 360), (b[1] - a[1]) * 69);

/** A synthetic storm drifting east, so frames visibly change. */
function weatherAt(lon: number, lat: number, hours: number) {
  const storm = Math.exp(-(((lon + 98 - hours * 0.18) / 3.5) ** 2) - ((lat - 40) / 4) ** 2);
  return {
    wind_mph: 8 + 52 * storm,
    gust_mph: 14 + 66 * storm,
    rain_in_hr: lat < 39.5 ? 0.8 * storm : 0,
    snow_in_hr: lat >= 39.5 ? 2.4 * storm : 0,
    temp_f: 44 - (lat - 38) * 3,
  };
}

function levelFor(w: ReturnType<typeof weatherAt>): RiskLevel {
  const wind = w.wind_mph >= 55 ? 4 : w.wind_mph >= 45 ? 3 : w.wind_mph >= 35 ? 2 : w.wind_mph >= 25 ? 1 : 0;
  const snow = w.snow_in_hr > 3 ? 4 : w.snow_in_hr >= 2 ? 3 : w.snow_in_hr >= 1 ? 2 : w.snow_in_hr >= 0.5 ? 1 : 0;
  return Math.max(wind, snow) as RiskLevel;
}

function plan(request: PlanRequest): PlanResponse {
  const a: LonLat = [request.origin.lon, request.origin.lat];
  const b: LonLat = [request.destination.lon, request.destination.lat];
  const start = new Date(request.departure).getTime();

  const routes: Route[] = [0, 3, -3].map((bend, r) => {
    const geometry: LonLat[] = Array.from({ length: 401 }, (_, i) => {
      const t = i / 400;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + bend * Math.sin(Math.PI * t)];
    });
    const miles = geometry.slice(1).reduce((sum, p, i) => sum + distance(geometry[i], p), 0);
    const count = Math.max(2, Math.ceil(miles / request.interval_miles) + 1);
    const checkpoints: Checkpoint[] = Array.from({ length: count }, (_, i) => {
      const mile = Math.min(miles, i * request.interval_miles);
      const [lon, lat] = geometry[Math.round((mile / miles) * 400)];
      const weather = weatherAt(lon, lat, mile / MPH);
      const level = levelFor(weather);
      return {
        index: i, lat, lon, mile, level, weather,
        eta: new Date(start + (mile / MPH) * HOUR).toISOString(),
        segment_miles: i === 0 || i === count - 1 ? request.interval_miles / 2 : request.interval_miles,
        reasons: level ? [`Wind ${Math.round(weather.wind_mph)} mph, snow ${weather.snow_in_hr.toFixed(1)} in/h`] : [],
      };
    });
    const byLevel: MilesByLevel = { low: 0, moderate: 0, high: 0, severe: 0, no_travel: 0 };
    for (const cp of checkpoints) byLevel[KEYS[cp.level]] += cp.segment_miles;
    return {
      id: `r${r + 1}`, name: `Route ${'ABC'[r]}`, rank: 0, recommended: false, geometry, checkpoints,
      summary: {
        distance_miles: miles, duration_hours: miles / MPH,
        arrival: new Date(start + (miles / MPH) * HOUR).toISOString(),
        miles_by_level: byLevel,
        average_risk: checkpoints.reduce((s, c) => s + c.level, 0) / count,
        max_level: Math.max(...checkpoints.map((c) => c.level)) as RiskLevel,
        no_travel: byLevel.no_travel > 0,
        max_wind_mph: Math.max(...checkpoints.map((c) => c.weather.wind_mph)),
        max_rain_in_hr: Math.max(...checkpoints.map((c) => c.weather.rain_in_hr)),
        max_snow_in_hr: Math.max(...checkpoints.map((c) => c.weather.snow_in_hr)),
      },
    };
  });

  const ranked = [...routes].sort((x, y) => {
    const m = (v: Route) => v.summary.miles_by_level;
    return m(x).no_travel - m(y).no_travel || m(x).severe - m(y).severe || m(x).high - m(y).high
      || x.summary.average_risk - y.summary.average_risk || x.summary.duration_hours - y.summary.duration_hours;
  });
  ranked.forEach((route, i) => {
    route.rank = i + 1;
    route.recommended = i === 0;
  });
  return {
    departure: new Date(start).toISOString(), load_lbs: request.load_lbs, interval_miles: request.interval_miles,
    recommended_route_id: ranked[0].id,
    recommendation_reason: `${ranked[0].name} has the least exposure to dangerous conditions (mock data).`,
    warnings: ['Mock data: not a real forecast.'],
    routes,
  };
}

function heatmap(body: { departure: string; routes: LonLat[][] }): HeatmapResponse {
  const points: { lat: number; lon: number }[] = [];
  for (const route of body.routes) {
    for (let i = 0; i < route.length; i += 25) {
      for (const offset of [-0.25, 0, 0.25]) points.push({ lon: route[i][0], lat: route[i][1] + offset });
    }
  }
  const start = Math.floor(new Date(body.departure).getTime() / HOUR) * HOUR;
  const frames = Array.from({ length: 49 }, (_, hour) => {
    const all = points.map((p) => weatherAt(p.lon, p.lat, hour));
    return {
      hour, time: new Date(start + hour * HOUR).toISOString(),
      levels: all.map(levelFor), wind: all.map((w) => w.wind_mph),
      rain: all.map((w) => w.rain_in_hr), snow: all.map((w) => w.snow_in_hr),
    };
  });
  return { points, frames, spacing_miles: 25, warnings: [] };
}

async function readJson(req: IncomingMessage) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return JSON.parse(raw);
}

export function mockApi(): Plugin {
  return {
    name: 'mock-api',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        let body: unknown;
        if (url.pathname === '/geocode') {
          const q = (url.searchParams.get('q') ?? '').toLowerCase();
          body = { results: PLACES.filter((p) => p.label.toLowerCase().includes(q)) };
        } else if (url.pathname === '/plan') body = plan(await readJson(req));
        else if (url.pathname === '/heatmap') body = heatmap(await readJson(req));
        else res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(body ?? { error: { code: 'not_found', message: 'Unknown endpoint' } }));
      });
    },
  };
}
