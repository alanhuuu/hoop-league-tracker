"""HTTP GET requests with JSON decoding and bounded retries."""

import math
import time
from typing import Any

import httpx


def get_json(url: str, *, timeout: float = 20.0, retries: int = 2) -> Any:
    """GET a URL and return its decoded JSON value.

    ``timeout`` is a positive, finite timeout in seconds for each network
    operation, not a total deadline. ``retries`` counts additional attempts.
    Timeouts, network errors, remote protocol errors, and HTTP 408/500/502/503/504
    are retried after 1, 2, 4, ... seconds. Other HTTP errors (including 429)
    and invalid JSON fail immediately. Redirects are followed.

    HTTPX exceptions and JSON decoding errors propagate to the caller.
    """
    if not math.isfinite(timeout) or timeout <= 0:
        raise ValueError("timeout must be positive and finite")
    if not isinstance(retries, int) or retries < 0:
        raise ValueError("retries must be a non-negative integer")

    with httpx.Client(timeout=timeout, follow_redirects=True) as client:
        attempt = 0
        while True:
            try:
                response = client.get(url) # "response" object contains information like ".status_code", ".headers", ".text", .json(), etc.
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
                return response.json()

            time.sleep(2**attempt) # Exponential backoff
            attempt += 1
