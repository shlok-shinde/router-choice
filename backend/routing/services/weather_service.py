"""Open-Meteo batched weather service (<=60 coords/GET, 30m 0.1-deg cell cache).

Critical guarantees:
- forecast_days=7, wind_speed_unit=mph, precipitation_unit=inch, timezone=UTC
- Uses rain + (showers or 0.0), NEVER raw precipitation (avoids snow SWE double-count)
- Uses snowfall (inches new snow), NEVER snow_depth
- Preserves None values (sets weather_missing=True), NEVER defaults null to 0.0
- Normalizes single-coord dict vs multi-coord list responses
"""
from __future__ import annotations

import logging
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Any, Sequence

import httpx
from django.conf import settings
from django.core.cache import cache

from routing.domain.geometry import Coord
from routing.domain.risk_engine import parse_open_meteo_step

logger = logging.getLogger(__name__)

CHUNK_SIZE = 40
HOURLY_VARS = "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall,temperature_2m"
HTTP_HEADERS = {"User-Agent": "SpotterRouteChoice/1.0 (weather-aware truck routing)"}
CIRCUIT_KEY = "wx:open_meteo_429_circuit"
CIRCUIT_TTL_SECONDS = 300  # 5m fast-fail so browser rescue hydrates in <1s


class _RateLimitedError(Exception):
    pass


def _cell_key(lat: float, lon: float, cycle_hour: str) -> str:
    return f"wx:{round(lat, 1):.1f}:{round(lon, 1):.1f}:{cycle_hour}"


def normalize_open_meteo_response(payload: Any) -> list[dict[str, Any]]:
    """Normalize single-coord JSON object vs multi-coord JSON array."""
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        return [payload]
    return []


def parse_open_meteo_hourly_record(record: dict[str, Any]) -> dict[str, Any]:
    """Parse one Open-Meteo location payload into clean hourly arrays."""
    hourly = record.get("hourly") or {}
    times: list[str] = list(hourly.get("time") or [])
    n = len(times)
    w_raw = hourly.get("wind_speed_10m") or [None] * n
    g_raw = hourly.get("wind_gusts_10m") or [None] * n
    r_raw = hourly.get("rain") or [None] * n
    sh_raw = hourly.get("showers") or [None] * n
    sn_raw = hourly.get("snowfall") or [None] * n
    t_raw = hourly.get("temperature_2m") or [None] * n

    wind_mph: list[float | None] = []
    wind_gust_mph: list[float | None] = []
    rain_in_hr: list[float | None] = []
    snow_in_hr: list[float | None] = []
    temp_f: list[float | None] = []
    missing_flags: list[bool] = []

    for i in range(n):
        step = parse_open_meteo_step(
            wind_speed_10m=w_raw[i] if i < len(w_raw) else None,
            wind_gusts_10m=g_raw[i] if i < len(g_raw) else None,
            rain=r_raw[i] if i < len(r_raw) else None,
            showers=sh_raw[i] if i < len(sh_raw) else None,
            snowfall=sn_raw[i] if i < len(sn_raw) else None,
            temperature_2m=t_raw[i] if i < len(t_raw) else None,
        )
        wind_mph.append(step["wind_mph"])
        wind_gust_mph.append(step["wind_gust_mph"])
        rain_in_hr.append(step["rain_in_hr"])
        snow_in_hr.append(step["snow_in_hr"])
        temp_f.append(step["temp_f"])
        missing_flags.append(step["weather_missing"])

    return {
        "times": times,
        "wind_mph": wind_mph,
        "wind_gust_mph": wind_gust_mph,
        "rain_in_hr": rain_in_hr,
        "snow_in_hr": snow_in_hr,
        "temp_f": temp_f,
        "weather_missing": missing_flags,
    }


