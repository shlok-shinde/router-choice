"""Trip analysis orchestrator matching blueprint §3.5 contract verbatim."""
from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from django.conf import settings

from routing.data.presets import find_matching_preset, resolve_us_timezone
from routing.domain.corridor import (
    build_corridor_mask_polygon,
    build_corridor_stations,
    compute_corridor_bounds,
)
from routing.domain.geometry import (
    Coord,
    coords_to_geojson_line,
    resample_polyline,
)
from routing.domain.risk_engine import (
    advance_utc_dst_safe,
    compute_route_summary,
    evaluate_checkpoint_risk,
    evaluate_horizon_flags,
    find_earliest_safe_departure,
    interpolate_eta_seconds,
    lookup_hourly_value,
    rank_routes,
    voronoi_weights,
)
from routing.services.routing_service import get_three_routes
from routing.services.weather_service import fetch_weather_batch

logger = logging.getLogger(__name__)

SLIDER_HOURS = 49  # T=0..48 inclusive
BASE_STEP_MILES = 10.0


def _parse_departure_utc(raw_iso: str) -> datetime:
    dt = datetime.fromisoformat(raw_iso.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _find_time_index(times: list[str], target_utc: datetime) -> int:
    """Return index of the hourly timestamp matching target_utc floored to the hour."""
    if not times:
        return 0
    target_str = target_utc.replace(minute=0, second=0, microsecond=0).strftime("%Y-%m-%dT%H:00")
    try:
        return times.index(target_str)
    except ValueError:
        pass
    # Fallback by parsing first timestamp delta
    try:
        t0 = datetime.fromisoformat(times[0]).replace(tzinfo=timezone.utc)
        diff_hr = int(round((target_utc - t0).total_seconds() / 3600.0))
        return max(0, min(len(times) - 1, diff_hr))
    except Exception:
        return 0


def _slice_hourly(
    record: dict[str, Any],
    start_idx: int,
    count: int = 97,
) -> dict[str, list[float | None]]:
    """Extract hourly slice starting at reference_time (covers T=0..48 + 48h shift scan)."""
    def _pad(arr: list[float | None]) -> list[float | None]:
        sliced = list(arr[start_idx : start_idx + count])
        if not sliced:
            return [None]
        return [round(v, 2) if isinstance(v, (int, float)) else None for v in sliced]

    return {
        "wind_mph": _pad(record.get("wind_mph") or []),
        "rain_in_hr": _pad(record.get("rain_in_hr") or []),
        "snow_in_hr": _pad(record.get("snow_in_hr") or []),
    }


def _load_sample_fallback_payload(
    *,
    load_weight_lb: float,
    reference_time_utc: datetime,
) -> dict[str, Any] | None:
    sample_path: Path = settings.FIXTURES_DIR / "sample-corridor-den-slc.json"
    if not sample_path.exists():
        return None
    try:
        with open(sample_path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except Exception as exc:
        logger.warning("Failed to load sample fallback fixture: %s", exc)
        return None

    # Re-score sample payload at caller's exact load_weight_lb
    meta = dict(data.get("meta") or {})
    meta["request_id"] = str(uuid.uuid4())
    meta["data_source"] = "sample_fallback"
    meta["reference_time_utc"] = reference_time_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
    data["meta"] = meta

    metrics: list[dict[str, Any]] = []
    for route in data.get("routes") or []:
        cps = route.get("checkpoints_base_10mi") or []
        for cp in cps:
            wx = cp.get("weather") or {}
            cp["risk"] = evaluate_checkpoint_risk(
                wind_mph=wx.get("wind_mph"),
                rain_in_hr=wx.get("rain_in_hr"),
                snow_in_hr=wx.get("snow_in_hr"),
                load_weight_lb=load_weight_lb,
                weather_missing=wx.get("weather_missing", False),
            )
        summary = compute_route_summary(
            cps,
            float(route["total_miles"]),
            float(route["duration_seconds"]),
            route["id"],
        )
        route["summary"] = summary
        metrics.append(
            {
                "id": route["id"],
                "label": route.get("label", route["id"]),
                "no_travel_miles": summary["miles_by_tier"]["no_travel"],
                "severe_miles": summary["miles_by_tier"]["severe"],
                "high_miles": summary["miles_by_tier"]["high"],
                "weighted_avg_risk": summary["weighted_avg_risk"],
                "duration_min": float(route["duration_seconds"]) / 60.0,
                "distance_miles": float(route["total_miles"]),
            }
        )

    rec = rank_routes(metrics)
    earliest = None
    if rec["all_routes_unsafe"]:
        ref_dt = datetime.fromisoformat(
            data["corridor_heatmap"]["reference_time_utc"].replace("Z", "+00:00")
        )
        earliest = find_earliest_safe_departure(
            data["routes"], ref_dt, load_weight_lb, display_tz="America/Denver"
        )
    data["recommendation"] = {
        "recommended_route_id": rec["recommended_route_id"],
        "all_routes_unsafe": rec["all_routes_unsafe"],
        "deciding_criterion": rec["deciding_criterion"],
        "explanation": rec["explanation"],
        "earliest_safe_departure": earliest,
    }
    return data


def _build_corridor_heatmap(
    stations: list[Coord],
    weather_map: dict[tuple[float, float], dict[str, Any]],
    ref_time_utc: datetime,
    route_coords_list: list[list[Coord]],
) -> dict[str, Any]:
    lons: list[float] = []
    lats: list[float] = []
    wind_mat: list[list[float | None]] = []
    rain_mat: list[list[float | None]] = []
    snow_mat: list[list[float | None]] = []

    for lat, lon in stations:
        rec = weather_map.get((round(lat, 1), round(lon, 1)))
        if not rec or not rec.get("times"):
            continue
        start_idx = _find_time_index(rec["times"], ref_time_utc)

        def _row(arr: list[float | None]) -> list[float | None]:
            out: list[float | None] = []
            for h in range(SLIDER_HOURS):
                idx = min(len(arr) - 1, start_idx + h) if arr else 0
                val = arr[idx] if arr else None
                out.append(round(val, 2) if isinstance(val, (int, float)) else None)
            return out

        lons.append(round(lon, 4))
        lats.append(round(lat, 4))
        wind_mat.append(_row(rec.get("wind_mph") or []))
        rain_mat.append(_row(rec.get("rain_in_hr") or []))
        snow_mat.append(_row(rec.get("snow_in_hr") or []))

    return {
        "hours": SLIDER_HOURS,
        "reference_time_utc": ref_time_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "bounds": compute_corridor_bounds(list(zip(lats, lons))) if lats else [-125, 24, -66, 50],
        "mask_polygon": build_corridor_mask_polygon(route_coords_list),
        "stations": {
            "lon": lons,
            "lat": lats,
            "wind_mph": wind_mat,
            "rain_in_hr": rain_mat,
            "snow_in_hr": snow_mat,
        },
    }


def analyze_trip(
    *,
    origin: dict[str, Any],
    destination: dict[str, Any],
    departure_time_iso: str,
    load_weight_lb: float,
    interval_miles: int = 25,
) -> dict[str, Any]:
    """Run full routing + batched weather + authoritative risk analysis."""
    orig_coord: Coord = (float(origin["lat"]), float(origin["lon"]))
    dest_coord: Coord = (float(destination["lat"]), float(destination["lon"]))
    dep_utc = _parse_departure_utc(departure_time_iso)
    ref_time_utc = dep_utc.replace(minute=0, second=0, microsecond=0)
    origin_tz = resolve_us_timezone(orig_coord[0], orig_coord[1])
    dest_tz = resolve_us_timezone(dest_coord[0], dest_coord[1])

    raw_routes, route_provider, route_cache_hit = get_three_routes(
        orig_coord, dest_coord, load_weight_lb, depart_utc=dep_utc
    )

    # Sample 10-mile base checkpoints for every route
    route_samples: list[list[tuple[float, float, float]]] = []
    all_wx_coords: list[Coord] = []
    route_coords_list: list[list[Coord]] = []

    for r in raw_routes:
        coords: list[Coord] = r["coords"]
        route_coords_list.append(coords)
        sampled = resample_polyline(coords, float(r["total_miles"]), BASE_STEP_MILES)
        route_samples.append(sampled)
        for _, lat, lon in sampled:
            all_wx_coords.append((lat, lon))

    stations = build_corridor_stations(route_coords_list, flank_miles=30.0, max_stations=150)
    all_wx_coords.extend(stations)

    weather_map, wx_cache_hit, wx_ok = fetch_weather_batch(all_wx_coords)

    # Graceful sample fallback for Denver->SLC when live weather API is unreachable
    if not wx_ok or not weather_map:
        if find_matching_preset(orig_coord, dest_coord) == "den-slc" or route_provider == "fallback":
            sample = _load_sample_fallback_payload(
                load_weight_lb=load_weight_lb,
                reference_time_utc=ref_time_utc,
            )
            if sample is not None:
                return sample

    now_utc = datetime.now(timezone.utc)
    forecast_max_utc: str | None = None
    weather_missing_count = 0
    built_routes: list[dict[str, Any]] = []
    metrics: list[dict[str, Any]] = []

    for r, sampled in zip(raw_routes, route_samples):
        distances = [p[0] for p in sampled]
        weights = voronoi_weights(distances)
        total_miles = float(r["total_miles"])
        duration_sec = float(r["duration_seconds"])
        eta_profile = r.get("eta_profile")
        eta_method_used = "proportional_fallback"
        checkpoints: list[dict[str, Any]] = []

        for idx, ((mile, lat, lon), seg_w) in enumerate(zip(sampled, weights)):
            t_sec, eta_method = interpolate_eta_seconds(mile, total_miles, duration_sec, eta_profile)
            eta_method_used = eta_method
            eta_info = advance_utc_dst_safe(
                dep_utc.isoformat(), "UTC", t_sec, dest_tz=resolve_us_timezone(lat, lon)
            )
            eta_dt = dep_utc + timedelta(seconds=t_sec)
            hours_from_now = max(0.0, (eta_dt - now_utc).total_seconds() / 3600.0)

            rec = weather_map.get((round(lat, 1), round(lon, 1)))
            if rec and rec.get("times"):
                times = rec["times"]
                if forecast_max_utc is None:
                    forecast_max_utc = f"{times[-1]}:00Z" if len(times[-1]) == 16 else times[-1]
                t0_str = times[0]
                t0_dt = datetime.fromisoformat(t0_str).replace(tzinfo=timezone.utc)
                frac_hr = (eta_dt - t0_dt).total_seconds() / 3600.0
                api_max_hr = max(0, len(times) - 1)
                horizon = evaluate_horizon_flags(hours_from_now, api_max_hours=api_max_hr)

                w_val, _, w_clamped = lookup_hourly_value(rec["wind_mph"], frac_hr, mode="lerp")
                g_val, _, _ = lookup_hourly_value(rec["wind_gust_mph"], frac_hr, mode="ceiling")
                r_val, _, _ = lookup_hourly_value(rec["rain_in_hr"], frac_hr, mode="ceiling")
                s_val, _, _ = lookup_hourly_value(rec["snow_in_hr"], frac_hr, mode="ceiling")
                t_val, _, _ = lookup_hourly_value(rec["temp_f"], frac_hr, mode="lerp")
                wx_missing = any(v is None for v in (w_val, r_val, s_val))
                is_clamped = horizon["is_forecast_clamped"] or w_clamped
                is_extended = horizon["is_extended_forecast"]

                ref_idx = _find_time_index(times, ref_time_utc)
                hourly_slice = _slice_hourly(rec, ref_idx, count=97)
            else:
                w_val = g_val = r_val = s_val = t_val = None
                wx_missing = True
                is_clamped = False
                is_extended = hours_from_now > 48.0
                hourly_slice = {"wind_mph": [], "rain_in_hr": [], "snow_in_hr": []}

            if wx_missing:
                weather_missing_count += 1

            risk = evaluate_checkpoint_risk(
                wind_mph=w_val,
                rain_in_hr=r_val,
                snow_in_hr=s_val,
                load_weight_lb=load_weight_lb,
                weather_missing=wx_missing,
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
                        "wind_mph": None if w_val is None else round(w_val, 1),
                        "wind_gust_mph": None if g_val is None else round(g_val, 1),
                        "rain_in_hr": None if r_val is None else round(r_val, 2),
                        "snow_in_hr": None if s_val is None else round(s_val, 2),
                        "temp_f": None if t_val is None else round(t_val, 1),
                        "weather_missing": wx_missing,
                        "is_extended_forecast": is_extended,
                        "is_forecast_clamped": is_clamped,
                    },
                    "hourly_slice": hourly_slice,
                    "risk": risk,
                }
            )

        summary = compute_route_summary(checkpoints, total_miles, duration_sec, r["id"])
        compact_profile = eta_profile if eta_profile and len(eta_profile) >= 2 else [
            [0.0, 0.0],
            [round(total_miles, 2), round(duration_sec, 1)],
        ]
        # Keep profile compact (<120 points)
        if len(compact_profile) > 120:
            step = (len(compact_profile) - 1) / 119.0
            compact_profile = [compact_profile[int(round(i * step))] for i in range(119)] + [compact_profile[-1]]

        built_routes.append(
            {
                "id": r["id"],
                "label": r["label"],
                "route_source": r["route_source"],
                "detour_pct": r["detour_pct"],
                "truck_restricted": r["truck_restricted"],
                "total_miles": total_miles,
                "duration_seconds": duration_sec,
                "eta_method": eta_method_used,
                "geometry": coords_to_geojson_line(r["coords"]),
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
    earliest_safe = None
    if rec["all_routes_unsafe"]:
        earliest_safe = find_earliest_safe_departure(
            built_routes,
            ref_time_utc,
            load_weight_lb,
            max_shift_hours=48,
            display_tz=origin_tz,
        )

    heatmap = _build_corridor_heatmap(stations, weather_map, ref_time_utc, route_coords_list)
    data_source = "sample_fallback" if (route_provider == "fallback" and not wx_ok) else (
        "partial_fallback" if route_provider == "fallback" or not wx_ok else "live"
    )

    return {
        "meta": {
            "request_id": str(uuid.uuid4()),
            "provider": route_provider,
            "weather_provider": "open-meteo" if wx_ok else "unavailable",
            "data_source": data_source,
            "cache_hit": {"routes": route_cache_hit, "weather": wx_cache_hit},
            "reference_time_utc": ref_time_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "origin_tz": origin_tz,
            "dest_tz": dest_tz,
            "horizon_hours": 48,
            "forecast_max_utc": forecast_max_utc,
            "weather_missing_count": weather_missing_count,
            "requested_interval_miles": interval_miles,
            "load_weight_lb": load_weight_lb,
        },
        "routes": built_routes,
        "recommendation": {
            "recommended_route_id": rec["recommended_route_id"],
            "all_routes_unsafe": rec["all_routes_unsafe"],
            "deciding_criterion": rec["deciding_criterion"],
            "explanation": rec["explanation"],
            "earliest_safe_departure": earliest_safe,
        },
        "corridor_heatmap": heatmap,
    }
