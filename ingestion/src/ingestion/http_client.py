"""HTTP requests with bounded retries and optional JSON decoding."""

import math
import time
from contextlib import contextmanager
from typing import Any

import httpx


_request_interval = 0.0
_last_request_start: float | None = None


@contextmanager
def paced_requests(interval: float):
    """Space HTTP attempt starts in a sequential batch, including retries."""
    global _request_interval, _last_request_start
    if not math.isfinite(interval) or interval <= 0:
        raise ValueError("request interval must be positive and finite")
    previous = (_request_interval, _last_request_start)
    _request_interval, _last_request_start = interval, None
    try:
        yield
    finally:
        _request_interval, _last_request_start = previous


def _pace_request() -> None:
    global _last_request_start
    if _request_interval <= 0:
        return
    if _last_request_start is not None:
        remaining = _request_interval - (time.monotonic() - _last_request_start)
        if remaining > 0:
            time.sleep(remaining)
    _last_request_start = time.monotonic()


def request(method: str, url: str, *, data: dict[str, str] | None = None, timeout: float = 20.0, retries: int = 2) -> httpx.Response:
    """Send a request and return its response; ``data`` is form-encoded.

    ``timeout`` is a positive, finite timeout in seconds for each network
    operation, not a total deadline. ``retries`` counts additional attempts.
    Timeouts, network errors, remote protocol errors, and HTTP 408/500/502/503/504
    are retried after 1, 2, 4, ... seconds. Other HTTP errors (including 429)
    fail immediately. Redirects are followed.

    HTTPX exceptions propagate to the caller.
    """
    if not math.isfinite(timeout) or timeout <= 0:
        raise ValueError("timeout must be positive and finite")
    if not isinstance(retries, int) or retries < 0:
        raise ValueError("retries must be a non-negative integer")

    with httpx.Client(timeout=timeout, follow_redirects=True) as client:
        attempt = 0
        while True:
            try:
                _pace_request()
                response = client.request(method, url, data=data)
                response.raise_for_status()
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code not in (408, 500, 502, 503, 504): # 408 (Request Timeout), 500 (Internal Server Error), 502 (Bad Gateway), 503 (Service Unavailable), 504 (Gateway Timeout), 404 (Not Found), 401 (Unauthorized), 429 (Too Many Requests)
                    raise
                if attempt == retries:
                    raise
            except (httpx.TimeoutException, httpx.NetworkError, httpx.RemoteProtocolError):
                if attempt == retries:
                    raise
            else:
                return response

            time.sleep(2**attempt) # Exponential backoff
            attempt += 1


def get_json(url: str, *, timeout: float = 20.0, retries: int = 2) -> Any:
    """GET decoded JSON using :func:`request`'s timeout and retry policy.

    JSON decoding errors propagate immediately without retrying.
    """
    return request("GET", url, timeout=timeout, retries=retries).json()
