# Backend notes

```
cd backend
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt     # .venv/bin/pip on Linux
python manage.py test planner                     # offline, providers are mocked
python manage.py runserver                        # API on http://127.0.0.1:8000/api/
```

Environment: `SECRET_KEY` (random per process if unset), `DEBUG` (default false),
`ALLOWED_HOSTS` (comma separated, default `localhost,127.0.0.1`). `frontend/dist` is served
at `/` when it exists at startup.

## Production

```
gunicorn config.wsgi --workers 1 --threads 8 --timeout 180
```

Run from `backend/`. Use one worker: the forecast cache and both provider rate limits are
held in process memory. The long timeout covers requests that queue for weather quota.

## Behaviour worth knowing

- The public Valhalla server rejects requests over 1,500 km of straight-line distance. Longer
  trips are routed leg by leg through major interstate cities (`services/hubs.py`) and
  stitched; different city chains give the alternative routes. Each passes through its
  waypoint cities, so it may not be exactly what a single request would return.
- Open-Meteo allows 600 locations per minute. Requests beyond that queue (up to 90 s). A
  2,000-mile trip at 10 miles uses most of a minute's quota, so its heatmap, or a second
  large plan straight after it, can take about a minute.
- The heatmap reuses cached forecasts from a neighbouring 0.1 degree cell (about 7 miles).
  Route checkpoints always use their own cell.
- ETAs are pure driving time. Hours-of-service breaks and traffic are not modelled.
