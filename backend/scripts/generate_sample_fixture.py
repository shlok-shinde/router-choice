"""Generate realistic Denver -> Salt Lake City golden fallback fixture.

Run: uv run python scripts/generate_sample_fixture.py
Produces fixtures/sample-corridor-den-slc.json with:
- 3 realistic highway-like routes (I-80 W, I-70 W / US-6 W, US-40 W)
- 10-mile base checkpoints with exact Voronoi weights & piecewise ETAs
- Physically realistic Wyoming crosswinds (38–52 mph on I-80 W) that flip:
    * 15,000 lb -> I-80 has High & Severe (0 No Travel)
    * 35,000 lb -> I-80 flips Severe -> No Travel (>30,000 lb)! Route B (I-70 W) wins!
    * 45,000 lb -> I-80 also flips High -> Severe (>40,000 lb)!
- Compact 97-hour `hourly_slice` arrays for instant shift scans
- `corridor_heatmap` matrix (<=150 stations x 49 hours) with moving storm front
"""
from __future__ import annotations

import json
import math
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent
sys.path.insert(0, str(BACKEND_DIR))

from routing.data.presets import get_fallback_routes, resolve_us_timezone
from routing.domain.corridor import (
    build_corridor_mask_polygon,
    build_corridor_stations,
    compute_corridor_bounds,
)
from routing.domain.geometry import coords_to_geojson_line, resample_polyline
from routing.domain.risk_engine import (
    advance_utc_dst_safe,
    compute_route_summary,
    evaluate_checkpoint_risk,
    interpolate_eta_seconds,
    lookup_hourly_value,
    rank_routes,
    voronoi_weights,
)


def _wyoming_wind_field(lat: float, lon: float, hour: float) -> float:
    """Realistic moving crosswind jet max centered across I-80 Wyoming (41.3-41.9N, -109..-105W)."""
    storm_lon = -107.6 + 0.08 * (hour - 6.0)  # drifts slowly east
    dist_lat = (lat - 41.65) / 0.52
    dist_lon = (lon - storm_lon) / 1.85
    core = math.exp(-(dist_lat * dist_lat + dist_lon * dist_lon))
    # Peak ~52 mph sustained in Elk Mtn / Rawlins corridor during hours 0-12, easing later
    temporal_wave = 0.62 + 0.38 * math.cos(max(0.0, min(math.pi, (hour - 4.0) / 18.0 * math.pi)))
    ambient = 10.0 + 4.5 * math.sin(hour * 0.18 + lon * 0.7)
    return max(4.0, round(ambient + 42.5 * core * temporal_wave, 1))


def _mountain_snow_field(lat: float, lon: float, hour: float) -> float:
    """Localized I-70 Eisenhower Tunnel / Vail Pass snow band."""
    storm_lon = -106.15 + 0.05 * (hour - 4.0)
    dist_lat = (lat - 39.68) / 0.38
    dist_lon = (lon - storm_lon) / 0.85
    core = math.exp(-(dist_lat * dist_lat + dist_lon * dist_lon))
    intensity = max(0.0, 0.85 * math.exp(-((hour - 6.0) / 14.0) ** 2))
    snow = 1.35 * core * intensity
    return 0.0 if snow < 0.06 else round(snow, 2)


def _wasatch_rain_field(lat: float, lon: float, hour: float) -> float:
    """Light rain / shower band along western Utah US-40 / I-80 approaches."""
    storm_lon = -110.8 + 0.07 * (hour - 10.0)
    dist_lat = (lat - 40.35) / 0.65
    dist_lon = (lon - storm_lon) / 1.1
    core = math.exp(-(dist_lat * dist_lat + dist_lon * dist_lon))
    pulse = max(0.0, math.sin((hour - 2.0) * 0.16))
    rain = 0.28 * core * pulse
    return 0.0 if rain < 0.02 else round(rain, 2)


def _temp_field(lat: float, lon: float, hour: float) -> float:
    base = 34.0 - 2.4 * max(0.0, lat - 39.5)
    diurnal = 8.0 * math.sin((hour - 8.0) / 24.0 * 2.0 * math.pi)
    elev_dip = -9.0 * math.exp(-(((lon + 106.1) / 1.1) ** 2))
    return round(base + diurnal + elev_dip, 1)


