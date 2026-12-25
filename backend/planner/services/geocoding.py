"""Place search with Photon, US and Canada first."""
import hashlib

from django.core.cache import cache

from planner.services.http import request_json

PHOTON_URL = "https://photon.komoot.io/api/"
PREFERRED_COUNTRIES = {"US", "CA"}
MAX_RESULTS = 6


def _label(properties):
    name = properties.get("name")
    street = properties.get("street")
    if street and properties.get("housenumber"):
        street = f"{properties['housenumber']} {street}"
    parts = [name, street, properties.get("city"), properties.get("state"),
             properties.get("country")]
    return ", ".join(dict.fromkeys(p for p in parts if p))


def parse_results(payload):
    features = sorted(
        payload.get("features", []),
        key=lambda f: f["properties"].get("countrycode") not in PREFERRED_COUNTRIES,
    )  # stable: keeps Photon's relevance order within each group
    results, seen = [], set()
    for feature in features:
        label = _label(feature["properties"])
        if label and label not in seen:
            seen.add(label)
            lon, lat = feature["geometry"]["coordinates"]
            results.append({"label": label, "lat": lat, "lon": lon})
    return results[:MAX_RESULTS]


def search(query):
    query = " ".join(query.split())[:100]
    if len(query) < 2:
        return []
    key = "geo:" + hashlib.sha256(query.lower().encode()).hexdigest()
    results = cache.get(key)
    if results is None:
        payload = request_json(
            "place search", "GET", PHOTON_URL, timeout=10, attempts=2,
            # No location bias: it outranks major cities with obscure places near the bias point.
            params={"q": query, "limit": 15, "lang": "en"},
        )
        results = parse_results(payload)
        cache.set(key, results, 24 * 3600)
    return results
