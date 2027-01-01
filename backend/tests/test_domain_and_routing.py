"""Unit tests for Voronoi telescoping, 3-route guarantee, Open-Meteo hygiene, and sample fixture."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from routing.domain.geometry import (
    haversine_miles,
    perpendicular_via_waypoints,
    route_overlap_ratio,
    sample_distances,
)
from routing.domain.risk_engine import (
    compute_route_summary,
    evaluate_checkpoint_risk,
    parse_open_meteo_step,
    rank_routes,
    voronoi_weights,
)
from routing.services.routing_service import ensure_three_routes
from routing.services.weather_service import (
    normalize_open_meteo_response,
    parse_open_meteo_hourly_record,
)

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


@pytest.mark.parametrize("total_miles", [0.02, 5.0, 12.4, 50.0, 100.0, 100.02, 105.0, 521.4, 1423.7])
@pytest.mark.parametrize("step", [10, 25, 50])
def test_voronoi_telescoping_exact(total_miles: float, step: int):
    dists = sample_distances(total_miles, step)
    weights = voronoi_weights(dists)
    assert len(dists) == len(weights)
    assert dists[0] == 0.0
    assert dists[-1] == pytest.approx(total_miles, abs=1e-9)
    assert all(w >= 0.0 for w in weights)
    assert sum(weights) == pytest.approx(total_miles, abs=1e-9)


def test_perpendicular_via_waypoint_clamped_offset():
    line = [(40.0, -105.0), (40.0, -104.0)]  # ~53 miles east
    left, right = perpendicular_via_waypoints(line, 53.0)
    # 0.12 * 53 = 6.36 -> clamped to 15 mi
    d_left = haversine_miles(40.0, -104.5, left[0], left[1])
    d_right = haversine_miles(40.0, -104.5, right[0], right[1])
    assert d_left == pytest.approx(15.0, abs=0.5)
    assert d_right == pytest.approx(15.0, abs=0.5)

    # Very long route: 0.12 * 1000 = 120 -> clamped to 75 mi perpendicular to great-circle midpoint
    p1, p2 = (40.0, -105.0), (40.0, -85.0)
    from routing.domain.geometry import slerp_coord
    gc_mid = slerp_coord(p1, p2, 0.5, haversine_miles(p1[0], p1[1], p2[0], p2[1]))
    long_left, _ = perpendicular_via_waypoints([p1, p2], 1000.0)
    d_long = haversine_miles(gc_mid[0], gc_mid[1], long_left[0], long_left[1])
    assert d_long == pytest.approx(75.0, abs=1.0)


def test_three_route_guarantee_pipeline_dedups_and_fills():
    primary_coords = [(40.0, -105.0 + i * 0.2) for i in range(15)]
    duplicate_coords = [(40.01, -105.0 + i * 0.2) for i in range(15)]  # <1 mi away -> >80% overlap
    north_coords = [(40.0 + (0.6 if 2 < i < 12 else 0.0), -105.0 + i * 0.2) for i in range(15)]
    south_coords = [(40.0 - (0.6 if 2 < i < 12 else 0.0), -105.0 + i * 0.2) for i in range(15)]
    way_too_slow = [(41.5, -105.0 + i * 0.2) for i in range(15)]

    assert route_overlap_ratio(primary_coords, duplicate_coords) >= 0.80
    assert route_overlap_ratio(primary_coords, north_coords) < 0.80

    primary = [
        {"label": "Primary", "route_source": "primary", "truck_restricted": True, "total_miles": 160.0, "duration_seconds": 10000.0, "coords": primary_coords},
        {"label": "Dup", "route_source": "primary", "truck_restricted": True, "total_miles": 161.0, "duration_seconds": 10200.0, "coords": duplicate_coords},
    ]

    def _diversity():
        return [
            {"label": "Too Slow", "route_source": "diversity", "truck_restricted": True, "total_miles": 310.0, "duration_seconds": 25000.0, "coords": way_too_slow},
            {"label": "No Toll", "route_source": "diversity", "truck_restricted": True, "total_miles": 175.0, "duration_seconds": 11200.0, "coords": north_coords},
        ]

    via_called = []

    def _via(pt):
        via_called.append(pt)
        return [
            {"label": "Via South", "route_source": "via_waypoint", "truck_restricted": True, "total_miles": 182.0, "duration_seconds": 11800.0, "coords": south_coords}
        ]

    result = ensure_three_routes(primary, fetch_diversity=_diversity, fetch_via=_via)
    assert len(result) == 3
    assert [r["id"] for r in result] == ["route-a", "route-b", "route-c"]
    assert [r["route_source"] for r in result] == ["primary", "diversity", "via_waypoint"]
    assert via_called  # via-waypoint step executed to obtain the 3rd route
    assert result[0]["detour_pct"] == 0.0
    assert result[1]["detour_pct"] > 0.0


def test_open_meteo_single_vs_list_normalization():
    single = {"hourly": {"time": ["2027-01-01T00:00"], "wind_speed_10m": [12.0], "rain": [0.0], "showers": [0.1], "snowfall": [0.0]}}
    assert len(normalize_open_meteo_response(single)) == 1
    assert len(normalize_open_meteo_response([single, single])) == 2
    rec = parse_open_meteo_hourly_record(single)
    assert rec["rain_in_hr"] == [0.1]
    assert rec["weather_missing"] == [False]


def test_open_meteo_null_and_snow_double_count_guards():
    # Showers null should not wipe valid rain
    step = parse_open_meteo_step(wind_speed_10m=15.0, rain=0.2, showers=None, snowfall=0.0)
    assert step["rain_in_hr"] == pytest.approx(0.2)
    assert step["weather_missing"] is False

    # Missing snowfall must flag weather_missing
    step_missing = parse_open_meteo_step(wind_speed_10m=10.0, rain=0.0, showers=0.0, snowfall=None)
    assert step_missing["weather_missing"] is True
    assert step_missing["snow_in_hr"] is None


def test_sample_den_slc_fixture_integrity_and_weight_flip():
    path = REPO_ROOT / "fixtures" / "sample-corridor-den-slc.json"
    assert path.exists()
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)

    assert data["meta"]["data_source"] == "sample_fallback"
    assert len(data["routes"]) == 3
    heatmap = data["corridor_heatmap"]
    assert heatmap["hours"] == 49
    assert len(heatmap["stations"]["lon"]) <= 150
    assert len(heatmap["stations"]["wind_mph"]) == len(heatmap["stations"]["lon"])
    assert len(heatmap["stations"]["wind_mph"][0]) == 49

    # Verify Voronoi miles sum matches total_miles for every route
    for rt in data["routes"]:
        tiers = rt["summary"]["miles_by_tier"]
        assert sum(tiers.values()) == pytest.approx(rt["total_miles"], abs=0.2)

    # Verify Hero weight-flip on Route A (I-80 W) across 15k -> 35k -> 45k lb
    route_a = data["routes"][0]

    def _route_a_tiers(weight_lb: float) -> dict:
        cps = []
        for cp in route_a["checkpoints_base_10mi"]:
            wx = cp["weather"]
            cps.append(
                {
                    "segment_miles": cp["segment_miles"],
                    "risk": evaluate_checkpoint_risk(
                        wind_mph=wx["wind_mph"],
                        rain_in_hr=wx["rain_in_hr"],
                        snow_in_hr=wx["snow_in_hr"],
                        load_weight_lb=weight_lb,
                    ),
                }
            )
        return compute_route_summary(cps, route_a["total_miles"], route_a["duration_seconds"], "route-a")["miles_by_tier"]

    t15 = _route_a_tiers(15000)
    t35 = _route_a_tiers(35000)
    t45 = _route_a_tiers(45000)
    assert t15["no_travel"] == 0.0 and t15["severe"] > 0.0
    assert t35["no_travel"] > 0.0  # >30,000 lb flipped Severe -> No Travel!
    assert t45["severe"] > 0.0 and t45["high"] < t35["high"]  # >40,000 lb flipped High -> Severe!

    # Recommendation contract matches
    assert data["recommendation"]["recommended_route_id"] in {"route-a", "route-b", "route-c"}
    assert rank_routes(
        [
            {
                "id": r["id"],
                "label": r["label"],
                "no_travel_miles": r["summary"]["miles_by_tier"]["no_travel"],
                "severe_miles": r["summary"]["miles_by_tier"]["severe"],
                "high_miles": r["summary"]["miles_by_tier"]["high"],
                "weighted_avg_risk": r["summary"]["weighted_avg_risk"],
                "duration_min": r["duration_seconds"] / 60.0,
                "distance_miles": r["total_miles"],
            }
            for r in data["routes"]
        ]
    )["recommended_route_id"] == data["recommendation"]["recommended_route_id"]
