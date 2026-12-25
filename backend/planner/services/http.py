"""One polite HTTP helper for all providers: timeouts, limited retries, clear errors."""
import logging
import time

import requests

from planner.errors import ApiError

log = logging.getLogger(__name__)

USER_AGENT = "weather-truck-router/1.0"
RETRY_STATUSES = {429, 500, 502, 503, 504}
MAX_RETRY_AFTER = 10

_session = requests.Session()
_session.headers["User-Agent"] = USER_AGENT


class ProviderRejected(ApiError):
    """The provider understood the request and refused it (HTTP 4xx)."""


def request_json(service, method, url, *, timeout=20, attempts=3, sleep=time.sleep,
                 before_attempt=None, **kwargs):
    problem = "did not respond"
    for attempt in range(attempts):
        if before_attempt:
            before_attempt()
        delay = 2 ** attempt
        try:
            response = _session.request(method, url, timeout=timeout, **kwargs)
            if response.status_code < 400:
                return response.json()
        except requests.Timeout:
            problem = "timed out"
        except (requests.RequestException, ValueError):
            problem = "could not be reached or sent an invalid reply"
        else:
            if response.status_code not in RETRY_STATUSES:
                raise ProviderRejected(
                    "provider_rejected",
                    f"The {service} service rejected the request: {_reason(response)}",
                    status=502,
                )
            if response.status_code == 429:
                problem = "is rate limiting us (try again in a minute)"
                retry_after = response.headers.get("Retry-After", "")
                if retry_after.isdigit():
                    delay = min(int(retry_after), MAX_RETRY_AFTER)
            else:
                problem = f"returned error {response.status_code}"
        log.warning("%s %s (attempt %d/%d)", service, problem, attempt + 1, attempts)
        if attempt + 1 < attempts:
            sleep(delay)
    raise ApiError("provider_unavailable", f"The {service} service {problem}.", status=502)


def _reason(response):
    try:
        body = response.json()
        return str(body.get("error") or body.get("reason") or body.get("message"))[:200]
    except (ValueError, AttributeError):
        return f"HTTP {response.status_code}"
