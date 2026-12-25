# Weather-Aware Truck Routing: build spec

Shared contract between backend and frontend. The assessment is the source of truth:
React + Django app; user enters origin, destination, departure date/time, load weight.
Generate 3 route options; sample weather every 10/25/50 miles at the truck's ETA at each
checkpoint; classify risk; recommend; show routes, checkpoints, risk levels, ETAs and
summaries on a map; weather heatmap along the corridor with a 0-48 h slider.

Grading: 40% route/weather/risk/recommendation logic, 40% UI/map/heatmap smoothness and
performance, 15% code quality, 5% docs. "Prioritize correctness and clarity over extra features."

## Risk rules

Levels: 0 Low, 1 Moderate, 2 High, 3 Severe, 4 No Travel.

| Condition | Low | Moderate | High | Severe | No Travel |
|---|---|---|---|---|---|
| Wind (mph) | <25 | 25 to <35 | 35 to <45 | 45 to <55 | >=55 |
| Rain (in/hr) | <0.10 | 0.10 to <0.25 | 0.25 to <0.50 | 0.50 to 1.00 inclusive | >1.00 |
| Snow (in/hr) | <0.5 | 0.5 to <1.0 | 1.0 to <2.0 | 2.0 to 3.0 inclusive | >3.0 |

Values are continuous (34.6 mph is Moderate). Load rules (weight strictly greater than):
wind >=55 is No Travel for any load; 45 to <55 and weight >30,000 lb is No Travel;
35 to <45 and weight >40,000 lb is Severe. Checkpoint level = max over all conditions.

## Recommendation

Lexicographic, ascending:
0. Fewest No Travel miles (not in the brief's list; documented assumption, since it is worse than Severe)
1. Fewest Severe miles
2. Fewest High miles
3. Lowest distance-weighted average risk level
4. Shortest travel time

Compare miles rounded to 1 decimal and average risk rounded to 2 decimals, so that float
noise does not stop travel time from ever deciding. Each checkpoint represents the road from
the midpoint with the previous checkpoint to the midpoint with the next, so the per-level
miles sum to the route length. A route with any No Travel miles is flagged; if every route
has some, still rank them but say plainly that travel is not advised.

## Providers (no API keys)

- Geocoding: Photon (https://photon.komoot.io), US/Canada results preferred. Send a generic User-Agent, no personal data.
- Routing: Valhalla public server https://valhalla1.openstreetmap.de/route, costing "truck", `alternates`.
  It often returns fewer than 3: fill up with via-point detours offset sideways from the midpoint,
  rejecting near-duplicates and detours over 1.5x the fastest time. If 3 distinct routes truly
  cannot be found, return what exists plus a warning. Never fabricate a route.
  ETAs come from per-maneuver times, interpolated along the geometry.
- Weather: Open-Meteo (https://api.open-meteo.com/v1/forecast), hourly wind_speed_10m,
  wind_gusts_10m, rain, showers, snowfall, temperature_2m; wind_speed_unit=mph,
  precipitation_unit=inch, timezone=UTC. Precipitation at timestamp T is the sum over the hour
  ENDING at T, so for an ETA take precipitation from the next full hour and wind from the
  nearest hour. rain/hr = rain + showers. Classification uses sustained wind; gusts are shown only.
  Batch multi-location requests, dedupe coordinates on a 0.1 degree grid, cache, handle 429.
  Forecast horizon is 16 days: reject departures past it, and departures more than 1 h in the past.
  An arrival beyond the forecast horizon is an error, never silently "Low".

## API

JSON. Times are ISO 8601 with offset (responses in UTC, "Z"). Coordinates are [lon, lat].
Errors: HTTP 400/502 `{"error": {"code": "...", "message": "human readable", "field": "optional"}}`.

### GET /api/geocode?q=chic
`{"results":[{"label":"Chicago, Illinois, United States","lat":41.8,"lon":-87.6}]}`

### POST /api/plan
Request:
```json
{"origin":{"label":"..","lat":0,"lon":0},"destination":{"label":"..","lat":0,"lon":0},
 "departure":"2026-12-26T08:00:00-06:00","load_lbs":42000,"interval_miles":25}
```
interval_miles is 10, 25 or 50. load_lbs 0 to 80000.

Response:
```json
{"departure":"..Z","load_lbs":42000,"interval_miles":25,
 "recommended_route_id":"r2","recommendation_reason":"plain English comparison",
 "warnings":["..."],
 "routes":[{
   "id":"r1","name":"Route A","rank":2,"recommended":false,
   "geometry":[[lon,lat]],
   "summary":{"distance_miles":0,"duration_hours":0,"arrival":"..Z",
              "miles_by_level":{"low":0,"moderate":0,"high":0,"severe":0,"no_travel":0},
              "average_risk":0.42,"max_level":2,"no_travel":false,
              "max_wind_mph":0,"max_rain_in_hr":0,"max_snow_in_hr":0},
   "checkpoints":[{"index":0,"lat":0,"lon":0,"mile":0,"eta":"..Z","level":0,
                   "segment_miles":12.5,
                   "weather":{"wind_mph":0,"gust_mph":0,"rain_in_hr":0,"snow_in_hr":0,"temp_f":0},
                   "reasons":["Wind 38 mph with 42,000 lb load: Severe"]}]
 }]}
```
Checkpoints include mile 0 and the destination.

### POST /api/heatmap
Separate call so routes render first. Request:
`{"departure":"..","load_lbs":42000,"routes":[[[lon,lat],...], ...]}` (geometries from /api/plan).
Response (all frames at once so the slider never calls the server):
```json
{"points":[{"lat":0,"lon":0}],
 "frames":[{"hour":0,"time":"..Z","levels":[0],"wind":[0],"rain":[0],"snow":[0]}],
 "spacing_miles":25, "warnings":[]}
```
49 frames (hours 0..48 after departure, hour-rounded). Arrays are parallel to `points`.
Points cover a corridor roughly 40 miles wide around all routes, capped at about 400 points
(widen spacing for long trips). Hours beyond the forecast horizon are omitted, with a warning.

## Layout

```
backend/   Django project; app "planner"; services split: geocoding, routing, weather, risk,
           sampling, recommendation, heatmap. Pure logic has no I/O and is unit tested.
frontend/  Vite + React + TypeScript + MapLibre GL (OpenFreeMap tiles, no key).
```
Production: one service. `npm run build` outputs `frontend/dist`; Django serves it with
WhiteNoise at `/`, API under `/api/`. Dev: Vite on 5173 proxies `/api` to Django on 8000.
Departure is entered and displayed in the browser's local time zone, and the UI says which.
