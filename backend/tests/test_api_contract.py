"""DRF API contract tests (mocked external HTTP + fallback mode + validation)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient


@pytest.fixture(autouse=True)
def _clear_cache():
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def client() -> APIClient:
    return APIClient()


def test_health_endpoint(client: APIClient):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["cache"] in {"redis", "locmem"}
    assert "providers" in body


def test_presets_endpoint(client: APIClient):
    resp = client.get("/api/presets")
    assert resp.status_code == 200
    presets = resp.json()["presets"]
    assert len(presets) == 4
    ids = {p["id"] for p in presets}
    assert ids == {"den-slc", "chi-buf", "atl-chi", "dal-den"}


def test_geocode_autocomplete_bundled_instant(client: APIClient):
    resp = client.get("/api/geocode/autocomplete?q=den&country=us")
    assert resp.status_code == 200
    body = resp.json()
    assert any("Denver" in r["label"] for r in body["results"])
    assert body["results"][0]["source"] == "bundled"


def test_analyze_validation_errors(client: APIClient):
    now = datetime.now(timezone.utc)
    # Invalid interval
    resp = client.post(
        "/api/trips/analyze",
        {
            "origin": {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903},
            "destination": {"label": "Salt Lake City, UT", "lat": 40.7608, "lon": -111.8910},
            "departure_time": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "load_weight_lb": 35000,
            "interval_miles": 15,
        },
        format="json",
    )
    assert resp.status_code == 400
    assert "error" in resp.json()

    # Negative load weight
    resp2 = client.post(
        "/api/trips/analyze",
        {
            "origin": {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903},
            "destination": {"label": "Salt Lake City, UT", "lat": 40.7608, "lon": -111.8910},
            "departure_time": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "load_weight_lb": -500,
            "interval_miles": 25,
        },
        format="json",
    )
    assert resp2.status_code == 400
    assert "error" in resp2.json()


def test_analyze_mocked_live_contract(client: APIClient):
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    times = [(now + timedelta(hours=h)).strftime("%Y-%m-%dT%H:00") for h in range(168)]

    fake_routes = [
        {
            "id": "route-a",
            "label": "via I-80 W",
            "route_source": "primary",
            "detour_pct": 0.0,
            "truck_restricted": True,
            "total_miles": 120.0,
            "duration_seconds": 7200.0,
            "coords": [(39.7392, -104.9903), (40.5, -107.0), (40.7608, -111.8910)],
            "eta_profile": [[0.0, 0.0], [60.0, 3600.0], [120.0, 7200.0]],
        },
        {
            "id": "route-b",
            "label": "via I-70 W",
            "route_source": "primary",
            "detour_pct": 8.0,
            "truck_restricted": True,
            "total_miles": 130.0,
            "duration_seconds": 7776.0,
            "coords": [(39.7392, -104.9903), (39.3, -108.5), (40.7608, -111.8910)],
            "eta_profile": [[0.0, 0.0], [65.0, 3888.0], [130.0, 7776.0]],
        },
        {
            "id": "route-c",
            "label": "via US-40 W",
            "route_source": "via_waypoint",
            "detour_pct": 12.0,
            "truck_restricted": True,
            "total_miles": 135.0,
            "duration_seconds": 8064.0,
            "coords": [(39.7392, -104.9903), (40.1, -108.0), (40.7608, -111.8910)],
            "eta_profile": [[0.0, 0.0], [67.5, 4032.0], [135.0, 8064.0]],
        },
    ]

    def _fake_wx(coords):
        out = {}
        for lat, lon in coords:
            ck = (round(lat, 1), round(lon, 1))
            wind = 48.0 if lat > 40.3 else 12.0
            out[ck] = {
                "times": times,
                "wind_mph": [wind] * 168,
                "wind_gust_mph": [wind + 10.0] * 168,
                "rain_in_hr": [0.0] * 168,
                "snow_in_hr": [0.0] * 168,
                "temp_f": [32.0] * 168,
                "weather_missing": [False] * 168,
            }
        return (out, False, True)

    with (
        patch("routing.services.analyzer.get_three_routes", return_value=(fake_routes, "tomtom", False)),
        patch("routing.services.analyzer.fetch_weather_batch", side_effect=_fake_wx),
    ):
        resp = client.post(
            "/api/trips/analyze",
            {
                "origin": {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903},
                "destination": {"label": "Salt Lake City, UT", "lat": 40.7608, "lon": -111.8910},
                "departure_time": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "load_weight_lb": 35000,
                "interval_miles": 25,
            },
            format="json",
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["meta"]["provider"] == "tomtom"
    assert body["meta"]["data_source"] == "live"
    assert len(body["routes"]) == 3
    assert body["recommendation"]["recommended_route_id"] == "route-b"
    assert body["corridor_heatmap"]["hours"] == 49
    assert len(body["corridor_heatmap"]["stations"]["lon"]) <= 150
    # Route A had 48 mph wind with 35k lb -> escalated to No Travel
    assert body["routes"][0]["summary"]["miles_by_tier"]["no_travel"] > 0.0
    # Check required checkpoint fields
    cp0 = body["routes"][0]["checkpoints_base_10mi"][0]
    for key in ("index", "mile", "lat", "lon", "segment_miles", "eta_utc", "eta_local", "tz_abbr", "day_offset", "weather", "hourly_slice", "risk"):
        assert key in cp0


def test_analyze_falls_back_to_sample_when_weather_unavailable(client: APIClient):
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    with (
        patch("routing.services.analyzer.get_three_routes", return_value=([], "fallback", False)),
        patch("routing.services.analyzer.fetch_weather_batch", return_value=({}, False, False)),
    ):
        resp = client.post(
            "/api/trips/analyze",
            {
                "origin": {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903},
                "destination": {"label": "Salt Lake City, UT", "lat": 40.7608, "lon": -111.8910},
                "departure_time": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "load_weight_lb": 35000,
                "interval_miles": 25,
            },
            format="json",
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body["meta"]["data_source"] == "sample_fallback"
    assert len(body["routes"]) == 3


def test_cors_settings_allow_credentials_false():
    from django.conf import settings

    assert settings.CORS_ALLOW_CREDENTIALS is False
    assert "http://localhost:5173" in settings.CORS_ALLOWED_ORIGINS
    assert len(settings.CORS_ALLOWED_ORIGIN_REGEXES) >= 1
