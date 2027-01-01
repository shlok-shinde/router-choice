"""Geocoding autocomplete service: bundled top-80 US hubs -> Geoapify -> Photon."""
from __future__ import annotations

import hashlib
import logging
from typing import Any

import httpx
from django.conf import settings
from django.core.cache import cache

from routing.data.presets import load_us_hubs

logger = logging.getLogger(__name__)


def _match_bundled_hubs(query: str, limit: int = 6) -> list[dict[str, Any]]:
    q = query.strip().lower()
    if not q:
        return []
    hubs = load_us_hubs()
    prefix: list[dict[str, Any]] = []
    contains: list[dict[str, Any]] = []
    for h in hubs:
        label_l = h["label"].lower()
        city_l = h["city"].lower()
        if city_l.startswith(q) or label_l.startswith(q):
            prefix.append(h)
        elif q in label_l:
            contains.append(h)
    results = (prefix + contains)[:limit]
    return [
        {
            "label": item["label"],
            "lat": item["lat"],
            "lon": item["lon"],
            "state": item["state"],
            "country": "us",
            "source": "bundled",
        }
        for item in results
    ]


def _query_geoapify(query: str, country: str, limit: int) -> list[dict[str, Any]]:
    api_key = settings.GEOAPIFY_API_KEY
    if not api_key:
        return []
    params = {
        "text": query,
        "limit": limit,
        "format": "json",
        "apiKey": api_key,
    }
    if country:
        params["filter"] = f"countrycode:{country.lower()}"
    timeout = httpx.Timeout(
        connect=settings.HTTP_CONNECT_TIMEOUT,
        read=min(6.0, settings.HTTP_READ_TIMEOUT),
        write=4.0,
        pool=4.0,
    )
    resp = httpx.get(
        "https://api.geoapify.com/v1/geocode/autocomplete",
        params=params,
        timeout=timeout,
    )
    resp.raise_for_status()
    data = resp.json()
    out: list[dict[str, Any]] = []
    for row in data.get("results", []):
        lat = row.get("lat")
        lon = row.get("lon")
        if lat is None or lon is None:
            continue
        label = row.get("formatted") or row.get("city") or query
        out.append(
            {
                "label": label,
                "lat": round(float(lat), 5),
                "lon": round(float(lon), 5),
                "state": row.get("state_code") or row.get("state") or "",
                "country": (row.get("country_code") or country or "us").lower(),
                "source": "geoapify",
            }
        )
    return out


def _query_photon(query: str, country: str, limit: int) -> list[dict[str, Any]]:
    params: dict[str, Any] = {"q": query, "limit": limit, "lang": "en"}
    if country.lower() == "us":
        # Soft US CONUS bbox bias
        params["bbox"] = "-125.0,24.0,-66.0,50.0"
    timeout = httpx.Timeout(
        connect=min(3.0, settings.HTTP_CONNECT_TIMEOUT),
        read=min(5.0, settings.HTTP_READ_TIMEOUT),
        write=3.0,
        pool=3.0,
    )
    resp = httpx.get(
        "https://photon.komoot.io/api/",
        params=params,
        headers={"User-Agent": "SpotterRouteChoice/1.0"},
        timeout=timeout,
    )
    resp.raise_for_status()
    data = resp.json()
    out: list[dict[str, Any]] = []
    for feat in data.get("features", []):
        coords = (feat.get("geometry") or {}).get("coordinates") or []
        props = feat.get("properties") or {}
        if len(coords) < 2:
            continue
        cc = (props.get("countrycode") or "").lower()
        if country and cc and cc != country.lower():
            continue
        name = props.get("name") or props.get("city") or ""
        state = props.get("state") or ""
        city = props.get("city") or ""
        parts = [p for p in [name, city if city and city != name else "", state] if p]
        label = ", ".join(parts) or query
        out.append(
            {
                "label": label,
                "lat": round(float(coords[1]), 5),
                "lon": round(float(coords[0]), 5),
                "state": state,
                "country": cc or country or "us",
                "source": "photon",
            }
        )
    return out


def autocomplete_locations(query: str, country: str = "us", limit: int = 6) -> dict[str, Any]:
    """Return location suggestions: bundled hubs first (0 ms), then Geoapify -> Photon."""
    norm_q = query.strip().lower()
    if len(norm_q) < 2:
        return {"query": query, "results": [], "cache_hit": False, "source": "none"}

    bundled = _match_bundled_hubs(norm_q, limit=limit)
    if len(bundled) >= limit or (len(norm_q) < 3 and bundled):
        return {"query": query, "results": bundled[:limit], "cache_hit": True, "source": "bundled"}

    key_hash = hashlib.sha256(f"{country.lower()}:{norm_q}".encode("utf-8")).hexdigest()[:24]
    cache_key = f"geo:{key_hash}"
    cached = cache.get(cache_key)
    if cached is not None:
        return {"query": query, "results": cached[:limit], "cache_hit": True, "source": "cache"}

    remote: list[dict[str, Any]] = []
    source = "bundled"
    if len(norm_q) >= 3:
        if settings.GEOAPIFY_API_KEY:
            try:
                remote = _query_geoapify(query.strip(), country, limit)
                source = "geoapify"
            except Exception as exc:
                logger.warning("Geoapify autocomplete failed: %s", exc)
        if not remote:
            try:
                remote = _query_photon(query.strip(), country, limit)
                source = "photon"
            except Exception as exc:
                logger.warning("Photon autocomplete failed: %s", exc)

    # Merge bundled first, deduplicating near-identical coords
    merged: list[dict[str, Any]] = list(bundled)
    for item in remote:
        if any(
            abs(item["lat"] - b["lat"]) < 0.05 and abs(item["lon"] - b["lon"]) < 0.05
            for b in merged
        ):
            continue
        merged.append(item)
        if len(merged) >= limit:
            break

    cache.set(cache_key, merged, timeout=settings.CACHE_TTL_GEOCODE)
    return {"query": query, "results": merged[:limit], "cache_hit": False, "source": source}