def main() -> None:
    ref_utc = datetime(2027, 1, 1, 15, 0, 0, tzinfo=timezone.utc)
    default_load = 35000.0
    origin = (39.7392, -104.9903)
    dest = (40.7608, -111.8910)

    raw_routes = get_fallback_routes(origin, dest)
    # Use clean highway labels matching blueprint Hero #1
    labels = ["via I-80 W", "via I-70 W / US-6 W", "via US-40 W"]
    for r, lbl in zip(raw_routes, labels):
        r["label"] = lbl

    route_coords_list = [r["coords"] for r in raw_routes]
    built_routes = []
    metrics = []

    for r in raw_routes:
        coords = r["coords"]
        total_miles = float(r["total_miles"])
        duration_sec = float(r["duration_seconds"])
        eta_profile = r["eta_profile"]
        sampled = resample_polyline(coords, total_miles, 10.0)
        weights = voronoi_weights([p[0] for p in sampled])
        checkpoints = []

        for idx, ((mile, lat, lon), seg_w) in enumerate(zip(sampled, weights)):
            t_sec, _ = interpolate_eta_seconds(mile, total_miles, duration_sec, eta_profile)
            eta_info = advance_utc_dst_safe(
                ref_utc.isoformat(), "UTC", t_sec, dest_tz=resolve_us_timezone(lat, lon)
            )
            frac_hr = t_sec / 3600.0
            wind_arr = [_wyoming_wind_field(lat, lon, float(h)) for h in range(97)]
            rain_arr = [_wasatch_rain_field(lat, lon, float(h)) for h in range(97)]
            snow_arr = [_mountain_snow_field(lat, lon, float(h)) for h in range(97)]

            w_val, _, _ = lookup_hourly_value(wind_arr, frac_hr, mode="lerp")
            r_val, _, _ = lookup_hourly_value(rain_arr, frac_hr, mode="ceiling")
            s_val, _, _ = lookup_hourly_value(snow_arr, frac_hr, mode="ceiling")
            g_val = round((w_val or 0.0) * 1.28, 1)
            t_val = _temp_field(lat, lon, frac_hr)

            risk = evaluate_checkpoint_risk(
                wind_mph=w_val,
                rain_in_hr=r_val,
                snow_in_hr=s_val,
                load_weight_lb=default_load,
            )
            checkpoints.append(
                {
                    "index": idx,
                    "mile": round(mile, 2),
                    "lat": round(lat, 5),
                    "lon": round(lon, 5),
                    "segment_miles": round(seg_w, 2),
                    "eta_utc": eta_info["eta_utc"],
                    "eta_local": eta_info["eta_local"],
                    "tz_abbr": eta_info["tz_abbr"],
                    "day_offset": eta_info["day_offset"],
                    "weather": {
                        "wind_mph": round(w_val or 0.0, 1),
                        "wind_gust_mph": g_val,
                        "rain_in_hr": round(r_val or 0.0, 2),
                        "snow_in_hr": round(s_val or 0.0, 2),
                        "temp_f": t_val,
                        "weather_missing": False,
                        "is_extended_forecast": False,
                        "is_forecast_clamped": False,
                    },
                    "hourly_slice": {
                        "wind_mph": wind_arr,
                        "rain_in_hr": rain_arr,
                        "snow_in_hr": snow_arr,
                    },
                    "risk": risk,
                }
            )

        summary = compute_route_summary(checkpoints, total_miles, duration_sec, r["id"])
        compact_profile = eta_profile
        if len(compact_profile) > 90:
            step = (len(compact_profile) - 1) / 89.0
            compact_profile = [compact_profile[int(round(i * step))] for i in range(89)] + [compact_profile[-1]]

        built_routes.append(
            {
                "id": r["id"],
                "label": r["label"],
                "route_source": "fallback",
                "detour_pct": r["detour_pct"],
                "truck_restricted": False,
                "total_miles": total_miles,
                "duration_seconds": duration_sec,
                "eta_method": "step_interpolation",
                "geometry": coords_to_geojson_line(coords),
                "eta_profile": compact_profile,
                "checkpoints_base_10mi": checkpoints,
                "summary": summary,
            }
        )
        metrics.append(
            {
                "id": r["id"],
                "label": r["label"],
                "no_travel_miles": summary["miles_by_tier"]["no_travel"],
                "severe_miles": summary["miles_by_tier"]["severe"],
                "high_miles": summary["miles_by_tier"]["high"],
                "weighted_avg_risk": summary["weighted_avg_risk"],
                "duration_min": duration_sec / 60.0,
                "distance_miles": total_miles,
            }
        )

    rec = rank_routes(metrics)

    # Corridor heatmap: <=150 stations x 49 hours
    stations = build_corridor_stations(route_coords_list, flank_miles=30.0, max_stations=120)
    lons = [round(lon, 4) for _, lon in stations]
    lats = [round(lat, 4) for lat, _ in stations]
    wind_mat = [[_wyoming_wind_field(lat, lon, float(h)) for h in range(49)] for lat, lon in stations]
    rain_mat = [[_wasatch_rain_field(lat, lon, float(h)) for h in range(49)] for lat, lon in stations]
    snow_mat = [[_mountain_snow_field(lat, lon, float(h)) for h in range(49)] for lat, lon in stations]

    payload = {
        "meta": {
            "request_id": "sample-den-slc-0001",
            "provider": "fallback",
            "weather_provider": "sample",
            "data_source": "sample_fallback",
            "cache_hit": {"routes": False, "weather": False},
            "reference_time_utc": ref_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "origin_tz": "America/Denver",
            "dest_tz": "America/Denver",
            "horizon_hours": 48,
            "forecast_max_utc": (ref_utc + timedelta(hours=96)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "weather_missing_count": 0,
            "requested_interval_miles": 25,
            "load_weight_lb": default_load,
        },
        "routes": built_routes,
        "recommendation": {
            "recommended_route_id": rec["recommended_route_id"],
            "all_routes_unsafe": rec["all_routes_unsafe"],
            "deciding_criterion": rec["deciding_criterion"],
            "explanation": rec["explanation"],
            "earliest_safe_departure": None,
        },
        "corridor_heatmap": {
            "hours": 49,
            "reference_time_utc": ref_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "bounds": compute_corridor_bounds(stations),
            "mask_polygon": build_corridor_mask_polygon(route_coords_list),
            "stations": {
                "lon": lons,
                "lat": lats,
                "wind_mph": wind_mat,
                "rain_in_hr": rain_mat,
                "snow_in_hr": snow_mat,
            },
        },
    }

    out_path = REPO_ROOT / "fixtures" / "sample-corridor-den-slc.json"
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"))

    size_kb = out_path.stat().st_size / 1024.0
    print(f"Wrote {out_path} ({size_kb:.1f} KB), {len(stations)} heatmap stations")
    for rt in built_routes:
        s = rt["summary"]
        print(f"  {rt['id']} ({rt['label']}): {s['miles_by_tier']} avg={s['weighted_avg_risk']}")
    print(f"  Recommendation @ 35k lb: {rec['recommended_route_id']} — {rec['explanation']}")


if __name__ == "__main__":
    main()