def _fetch_chunk(coords: Sequence[Coord]) -> list[dict[str, Any]]:
    lats = ",".join(f"{lat:.2f}" for lat, _ in coords)
    lons = ",".join(f"{lon:.2f}" for _, lon in coords)
    params = {
        "latitude": lats,
        "longitude": lons,
        "hourly": HOURLY_VARS,
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "temperature_unit": "fahrenheit",
        "timezone": "UTC",
        "forecast_days": 7,
        "models": "best_match",
    }
    timeout = httpx.Timeout(
        connect=settings.HTTP_CONNECT_TIMEOUT,
        read=settings.HTTP_READ_TIMEOUT,
        write=6.0,
        pool=4.0,
    )
    last_exc: Exception | None = None
    for attempt in range(2):
        try:
            resp = httpx.get(
                settings.OPEN_METEO_BASE_URL,
                params=params,
                headers=HTTP_HEADERS,
                timeout=timeout,
            )
            if resp.status_code == 429:
                raise _RateLimitedError("Open-Meteo HTTP 429 (shared IP rate-limited)")
            if resp.status_code in (500, 502, 503, 504) and attempt == 0:
                time.sleep(0.35)
                continue
            resp.raise_for_status()
            records = normalize_open_meteo_response(resp.json())
            return [parse_open_meteo_hourly_record(r) for r in records]
        except _RateLimitedError:
            raise
        except Exception as exc:
            last_exc = exc
            if attempt == 0:
                time.sleep(0.35)
    assert last_exc is not None
    raise last_exc


def fetch_weather_batch(
    coords: Sequence[Coord],
) -> tuple[dict[tuple[float, float], dict[str, Any]], bool, bool]:
    """Fetch 7-day hourly weather for deduplicated coordinates.

    Returns (mapping[(rounded_lat_1, rounded_lon_1)] -> parsed_record, cache_hit, ok).
    """
    if not coords:
        return ({}, True, True)

    cycle_hour = datetime.now(timezone.utc).strftime("%Y%m%d%H")
    unique_cells: dict[tuple[float, float], Coord] = {}
    for lat, lon in coords:
        ck = (round(lat, 1), round(lon, 1))
        if ck not in unique_cells:
            unique_cells[ck] = (round(lat, 2), round(lon, 2))

    result: dict[tuple[float, float], dict[str, Any]] = {}
    missing_keys: list[tuple[float, float]] = []

    for ck in unique_cells:
        cached = cache.get(_cell_key(ck[0], ck[1], cycle_hour))
        if cached is not None:
            result[ck] = cached
        else:
            missing_keys.append(ck)

    if not missing_keys:
        return (result, True, True)

    if cache.get(CIRCUIT_KEY):
        logger.info("Open-Meteo 429 circuit open; fast-failing so browser can rescue")
        return (result, len(result) > 0, False)

    cache_hit = len(result) > 0 and len(missing_keys) < len(unique_cells)
    chunks = [missing_keys[i : i + CHUNK_SIZE] for i in range(0, len(missing_keys), CHUNK_SIZE)]

    ok = True
    failed_chunks = 0
    with ThreadPoolExecutor(max_workers=min(2, len(chunks))) as pool:
        future_map = {
            pool.submit(_fetch_chunk, [unique_cells[k] for k in chunk]): chunk
            for chunk in chunks
        }
        for fut in as_completed(future_map):
            chunk_keys = future_map[fut]
            try:
                records = fut.result()
                for ck, rec in zip(chunk_keys, records):
                    result[ck] = rec
                    cache.set(
                        _cell_key(ck[0], ck[1], cycle_hour),
                        rec,
                        timeout=settings.CACHE_TTL_WEATHER,
                    )
            except _RateLimitedError as exc:
                failed_chunks += 1
                cache.set(CIRCUIT_KEY, True, timeout=CIRCUIT_TTL_SECONDS)
                logger.warning("Open-Meteo 429 tripped fast-fail circuit (%ds): %s", CIRCUIT_TTL_SECONDS, exc)
                for pending_fut in future_map:
                    pending_fut.cancel()
                break
            except Exception as exc:
                failed_chunks += 1
                logger.warning("Open-Meteo chunk fetch failed: %s", exc)

    if failed_chunks > 0:
        ok = False

    return (result, cache_hit, ok)
