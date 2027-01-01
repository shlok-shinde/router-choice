"""Execute all 30 golden test vectors (T01-T30) from fixtures/risk-rule-vectors.json."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from routing.domain.geometry import sample_distances
from routing.domain.risk_engine import (
    RISK_LABELS,
    advance_utc_dst_safe,
    classify_rain,
    classify_snow,
    classify_wind,
    convert_metric_precip,
    evaluate_checkpoint_risk,
    evaluate_horizon_flags,
    find_earliest_safe_departure,
    interpolate_eta_seconds,
    lookup_hourly_value,
    parse_open_meteo_step,
    rank_routes,
    voronoi_weights,
    weighted_average_risk,
)

FIXTURE_PATH = Path(__file__).resolve().parent.parent.parent / "fixtures" / "risk-rule-vectors.json"


def _load_vectors() -> list[dict]:
    with open(FIXTURE_PATH, "r", encoding="utf-8") as fh:
        return json.load(fh)["vectors"]


VECTORS = _load_vectors()
VECTOR_MAP = {v["id"]: v for v in VECTORS}


def test_all_30_vectors_present():
    assert len(VECTORS) == 30
    expected_ids = {f"T{i:02d}" for i in range(1, 31)}
    assert set(VECTOR_MAP.keys()) == expected_ids


@pytest.mark.parametrize("vector_id", [f"T{i:02d}" for i in range(1, 31)])
def test_golden_vector(vector_id: str):
    vec = VECTOR_MAP[vector_id]
    vtype = vec["type"]
    inp = vec["input"]

    if vtype == "wind_series":
        for c in inp["cases"]:
            sc = classify_wind(c["wind_mph"])
            assert sc == c["expected_score"], f"{vector_id}: wind={c['wind_mph']}"
            assert RISK_LABELS[sc] == c["expected_label"]

    elif vtype == "rain_series":
        for c in inp["cases"]:
            sc = classify_rain(c["rain_in_hr"])
            assert sc == c["expected_score"], f"{vector_id}: rain={c['rain_in_hr']}"
            assert RISK_LABELS[sc] == c["expected_label"]

    elif vtype == "snow_series":
        for c in inp["cases"]:
            sc = classify_snow(c["snow_in_hr"])
            assert sc == c["expected_score"], f"{vector_id}: snow={c['snow_in_hr']}"
            assert RISK_LABELS[sc] == c["expected_label"]

    elif vtype == "checkpoint_risk":
        rain_val = inp.get("rain_in_hr", 0.0)
        if "rain_a" in inp and "rain_b" in inp:
            # Explicit IEEE-754 float trap check (0.1 + 0.15)
            rain_val = inp["rain_a"] + inp["rain_b"]
        res = evaluate_checkpoint_risk(
            wind_mph=inp["wind_mph"],
            rain_in_hr=rain_val,
            snow_in_hr=inp["snow_in_hr"],
            load_weight_lb=inp["load_weight_lb"],
        )
        exp = vec["expected"]
        for k, v in exp.items():
            assert res[k] == v, f"{vector_id} mismatch on {k}: got {res[k]!r}, expected {v!r}"

    elif vtype == "checkpoint_pair":
        for c in inp["cases"]:
            res = evaluate_checkpoint_risk(
                wind_mph=c["wind_mph"],
                rain_in_hr=c["rain_in_hr"],
                snow_in_hr=c["snow_in_hr"],
                load_weight_lb=c["load_weight_lb"],
            )
            for k, v in c["expected"].items():
                assert res[k] == v, f"{vector_id} ({c}) mismatch on {k}: {res[k]!r} != {v!r}"

    elif vtype == "open_meteo_parse":
        parsed = parse_open_meteo_step(
            wind_speed_10m=inp["wind_speed_10m"],
            rain=inp["rain"],
            showers=inp["showers"],
            snowfall=inp["snowfall"],
        )
        exp = vec["expected"]
        assert parsed["rain_in_hr"] == pytest.approx(exp["rain_in_hr"], abs=1e-6)
        assert parsed["snow_in_hr"] == pytest.approx(exp["snow_in_hr"], abs=1e-6)
        assert parsed["weather_missing"] is exp["weather_missing"]
        assert classify_rain(parsed["rain_in_hr"]) == exp["rain_score"]
        assert classify_snow(parsed["snow_in_hr"]) == exp["snow_score"]

    elif vtype == "metric_conversion":
        conv = convert_metric_precip(
            snowfall_cm=inp["snowfall_cm"],
            rain_mm=inp["rain_mm"],
        )
        exp = vec["expected"]
        assert conv["snow_in_hr"] == pytest.approx(exp["snow_in_hr"], abs=1e-4)
        assert conv["rain_in_hr"] == pytest.approx(exp["rain_in_hr"], abs=1e-4)
        assert classify_snow(conv["snow_in_hr"]) == exp["snow_score"]
        assert classify_rain(conv["rain_in_hr"]) == exp["rain_score"]

    elif vtype == "voronoi_weights":
        total = inp["total_miles"]
        exp = vec["expected"]
        for step in inp["steps"]:
            dists = sample_distances(total, step)
            ws = voronoi_weights(dists)
            assert sum(ws) == pytest.approx(exp["sum"], abs=1e-9)
            if step == 50:
                assert dists == exp["step_50_distances"]
                assert ws == pytest.approx(exp["step_50_weights"], abs=1e-9)

    elif vtype == "sample_distances":
        dists = sample_distances(inp["total_miles"], inp["step_miles"])
        exp = vec["expected"]
        assert dists == pytest.approx(exp["distances"], abs=1e-6)
        if "weights" in exp:
            ws = voronoi_weights(dists)
            assert ws == pytest.approx(exp["weights"], abs=1e-6)

    elif vtype == "weighted_avg_risk":
        ws = voronoi_weights(inp["distances"])
        avg = weighted_average_risk(inp["scores"], ws)
        exp = vec["expected"]
        assert ws == pytest.approx(exp["weights"], abs=1e-6)
        assert avg == pytest.approx(exp["weighted_avg_risk"], abs=exp["tolerance"])

    elif vtype == "piecewise_eta":
        sec, method = interpolate_eta_seconds(
            inp["query_mile"],
            inp["eta_profile"][-1][0],
            inp["eta_profile"][-1][1],
            inp["eta_profile"],
        )
        exp = vec["expected"]
        assert method == "step_interpolation"
        assert sec == pytest.approx(exp["eta_seconds"], abs=exp["tolerance"])
        assert sec / 60.0 == pytest.approx(exp["eta_minutes"], abs=0.05)

    elif vtype == "eta_fallback":
        sec, method = interpolate_eta_seconds(
            inp["query_mile"],
            inp["total_miles"],
            inp["total_seconds"],
            eta_profile=None,
        )
        exp = vec["expected"]
        assert method == exp["eta_method"]
        assert sec == pytest.approx(exp["eta_seconds"], abs=1e-6)

    elif vtype == "dst_advance":
        orig_tz = inp.get("timezone") or inp.get("origin_timezone")
        dest_tz = inp.get("dest_timezone") or orig_tz
        res = advance_utc_dst_safe(
            inp["departure_local"],
            orig_tz,
            inp["drive_seconds"],
            dest_tz=dest_tz,
        )
        exp = vec["expected"]
        for k, v in exp.items():
            assert res[k] == v, f"{vector_id} mismatch on {k}: {res[k]!r} != {v!r}"

    elif vtype == "temporal_lookup":
        w_arr = [None] * 15
        sn_arr = [None] * 15
        g_arr = [None] * 15
        for k, v in inp["wind_series"].items():
            w_arr[int(k)] = v
        for k, v in inp["snow_series"].items():
            sn_arr[int(k)] = v
        for k, v in inp["gust_series"].items():
            g_arr[int(k)] = v
        w_val, _, _ = lookup_hourly_value(w_arr, inp["fraction_hour"], mode="lerp")
        sn_val, _, _ = lookup_hourly_value(sn_arr, inp["fraction_hour"], mode="ceiling")
        g_val, _, _ = lookup_hourly_value(g_arr, inp["fraction_hour"], mode="ceiling")
        exp = vec["expected"]
        assert w_val == pytest.approx(exp["wind_mph"], abs=1e-6)
        assert sn_val == pytest.approx(exp["snow_in_hr"], abs=1e-6)
        assert g_val == pytest.approx(exp["wind_gust_mph"], abs=1e-6)

    elif vtype == "horizon_flag":
        res = evaluate_horizon_flags(inp["hours_from_now"], api_max_hours=inp["api_max_hours"])
        assert res == vec["expected"]

    elif vtype == "route_ranking":
        res = rank_routes(inp["routes"])
        exp = vec["expected"]
        assert res["recommended_route_id"] == exp["winner_id"]
        assert res["deciding_criterion"] == exp["deciding_criterion"]
        assert res["all_routes_unsafe"] is exp["all_routes_unsafe"]

    elif vtype == "all_unsafe_shift":
        ref = datetime(2027, 1, 1, 15, 0, 0, tzinfo=timezone.utc)
        safe_hr = inp["safe_at_shift_hour"]
        # Route A & C stay No Travel forever; Route B clears at T=+6h
        routes = []
        for rid in ("route-a", "route-b", "route-c"):
            wind_arr = [
                18.0 if (rid == inp["safe_route_id"] and h >= safe_hr) else 60.0
                for h in range(49)
            ]
            routes.append(
                {
                    "id": rid,
                    "label": rid,
                    "total_miles": 100.0,
                    "duration_seconds": 3600.0,
                    "eta_profile": [[0.0, 0.0], [100.0, 3600.0]],
                    "checkpoints_base_10mi": [
                        {
                            "mile": 0.0,
                            "hourly_slice": {
                                "wind_mph": wind_arr,
                                "rain_in_hr": [0.0] * 49,
                                "snow_in_hr": [0.0] * 49,
                            },
                        }
                    ],
                }
            )
        rank = rank_routes(
            [
                {"id": "route-a", "no_travel_miles": 50.0, "severe_miles": 0.0, "high_miles": 0.0, "weighted_avg_risk": 2.0, "duration_min": 60.0, "distance_miles": 100.0},
                {"id": "route-b", "no_travel_miles": 60.0, "severe_miles": 0.0, "high_miles": 0.0, "weighted_avg_risk": 2.4, "duration_min": 65.0, "distance_miles": 100.0},
                {"id": "route-c", "no_travel_miles": 70.0, "severe_miles": 0.0, "high_miles": 0.0, "weighted_avg_risk": 2.8, "duration_min": 70.0, "distance_miles": 100.0},
            ]
        )
        assert rank["all_routes_unsafe"] is vec["expected"]["all_routes_unsafe"]
        earliest = find_earliest_safe_departure(routes, ref, inp["load_weight_lb"], display_tz="America/Denver")
        assert earliest is not None
        assert earliest["shift_hours"] == vec["expected"]["earliest_safe_departure_shift_hours"]
        assert earliest["route_id"] == vec["expected"]["earliest_safe_departure_route_id"]
        assert earliest["departure_utc"] == (ref + timedelta(hours=safe_hr)).strftime("%Y-%m-%dT%H:%M:%SZ")

    elif vtype == "missing_weather":
        parsed = parse_open_meteo_step(
            wind_speed_10m=inp["wind_speed_10m"],
            rain=inp["rain"],
            showers=inp["showers"],
            snowfall=inp["snowfall"],
        )
        risk = evaluate_checkpoint_risk(
            wind_mph=parsed["wind_mph"],
            rain_in_hr=parsed["rain_in_hr"],
            snow_in_hr=parsed["snow_in_hr"],
            load_weight_lb=inp["load_weight_lb"],
            weather_missing=parsed["weather_missing"],
        )
        assert parsed["weather_missing"] is True
        assert parsed["wind_mph"] is None
        assert risk["weather_missing"] is True
        assert risk["label"] != "Low"
        assert risk["score"] is None
    else:
        pytest.fail(f"Unknown vector type: {vtype}")
