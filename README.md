# Weather-Aware Truck Routing

A React + Django app that helps a truck driver choose a route by the weather they will
actually meet, their load weight and travel time.

## What it does

- Takes origin, destination, departure time and load weight.
- Builds up to 3 truck routes and samples weather every 10, 25 or 50 miles **at the truck's
  estimated arrival time** at each checkpoint.
- Classifies every checkpoint (Low, Moderate, High, Severe, No Travel) and recommends a route.
- Shows routes, checkpoints, ETAs and summaries on a map, with a corridor weather heatmap and a
  0-48 hour forecast slider.

No API keys: [Photon](https://photon.komoot.io) (geocoding),
[Valhalla](https://valhalla1.openstreetmap.de) (truck routing),
[Open-Meteo](https://open-meteo.com) (weather), [OpenFreeMap](https://openfreemap.org) (tiles).


live deployed on - https://weather-aware-truck-routing-flame-delta.vercel.app/
## Run locally

Needs Python 3.12+ and Node 22+. In one PowerShell window:

```powershell
cd backend
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python manage.py runserver
```

In a second:

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. (On macOS/Linux use `.venv/bin/`.)

## Tests

```powershell
cd backend
.venv\Scripts\python manage.py test planner
```

```powershell
cd frontend
npm test
```

## Deploy (Render)

The `Dockerfile` builds the React app and serves it from Django; `render.yaml` describes the
service. In Render: **New > Blueprint**, pick this repository, apply. Run a single gunicorn
worker, because the weather cache and rate limiter live in process memory.

## Risk and recommendation

Thresholds and load rules are in [`risk.py`](backend/planner/services/risk.py), each boundary
unit tested. Routes are ranked by: fewest No Travel miles, fewest Severe miles, fewest High
miles, lowest distance-weighted average risk, shortest travel time.

## Assumptions

- **No Travel ranks first.** The brief's ranking does not mention it; it is worse than Severe.
- Wind classification uses sustained wind. Gusts are shown but do not change the level.
- A checkpoint stands for the road halfway to each neighbouring checkpoint.
- ETAs ignore traffic, fuel stops and hours-of-service breaks.
- Departure is entered and shown in the browser's time zone.

## Known limitations

- Free public services: Open-Meteo allows 600 locations a minute, so a very long trip sampled
  every 10 miles can queue for about a minute.
- The public router limits request length. Longer trips are routed in legs through interstate
  hub cities (US and Canada), so those options may not be the fastest possible.
- If fewer than 3 distinct truck routes exist, the app says so instead of inventing one.

## Layout

```
backend/planner/services/   geocoding, routing, sampling, weather, risk, recommendation, heatmap
frontend/src/               components, map layers, heatmap interpolation
docs/                       SPEC.md (API contract), BACKEND.md (backend notes)
```
