"""Authoritative deterministic risk engine for Spotter RouteChoice.

Follows docs/research/03-risk-engine-and-math.md verbatim:
- Decimal half-open intervals matching PDF thresholds (wind >=55 inclusive,
  rain >1.00 strict, snow >3.0 strict).
- Load escalation rules applied directly to user-entered load_weight_lb.
- Open-Meteo rain = rain + (showers or 0), snowfall in inches (never snow_depth),
  null values preserved as None with weather_missing=True.
- Voronoi/midpoint segment weights proven to telescope identically to total_miles.
- Piecewise step-duration ETA interpolation in UTC with zoneinfo DST safety.
- Ceiling-hour bucket lookup for hourly precip/gusts vs linear interpolation for
  sustained wind.
- Lexicographic 6+1 ranking tuple preventing the No Travel ranking inversion.
- Zero-extra-API-call earliest_safe_departure scan (+1..+48h).
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Sequence
from zoneinfo import ZoneInfo

RISK_LABELS: dict[int, str] = {
    0: "Low",
    1: "Moderate",
    2: "High",
    3: "Severe",
    4: "No Travel",
}

FACTOR_PRIORITY: tuple[str, ...] = ("wind+load", "wind", "snow", "rain")

# Exact Decimal constants for gapless classification
_ZERO = Decimal("0")
_W_25 = Decimal("25")
_W_35 = Decimal("35")
_W_45 = Decimal("45")
_W_55 = Decimal("55")

_R_010 = Decimal("0.10")
_R_025 = Decimal("0.25")
_R_050 = Decimal("0.50")
_R_100 = Decimal("1.00")

_S_05 = Decimal("0.5")
_S_10 = Decimal("1.0")
_S_20 = Decimal("2.0")
_S_30 = Decimal("3.0")

_LOAD_30K = Decimal("30000")
_LOAD_40K = Decimal("40000")

CM_TO_INCH = Decimal("1") / Decimal("2.54")
MM_TO_INCH = Decimal("1") / Decimal("25.4")
LB_TO_KG = 0.45359237
LB_TO_METRIC_TON = 0.00045359237
TARE_WEIGHT_LB = 32000.0
MAX_LEGAL_GVW_LB = 80000.0


def _to_dec(value: float | int | str | Decimal) -> Decimal:
    """Convert numeric input to non-negative Decimal without IEEE-754 drift."""
    d = value if isinstance(value, Decimal) else Decimal(str(value))
    return _ZERO if d < _ZERO else d


def classify_wind(wind_mph: float | int | str | Decimal) -> int:
    """Wind (mph): [0,25)->0, [25,35)->1, [35,45)->2, [45,55)->3, [55,+inf)->4."""
    w = _to_dec(wind_mph)
    if w >= _W_55:
        return 4
    if w >= _W_45:
        return 3
    if w >= _W_35:
        return 2
    if w >= _W_25:
        return 1
    return 0


def classify_rain(rain_in_hr: float | int | str | Decimal) -> int:
    """Rain (in/hr): [0,0.10)->0, [0.10,0.25)->1, [0.25,0.50)->2, [0.50,1.00]->3, (1.00,+inf)->4."""
    r = _to_dec(rain_in_hr)
    if r > _R_100:
        return 4
    if r >= _R_050:
        return 3
    if r >= _R_025:
        return 2
    if r >= _R_010:
        return 1
    return 0


def classify_snow(snow_in_hr: float | int | str | Decimal) -> int:
    """Snow (in/hr): [0,0.5)->0, [0.5,1.0)->1, [1.0,2.0)->2, [2.0,3.0]->3, (3.0,+inf)->4."""
    s = _to_dec(snow_in_hr)
    if s > _S_30:
        return 4
    if s >= _S_20:
        return 3
    if s >= _S_10:
        return 2
    if s >= _S_05:
        return 1
    return 0


def apply_load_rule(
    wind_mph: float | int | str | Decimal,
    load_weight_lb: float | int | str | Decimal,
) -> int:
    """Apply PDF load rules strictly using user-entered load_weight_lb.

    - wind >= 55 mph -> No Travel (4) for any load
    - 45 <= wind < 55 mph and load_weight_lb > 30,000 -> No Travel (4)
    - 35 <= wind < 45 mph and load_weight_lb > 40,000 -> Severe (3)
    """
    w = _to_dec(wind_mph)
    m = _to_dec(load_weight_lb)
    base = classify_wind(w)
    if w >= _W_55:
        return 4
    if w >= _W_45 and m > _LOAD_30K:
        return 4
    if w >= _W_35 and m > _LOAD_40K:
        return 3
    return base


def compute_routing_gvw_lb(load_weight_lb: float) -> float:
    """Compute gross vehicle weight ONLY for TomTom/Valhalla truck routing APIs."""
    return min(MAX_LEGAL_GVW_LB, max(0.0, load_weight_lb) + TARE_WEIGHT_LB)


def convert_metric_precip(
    snowfall_cm: float | None = None,
    rain_mm: float | None = None,
) -> dict[str, float | None]:
    """Convert metric fallback precipitation units to exact inches/hr."""
    snow_in = (
        None
        if snowfall_cm is None
        else float((_to_dec(snowfall_cm) * CM_TO_INCH).quantize(Decimal("0.0001")))
    )
    rain_in = (
        None
        if rain_mm is None
        else float((_to_dec(rain_mm) * MM_TO_INCH).quantize(Decimal("0.0001")))
    )
    return {"snow_in_hr": snow_in, "rain_in_hr": rain_in}


def parse_open_meteo_step(
    *,
    wind_speed_10m: float | None,
    rain: float | None,
    showers: float | None,
    snowfall: float | None,
    wind_gusts_10m: float | None = None,
    temperature_2m: float | None = None,
) -> dict[str, Any]:
    """Parse one Open-Meteo hourly sample safely.

    - Never maps raw `precipitation` to rain (prevents double-counting snow SWE).
    - Adds convective `showers` to liquid `rain`.
    - Never silently converts `None` to `0.0`: sets `weather_missing=True`.
    """
    weather_missing = any(v is None for v in (wind_speed_10m, rain, snowfall))
    if rain is None:
        rain_in_hr: float | None = None
    else:
        rain_dec = _to_dec(rain) + _to_dec(showers if showers is not None else 0)
        rain_in_hr = float(rain_dec)

    snow_in_hr = None if snowfall is None else float(_to_dec(snowfall))
    wind_mph = None if wind_speed_10m is None else float(_to_dec(wind_speed_10m))
    gust_mph = None if wind_gusts_10m is None else float(_to_dec(wind_gusts_10m))
    return {
        "wind_mph": wind_mph,
        "wind_gust_mph": gust_mph,
        "rain_in_hr": rain_in_hr,
        "snow_in_hr": snow_in_hr,
        "temp_f": None if temperature_2m is None else float(temperature_2m),
        "weather_missing": weather_missing,
    }


def _wind_band_text(score: int) -> str:
    return {
        0: "<25 mph",
        1: "25–34 mph",
        2: "35–44 mph",
        3: "45–54 mph",
        4: "≥55 mph",
    }[score]


def _rain_band_text(score: int) -> str:
    return {
        0: "<0.10 in/hr",
        1: "0.10–0.24 in/hr",
        2: "0.25–0.49 in/hr",
        3: "0.50–1.00 in/hr",
        4: ">1.00 in/hr",
    }[score]


def _snow_band_text(score: int) -> str:
    return {
        0: "<0.5 in/hr",
        1: "0.5–0.9 in/hr",
        2: "1.0–1.9 in/hr",
        3: "2.0–3.0 in/hr",
        4: ">3.0 in/hr",
    }[score]


def _format_explanation(
    *,
    final_score: int,
    label: str,
    wind_mph: float | None,
    rain_in_hr: float | None,
    snow_in_hr: float | None,
    load_weight_lb: float,
    base_wind_score: int | None,
    load_wind_score: int | None,
    escalated_by_load: bool,
    contributing_factors: list[str],
    weather_missing: bool,
) -> str:
    if weather_missing and (wind_mph is None or rain_in_hr is None or snow_in_hr is None):
        if final_score == 0 or base_wind_score is None:
            return "Weather data unavailable for this checkpoint; risk cannot be verified."
        return (
            f"Partial weather data unavailable; available telemetry triggers {label}."
        )

    w = wind_mph if wind_mph is not None else 0.0
    r = rain_in_hr if rain_in_hr is not None else 0.0
    s = snow_in_hr if snow_in_hr is not None else 0.0

    if final_score == 0:
        return (
            f"Clear/light conditions ({w:.1f} mph wind, "
            f"{r:.2f} in/hr rain, {s:.2f} in/hr snow)."
        )

    if len(contributing_factors) > 1:
        parts: list[str] = []
        for f in contributing_factors:
            if f == "wind+load" and base_wind_score is not None:
                parts.append(
                    f"Wind {w:.1f} mph + {load_weight_lb:,.0f} lb load"
                )
            elif f == "wind":
                parts.append(f"Wind {w:.1f} mph")
            elif f == "snow":
                parts.append(f"Snow {s:.2f} in/hr")
            elif f == "rain":
                parts.append(f"Rain {r:.2f} in/hr")
        return f"{label}: {' and '.join(parts)} both reach {label}."

    dom = contributing_factors[0]
    if dom == "wind+load" and base_wind_score is not None and load_wind_score is not None:
        thresh = ">30,000 lb" if base_wind_score == 3 else ">40,000 lb"
        return (
            f"Wind {w:.1f} mph + {load_weight_lb:,.0f} lb load ({thresh}) "
            f"escalates {RISK_LABELS[base_wind_score]} → {label}."
        )
    if dom == "wind":
        if w >= 55.0:
            return f"Wind {w:.1f} mph triggers No Travel for any load (≥55 mph)."
        return f"Wind {w:.1f} mph triggers {label} ({_wind_band_text(final_score)} threshold)."
    if dom == "rain":
        return f"Rain {r:.2f} in/hr triggers {label} ({_rain_band_text(final_score)} threshold)."
    return f"Snow {s:.2f} in/hr triggers {label} ({_snow_band_text(final_score)} threshold)."


def evaluate_checkpoint_risk(
    *,
    wind_mph: float | None,
    rain_in_hr: float | None,
    snow_in_hr: float | None,
    load_weight_lb: float,
    weather_missing: bool | None = None,
) -> dict[str, Any]:
    """Compute full checkpoint risk breakdown with rule trace explanation.

    Preserves `weather_missing=True` when any primary input is None and never
    silently reports missing weather as `Low (0)`.
    """
    is_missing = bool(weather_missing) or any(
        v is None for v in (wind_mph, rain_in_hr, snow_in_hr)
    )

    base_wind_score = None if wind_mph is None else classify_wind(wind_mph)
    load_wind_score = None if wind_mph is None else apply_load_rule(wind_mph, load_weight_lb)
    rain_score = None if rain_in_hr is None else classify_rain(rain_in_hr)
    snow_score = None if snow_in_hr is None else classify_snow(snow_in_hr)

    present_scores = [
        sc
        for sc in (base_wind_score, load_wind_score, rain_score, snow_score)
        if sc is not None
    ]

    if is_missing and not present_scores:
        return {
            "score": None,
            "label": "Unknown",
            "base_wind_score": None,
            "load_wind_score": None,
            "rain_score": None,
            "snow_score": None,
            "escalated_by_load": False,
            "dominant_factor": "missing",
            "contributing_factors": ["missing"],
            "weather_missing": True,
            "explanation": "Weather data unavailable for this checkpoint; risk cannot be verified.",
        }

    # If a field is missing and remaining fields are all Low (0), DO NOT silently report Low (0)
    max_present = max(present_scores) if present_scores else 0
    if is_missing and max_present == 0:
        return {
            "score": None,
            "label": "Unknown",
            "base_wind_score": base_wind_score,
            "load_wind_score": load_wind_score,
            "rain_score": rain_score,
            "snow_score": snow_score,
            "escalated_by_load": False,
            "dominant_factor": "missing",
            "contributing_factors": ["missing"],
            "weather_missing": True,
            "explanation": "Weather data unavailable for this checkpoint; risk cannot be verified.",
        }

    final_score = max_present
    label = RISK_LABELS[final_score]
    escalated_by_load = (
        base_wind_score is not None
        and load_wind_score is not None
        and load_wind_score > base_wind_score
        and load_wind_score == final_score
    )

    if final_score == 0:
        contributing: list[str] = ["none"]
        dominant = "none"
    else:
        contributing = []
        if load_wind_score is not None and load_wind_score == final_score:
            contributing.append("wind+load" if escalated_by_load else "wind")
        if snow_score is not None and snow_score == final_score:
            contributing.append("snow")
        if rain_score is not None and rain_score == final_score:
            contributing.append("rain")
        dominant = contributing[0] if contributing else "none"

    explanation = _format_explanation(
        final_score=final_score,
        label=label,
        wind_mph=wind_mph,
        rain_in_hr=rain_in_hr,
        snow_in_hr=snow_in_hr,
        load_weight_lb=load_weight_lb,
        base_wind_score=base_wind_score,
        load_wind_score=load_wind_score,
        escalated_by_load=escalated_by_load,
        contributing_factors=contributing,
        weather_missing=is_missing,
    )

    return {
        "score": final_score,
        "label": label,
        "base_wind_score": base_wind_score,
        "load_wind_score": load_wind_score,
        "rain_score": rain_score,
        "snow_score": snow_score,
        "escalated_by_load": escalated_by_load,
        "dominant_factor": dominant,
        "contributing_factors": contributing,
        "weather_missing": is_missing,
        "explanation": explanation,
    }


def voronoi_weights(distances: Sequence[float]) -> list[float]:
    """Compute Voronoi/midpoint segment weights telescoping identically to d[-1] - d[0]."""
    n = len(distances)
    if n == 0:
        return []
    if n == 1:
        return [0.0]
    weights = [0.0] * n
    weights[0] = (distances[1] - distances[0]) / 2.0
    for i in range(1, n - 1):
        weights[i] = (distances[i + 1] - distances[i - 1]) / 2.0
    weights[-1] = (distances[-1] - distances[-2]) / 2.0
    return weights


def weighted_average_risk(
    scores: Sequence[int | None],
    weights: Sequence[float],
) -> float:
    """Compute Voronoi distance-weighted average risk in [0, 4]."""
    num = 0.0
    den = 0.0
    for sc, w in zip(scores, weights):
        if sc is None or w <= 0.0:
            continue
        num += w * float(sc)
        den += w
    return 0.0 if den <= 0.0 else (num / den)


def interpolate_eta_seconds(
    query_mile: float,
    total_miles: float,
    total_seconds: float,
    eta_profile: Sequence[Sequence[float]] | None = None,
) -> tuple[float, str]:
    """Piecewise-linear ETA lookup from normalized (mile, seconds) profile.

    Falls back to proportional T_api * d / L_api when profile is absent or invalid.
    """
    if total_miles <= 0.0 or total_seconds <= 0.0:
        return (0.0, "proportional_fallback")
    if query_mile <= 0.0:
        return (0.0, "step_interpolation" if eta_profile and len(eta_profile) >= 2 else "proportional_fallback")

    if eta_profile and len(eta_profile) >= 2:
        last_mile = eta_profile[-1][0]
        last_sec = eta_profile[-1][1]
        if last_mile > 0.0 and last_sec > 0.0:
            mile_scale = total_miles / last_mile
            sec_scale = total_seconds / last_sec
            norm = [(p[0] * mile_scale, p[1] * sec_scale) for p in eta_profile]
            if query_mile >= norm[-1][0]:
                return (float(norm[-1][1]), "step_interpolation")
            for i in range(len(norm) - 1):
                c0, t0 = norm[i]
                c1, t1 = norm[i + 1]
                if c0 <= query_mile <= c1:
                    span = c1 - c0
                    if span <= 1e-12:
                        return (float(t0), "step_interpolation")
                    frac = (query_mile - c0) / span
                    return (float(t0 + frac * (t1 - t0)), "step_interpolation")

    return (float(total_seconds * min(1.0, query_mile / total_miles)), "proportional_fallback")


def advance_utc_dst_safe(
    departure_local_iso: str,
    origin_tz: str,
    drive_seconds: float,
    dest_tz: str | None = None,
) -> dict[str, Any]:
    """Convert wall-clock local departure in origin IANA TZ to UTC, advance in UTC,
    and format local arrival in dest IANA TZ (DST-safe via stdlib zoneinfo).
    """
    orig_zone = ZoneInfo(origin_tz)
    target_zone = ZoneInfo(dest_tz or origin_tz)

    naive = datetime.fromisoformat(departure_local_iso.replace("Z", ""))
    if naive.tzinfo is not None:
        dep_utc = naive.astimezone(timezone.utc)
        dep_local = dep_utc.astimezone(orig_zone)
    else:
        # Ambiguous fall-back hour defaults to fold=0 (first occurrence)
        dep_local = naive.replace(tzinfo=orig_zone, fold=0)
        dep_utc = dep_local.astimezone(timezone.utc)

    eta_utc = dep_utc + timedelta(seconds=drive_seconds)
    eta_local = eta_utc.astimezone(target_zone)
    day_offset = (eta_local.date() - dep_local.date()).days

    return {
        "departure_utc": dep_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "eta_utc": eta_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "eta_local": eta_local.isoformat(),
        "eta_local_hour": eta_local.hour,
        "eta_local_minute": eta_local.minute,
        "tz_abbr": eta_local.tzname() or "UTC",
        "day_offset": day_offset,
    }


def lookup_hourly_value(
    series: Sequence[float | None],
    fractional_hour: float,
    mode: str = "ceiling",
) -> tuple[float | None, int, bool]:
    """Look up a value from an hourly forecast array.

    - mode="lerp": linear interpolation for instantaneous sustained `wind_speed_10m`.
    - mode="ceiling": ceiling-hour bucket for preceding-hour sums/maxes
      (`rain`, `showers`, `snowfall`, `wind_gusts_10m`).
    Returns (value, clamped_index, was_clamped).
    """
    if not series:
        return (None, 0, True)
    max_idx = len(series) - 1
    if fractional_hour <= 0.0:
        return (series[0], 0, False)
    if fractional_hour >= max_idx:
        return (series[max_idx], max_idx, fractional_hour > max_idx)

    if mode == "lerp":
        h0 = int(math.floor(fractional_hour))
        h1 = min(max_idx, h0 + 1)
        frac = fractional_hour - h0
        v0 = series[h0]
        v1 = series[h1]
        if v0 is None or v1 is None:
            return (None, h0 if frac < 0.5 else h1, False)
        return (float((1.0 - frac) * v0 + frac * v1), h0, False)

    # Ceiling-hour bucket: exact integer stays at h; any fraction inside (h-1, h] maps to ceil(t)
    h_floor = math.floor(fractional_hour)
    idx = h_floor if abs(fractional_hour - h_floor) <= 1e-9 else min(max_idx, math.ceil(fractional_hour))
    return (series[idx], int(idx), False)


def evaluate_horizon_flags(
    hours_from_now: float,
    api_max_hours: int = 168,
) -> dict[str, Any]:
    """Flag extended (>48h) and clamped (>api_max_hours) forecast lookups."""
    is_extended = hours_from_now > 48.0
    is_clamped = hours_from_now > float(api_max_hours)
    lookup_hour = max(0, min(api_max_hours, int(math.ceil(hours_from_now))))
    return {
        "lookup_hour": lookup_hour,
        "is_extended_forecast": is_extended,
        "is_forecast_clamped": is_clamped,
    }


def compute_route_summary(
    checkpoints: Sequence[dict[str, Any]],
    total_miles: float,
    duration_seconds: float,
    route_id: str,
) -> dict[str, Any]:
    """Aggregate Voronoi miles_by_tier, weighted_avg_risk, and 6+1 rank_key."""
    miles_by_tier = {
        "low": 0.0,
        "moderate": 0.0,
        "high": 0.0,
        "severe": 0.0,
        "no_travel": 0.0,
    }
    tier_key = {
        0: "low",
        1: "moderate",
        2: "high",
        3: "severe",
        4: "no_travel",
    }
    scores: list[int | None] = []
    weights: list[float] = []
    missing_miles = 0.0

    for cp in checkpoints:
        w = float(cp.get("segment_miles", 0.0))
        risk = cp.get("risk", {})
        sc = risk.get("score")
        scores.append(sc)
        weights.append(w)
        if sc is None:
            missing_miles += w
        else:
            miles_by_tier[tier_key[int(sc)]] += w

    avg_risk = weighted_average_risk(scores, weights)
    duration_min = duration_seconds / 60.0

    rounded_tiers = {k: round(v, 1) for k, v in miles_by_tier.items()}
    # Preserve exact display sum invariance when no missing weather
    if missing_miles <= 1e-6 and checkpoints:
        diff = round(total_miles - sum(rounded_tiers.values()), 1)
        if abs(diff) >= 0.1:
            dominant_tier = max(rounded_tiers, key=lambda k: rounded_tiers[k])
            rounded_tiers[dominant_tier] = round(rounded_tiers[dominant_tier] + diff, 1)

    rank_key = [
        round(miles_by_tier["no_travel"], 1),
        round(miles_by_tier["severe"], 1),
        round(miles_by_tier["high"], 1),
        round(avg_risk, 3),
        round(duration_min, 1),
        round(total_miles, 1),
        route_id,
    ]
    return {
        "miles_by_tier": rounded_tiers,
        "weighted_avg_risk": round(avg_risk, 3),
        "missing_miles": round(missing_miles, 1),
        "rank_key": rank_key,
    }


def make_rank_key(route_metrics: dict[str, Any]) -> tuple:
    """Build exact 6+1 lexicographic tuple from a route metrics dict."""
    return (
        round(float(route_metrics["no_travel_miles"]), 1),
        round(float(route_metrics["severe_miles"]), 1),
        round(float(route_metrics["high_miles"]), 1),
        round(float(route_metrics["weighted_avg_risk"]), 3),
        round(float(route_metrics["duration_min"]), 1),
        round(float(route_metrics["distance_miles"]), 1),
        str(route_metrics["id"]),
    )


def _format_duration_delta(delta_min: float) -> str:
    m = round(abs(delta_min))
    if m < 1:
        return "same drive time"
    if delta_min > 0:
        return f"+{m} min longer drive"
    return f"{m} min faster"


def _format_duration(minutes: float) -> str:
    total = int(round(minutes))
    h, m = divmod(total, 60)
    if h == 0:
        return f"{m}m"
    return f"{h}h {m:02d}m"


def rank_routes(routes: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Rank route metric dicts and generate transparent deciding explanation."""
    if not routes:
        return {
            "recommended_route_id": None,
            "all_routes_unsafe": False,
            "deciding_criterion": "none",
            "explanation": "No routes available.",
            "ordered_ids": [],
        }

    ordered = sorted(routes, key=make_rank_key)
    winner = ordered[0]
    w_key = make_rank_key(winner)
    all_unsafe = all(round(float(r["no_travel_miles"]), 1) > 0.0 for r in ordered)

    w_label = winner.get("label") or winner["id"]
    if len(ordered) == 1:
        return {
            "recommended_route_id": winner["id"],
            "all_routes_unsafe": all_unsafe,
            "deciding_criterion": "all_unsafe" if all_unsafe else "only_route",
            "explanation": (
                f"Only available route ({w_label}) contains {w_key[0]:.1f} No Travel mi."
                if all_unsafe
                else f"{w_label} selected as the sole available route."
            ),
            "ordered_ids": [winner["id"]],
        }

    runner = ordered[1]
    r_key = make_rank_key(runner)
    r_label = runner.get("label") or runner["id"]
    dur_delta = float(winner["duration_min"]) - float(runner["duration_min"])
    delta_copy = _format_duration_delta(dur_delta)

    if all_unsafe:
        criterion = "all_unsafe"
        explanation = (
            f"No safe route now: {w_label} has fewest No Travel mi "
            f"({w_key[0]:.1f} vs {r_key[0]:.1f} on {r_label}). Consider delaying departure."
        )
    elif w_key[0] < r_key[0]:
        criterion = "no_travel_miles"
        explanation = (
            f"{w_label} recommended: {w_key[0]:.1f} No Travel mi vs "
            f"{r_key[0]:.1f} No Travel mi on {r_label} ({delta_copy})."
        )
    elif w_key[1] < r_key[1]:
        criterion = "severe_miles"
        conj = "despite" if dur_delta > 0 else "and"
        explanation = (
            f"{w_label} chosen: {w_key[1]:.1f} Severe mi vs "
            f"{r_key[1]:.1f} Severe mi on {r_label}, {conj} {delta_copy}."
        )
    elif w_key[2] < r_key[2]:
        criterion = "high_miles"
        explanation = (
            f"{w_label} chosen: tied on Severe mi ({w_key[1]:.1f}), "
            f"fewer High mi ({w_key[2]:.1f} vs {r_key[2]:.1f} on {r_label})."
        )
    elif w_key[3] < r_key[3]:
        criterion = "weighted_avg_risk"
        explanation = (
            f"{w_label} chosen: lower average risk ({w_key[3]:.2f} vs "
            f"{r_key[3]:.2f} on {r_label}); tied on Severe/High miles."
        )
    elif w_key[4] < r_key[4]:
        criterion = "duration_min"
        explanation = (
            f"{w_label} chosen: fastest option ({_format_duration(w_key[4])} vs "
            f"{_format_duration(r_key[4])} on {r_label}) with equivalent weather risk."
        )
    elif w_key[5] < r_key[5]:
        criterion = "distance_miles"
        explanation = (
            f"{w_label} chosen: shortest distance ({w_key[5]:.0f} mi) "
            f"with equivalent risk and travel time."
        )
    else:
        criterion = "id"
        explanation = f"{w_label} chosen: tied across all safety, risk, and timing metrics."

    return {
        "recommended_route_id": winner["id"],
        "all_routes_unsafe": all_unsafe,
        "deciding_criterion": criterion,
        "explanation": explanation,
        "ordered_ids": [r["id"] for r in ordered],
    }


def find_earliest_safe_departure(
    routes: Sequence[dict[str, Any]],
    reference_time_utc: datetime,
    load_weight_lb: float,
    max_shift_hours: int = 48,
    display_tz: str = "UTC",
) -> dict[str, Any] | None:
    """Scan departure shifts +1..+48h using pre-fetched hourly_slice arrays (0 API calls)."""
    zone = ZoneInfo(display_tz)
    for shift_hr in range(1, max_shift_hours + 1):
        for route in routes:
            checkpoints = route.get("checkpoints_base_10mi", [])
            eta_profile = route.get("eta_profile")
            total_miles = float(route.get("total_miles", 0.0))
            total_sec = float(route.get("duration_seconds", 0.0))
            if not checkpoints:
                continue

            has_no_travel = False
            for cp in checkpoints:
                hs = cp.get("hourly_slice") or {}
                wind_arr = hs.get("wind_mph") or []
                rain_arr = hs.get("rain_in_hr") or []
                snow_arr = hs.get("snow_in_hr") or []
                if not wind_arr or not rain_arr or not snow_arr:
                    has_no_travel = True
                    break

                mile = float(cp.get("mile", 0.0))
                t_sec, _ = interpolate_eta_seconds(mile, total_miles, total_sec, eta_profile)
                frac_hr = shift_hr + (t_sec / 3600.0)
                w, _, _ = lookup_hourly_value(wind_arr, frac_hr, mode="lerp")
                r, _, _ = lookup_hourly_value(rain_arr, frac_hr, mode="ceiling")
                s, _, _ = lookup_hourly_value(snow_arr, frac_hr, mode="ceiling")
                risk = evaluate_checkpoint_risk(
                    wind_mph=w,
                    rain_in_hr=r,
                    snow_in_hr=s,
                    load_weight_lb=load_weight_lb,
                )
                if risk["score"] == 4:
                    has_no_travel = True
                    break

            if not has_no_travel:
                dep_utc = reference_time_utc + timedelta(hours=shift_hr)
                dep_local = dep_utc.astimezone(zone)
                return {
                    "shift_hours": shift_hr,
                    "departure_utc": dep_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "departure_local": dep_local.isoformat(),
                    "tz_abbr": dep_local.tzname() or "UTC",
                    "route_id": route["id"],
                    "route_label": route.get("label", route["id"]),
                }
    return None
