"""Truck-aware routing service with 3-Route Guarantee pipeline.

Provider chain:
  TomTom (travelMode=truck, vehicleWeight = min(80000, load+32000) lb in kg)
  -> Stadia Valhalla (costing="truck", weight in metric tons)
  -> Public OSRM (alternatives=3, flagged truck_restricted=False)
  -> Deterministic preset geometry fallback
"""
from __future__ import annotations

import logging
import time
from datetime import datetime, timezone
from typing import Any, Callable, Sequence

import httpx
from django.conf import settings
from django.core.cache import cache

from routing.data.presets import get_fallback_routes
from routing.domain.geometry import (
    Coord,
    decode_polyline,
    perpendicular_via_waypoints,
    route_overlap_ratio,
    simplify_coords,
)
from routing.domain.risk_engine import (
    LB_TO_KG,
    LB_TO_METRIC_TON,
    compute_routing_gvw_lb,
)

logger = logging.getLogger(__name__)

MAX_DETOUR_RATIO = 1.75
OVERLAP_THRESHOLD = 0.80
OVERLAP_TOLERANCE_MILES = 5.0
METERS_PER_MILE = 1609.344


def _http_client() -> httpx.Client:
    timeout = httpx.Timeout(
        connect=settings.HTTP_CONNECT_TIMEOUT,
        read=settings.HTTP_READ_TIMEOUT,
        write=8.0,
        pool=4.0,
    )
    return httpx.Client(timeout=timeout, headers={"User-Agent": "SpotterRouteChoice/1.0"})


def _request_with_retry(fn: Callable[[], httpx.Response]) -> httpx.Response:
    last_exc: Exception | None = None
    for attempt in range(2):
        try:
            resp = fn()
            if resp.status_code in (429, 500, 502, 503, 504) and attempt == 0:
                time.sleep(0.35)
                continue
            resp.raise_for_status()
            return resp
        except Exception as exc:
            last_exc = exc
            if attempt == 0:
                time.sleep(0.35)
    assert last_exc is not None
    raise last_exc


def _disambiguate_route_labels(routes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Ensure no two returned routes share the exact same display label."""
    counts: dict[str, int] = {}
    for r in routes:
        counts[r["label"]] = counts.get(r["label"], 0) + 1
    if all(v == 1 for v in counts.values()):
        return routes

    # Group duplicates and append geographic direction (North/Central/South or East/West)
    for label, count in counts.items():
        if count < 2:
            continue
        dups = [r for r in routes if r["label"] == label]
        mids = [r["coords"][len(r["coords"]) // 2] for r in dups if r.get("coords")]
        if len(mids) != len(dups):
            for i, r in enumerate(dups):
                r["label"] = f"{label} ({chr(65 + i)})"
            continue
        lat_span = max(m[0] for m in mids) - min(m[0] for m in mids)
        lon_span = max(m[1] for m in mids) - min(m[1] for m in mids)
        if lat_span >= lon_span:
            dups_sorted = sorted(dups, key=lambda r: r["coords"][len(r["coords"]) // 2][0], reverse=True)
            names = ["North", "South"] if len(dups_sorted) == 2 else ["North", "Central", "South"]
        else:
            dups_sorted = sorted(dups, key=lambda r: r["coords"][len(r["coords"]) // 2][1])
            names = ["West", "East"] if len(dups_sorted) == 2 else ["West", "Central", "East"]
        for i, r in enumerate(dups_sorted):
            tag = names[i] if i < len(names) else f"Alt {i + 1}"
            r["label"] = f"{label} ({tag})"
    return routes


def _extract_route_label(raw_label: str, idx: int, source: str) -> str:
    if raw_label:
        return raw_label
    suffix = {
        "primary": ["Primary", "Alternate A", "Alternate B"],
        "diversity": ["No-Toll Alt", "Shortest Alt", "Secondary Hwy"],
        "via_waypoint": ["North/West Corridor", "South/East Corridor", "Bypass Route"],
        "fallback": ["Direct Corridor", "Alternate Corridor", "Bypass Corridor"],
    }.get(source, ["Route A", "Route B", "Route C"])
    return suffix[idx % len(suffix)]


def _parse_tomtom_route(route: dict[str, Any], source: str, idx: int) -> dict[str, Any]:
    summary = route.get("summary") or {}
    length_m = float(summary.get("lengthInMeters") or 0.0)
    duration_s = float(summary.get("travelTimeInSeconds") or 0.0)
    coords: list[Coord] = []
    for leg in route.get("legs") or []:
        for pt in leg.get("points") or []:
            coords.append((float(pt["latitude"]), float(pt["longitude"])))

    # Build piecewise ETA profile from guidance instructions
    eta_profile: list[list[float]] = []
    instructions = (route.get("guidance") or {}).get("instructions") or []
    for inst in instructions:
        offset_m = inst.get("routeOffsetInMeters")
        t_s = inst.get("travelTimeInSeconds")
        if offset_m is not None and t_s is not None:
            mi = float(offset_m) / METERS_PER_MILE
            if not eta_profile or mi > eta_profile[-1][0]:
                eta_profile.append([round(mi, 3), round(float(t_s), 2)])

    # Weight highway shields by distance traveled (skip urban departure ramps)
    road_dist: dict[str, float] = {}
    for i, inst in enumerate(instructions):
        offset_m = float(inst.get("routeOffsetInMeters") or 0.0)
        next_m = float(instructions[i + 1].get("routeOffsetInMeters") or length_m) if i + 1 < len(instructions) else length_m
        seg_m = max(0.0, next_m - offset_m)
        for rn in inst.get("roadNumbers") or []:
            clean = str(rn).strip()
            if not clean:
                continue
            road_dist[clean] = road_dist.get(clean, 0.0) + seg_m
    if road_dist:
        # Prefer primary Interstates/US routes over Business/local loops when picking top shield
        ranked = sorted(
            road_dist.items(),
            key=lambda kv: (
                0 if "Bus" in kv[0] else 1,
                1 if kv[0].startswith(("I-", "US-")) else 0,
                kv[1],
            ),
            reverse=True,
        )
        top_roads = [ranked[0][0]]
        if len(ranked) > 1 and ranked[1][1] >= max(ranked[0][1] * 0.45, 25 * METERS_PER_MILE):
            top_roads.append(ranked[1][0])
        label = f"via {' / '.join(top_roads)}"
    else:
        label = _extract_route_label("", idx, source)

    return {
        "label": label,
        "route_source": source,
        "truck_restricted": True,
        "total_miles": round(length_m / METERS_PER_MILE, 1),
        "duration_seconds": round(duration_s, 1),
        "coords": simplify_coords(coords, max_points=360),
        "eta_profile": eta_profile if len(eta_profile) >= 2 else None,
    }


def _fetch_tomtom(
    origin: Coord,
    destination: Coord,
    gvw_lb: float,
    *,
    via: Coord | None = None,
    max_alternatives: int = 2,
    avoid: str | None = None,
    route_type: str = "fastest",
    source: str = "primary",
    depart_utc: datetime | None = None,
) -> list[dict[str, Any]]:
    api_key = settings.TOMTOM_API_KEY
    if not api_key:
        return []
    locs = [f"{origin[0]:.5f},{origin[1]:.5f}"]
    if via is not None:
        locs.append(f"{via[0]:.5f},{via[1]:.5f}")
    locs.append(f"{destination[0]:.5f},{destination[1]:.5f}")
    path = ":".join(locs)

    params: dict[str, Any] = {
        "travelMode": "truck",
        "vehicleCommercial": "true",
        "vehicleWeight": int(round(gvw_lb * LB_TO_KG)),
        "vehicleHeight": "4.11",
        "vehicleWidth": "2.59",
        "vehicleLength": "21.3",
        "maxAlternatives": 0 if via is not None else max_alternatives,
        "alternativeType": "anyRoute",
        "computeTravelTimeFor": "all",
        "routeType": route_type,
        "instructionsType": "tagged",
        "key": api_key,
    }
    if avoid:
        params["avoid"] = avoid
    if depart_utc is not None and depart_utc > datetime.now(timezone.utc):
        params["departAt"] = depart_utc.strftime("%Y-%m-%dT%H:%M:%SZ")

    url = f"https://api.tomtom.com/routing/1/calculateRoute/{path}/json"
    with _http_client() as client:
        resp = _request_with_retry(lambda: client.get(url, params=params))
    data = resp.json()
    return [
        _parse_tomtom_route(r, source, idx)
        for idx, r in enumerate(data.get("routes") or [])
        if r.get("legs")
    ]


def _parse_valhalla_trip(trip: dict[str, Any], source: str, idx: int) -> dict[str, Any]:
    legs = trip.get("legs") or []
    coords: list[Coord] = []
    eta_profile: list[list[float]] = [[0.0, 0.0]]
    cum_mi = 0.0
    cum_s = 0.0
    road_names: list[str] = []

    for leg in legs:
        shape = leg.get("shape")
        if isinstance(shape, str):
            leg_coords = decode_polyline(shape, precision=6)
            coords.extend(leg_coords if not coords else leg_coords[1:])
        for man in leg.get("maneuvers") or []:
            length_mi = float(man.get("length") or 0.0)
            dur_s = float(man.get("time") or 0.0)
            cum_mi += length_mi
            cum_s += dur_s
            if length_mi > 0.01:
                eta_profile.append([round(cum_mi, 3), round(cum_s, 2)])
            for sn in man.get("street_names") or []:
                if (sn.startswith("I-") or sn.startswith("US-")) and sn not in road_names:
                    road_names.append(sn)
                if len(road_names) >= 2:
                    break

    summary = trip.get("summary") or {}
    total_mi = float(summary.get("length") or cum_mi)
    total_s = float(summary.get("time") or cum_s)
    label = f"via {' / '.join(road_names)}" if road_names else _extract_route_label("", idx, source)
    return {
        "label": label,
        "route_source": source,
        "truck_restricted": True,
        "total_miles": round(total_mi, 1),
        "duration_seconds": round(total_s, 1),
        "coords": simplify_coords(coords, max_points=360),
        "eta_profile": eta_profile if len(eta_profile) >= 2 else None,
    }


def _fetch_stadia_valhalla(
    origin: Coord,
    destination: Coord,
    gvw_lb: float,
    *,
    via: Coord | None = None,
    alternates: int = 2,
    use_tolls: float = 1.0,
    use_highways: float = 1.0,
    source: str = "primary",
) -> list[dict[str, Any]]:
    api_key = settings.STADIA_API_KEY
    if not api_key:
        return []
    locations = [{"lat": origin[0], "lon": origin[1]}]
    if via is not None:
        locations.append({"lat": via[0], "lon": via[1], "type": "through"})
    locations.append({"lat": destination[0], "lon": destination[1]})

    payload: dict[str, Any] = {
        "locations": locations,
        "costing": "truck",
        "costing_options": {
            "truck": {
                "weight": round(gvw_lb * LB_TO_METRIC_TON, 2),
                "height": 4.11,
                "width": 2.59,
                "length": 21.3,
                "use_truck_route": 1.0,
                "use_tolls": use_tolls,
                "use_highways": use_highways,
            }
        },
        "alternates": 0 if via is not None else alternates,
        "units": "miles",
        "directions_options": {"shape_format": "polyline6"},
    }
    url = f"https://api.stadiamaps.com/route/v1?api_key={api_key}"
    with _http_client() as client:
        resp = _request_with_retry(lambda: client.post(url, json=payload))
    data = resp.json()
    out: list[dict[str, Any]] = []
    if data.get("trip"):
        out.append(_parse_valhalla_trip(data["trip"], source, 0))
    for i, alt in enumerate(data.get("alternates") or [], start=1):
        if alt.get("trip"):
            out.append(_parse_valhalla_trip(alt["trip"], source, i))
    return out


def _parse_osrm_route(route: dict[str, Any], source: str, idx: int) -> dict[str, Any]:
    geom = route.get("geometry") or {}
    raw_coords = geom.get("coordinates") or []
    coords: list[Coord] = [(float(c[1]), float(c[0])) for c in raw_coords]
    dist_m = float(route.get("distance") or 0.0)
    dur_s = float(route.get("duration") or 0.0)

    eta_profile: list[list[float]] = [[0.0, 0.0]]
    cum_mi = 0.0
    cum_s = 0.0
    refs: list[str] = []
    for leg in route.get("legs") or []:
        for step in leg.get("steps") or []:
            d_mi = float(step.get("distance") or 0.0) / METERS_PER_MILE
            t_s = float(step.get("duration") or 0.0)
            cum_mi += d_mi
            cum_s += t_s
            if d_mi > 0.01:
                eta_profile.append([round(cum_mi, 3), round(cum_s, 2)])
            ref = str(step.get("ref") or "").split(";")[0].strip()
            if ref and (ref.startswith("I-") or ref.startswith("US-")) and ref not in refs:
                refs.append(ref)

    label = f"via {' / '.join(refs[:2])}" if refs else _extract_route_label("", idx, source)
    return {
        "label": label,
        "route_source": source,
        "truck_restricted": False,
        "total_miles": round(dist_m / METERS_PER_MILE, 1),
        "duration_seconds": round(dur_s, 1),
        "coords": simplify_coords(coords, max_points=360),
        "eta_profile": eta_profile if len(eta_profile) >= 2 else None,
    }


def _fetch_osrm(
    origin: Coord,
    destination: Coord,
    *,
    via: Coord | None = None,
    alternatives: int = 3,
    source: str = "primary",
) -> list[dict[str, Any]]:
    pts = [origin]
    if via is not None:
        pts.append(via)
    pts.append(destination)
    coord_str = ";".join(f"{lon:.5f},{lat:.5f}" for lat, lon in pts)
    params = {
        "overview": "full",
        "geometries": "geojson",
        "steps": "true",
        "alternatives": "false" if via is not None else str(alternatives),
    }
    url = f"https://router.project-osrm.org/route/v1/driving/{coord_str}"
    with _http_client() as client:
        resp = _request_with_retry(lambda: client.get(url, params=params))
    data = resp.json()
    if data.get("code") != "Ok":
        return []
    return [
        _parse_osrm_route(r, source, idx)
        for idx, r in enumerate(data.get("routes") or [])
        if r.get("geometry")
    ]


def ensure_three_routes(
    initial_routes: list[dict[str, Any]],
    *,
    fetch_diversity: Callable[[], list[dict[str, Any]]],
    fetch_via: Callable[[Coord], list[dict[str, Any]]],
    max_routes: int = 3,
    overlap_threshold: float = OVERLAP_THRESHOLD,
    detour_cap_ratio: float = MAX_DETOUR_RATIO,
) -> list[dict[str, Any]]:
    """Pure 3-route guarantee pipeline (unit-testable without HTTP).

    1. Deduplicate primary routes (<80% overlap within 5 mi tolerance).
    2. Run diversity queries if <3 routes.
    3. Inject perpendicular via-waypoints around midpoint ±clamp(0.12*mi, 15, 75) mi.
    """
    accepted: list[dict[str, Any]] = []
    if not initial_routes:
        return []

    fastest_dur = min(
        (float(r["duration_seconds"]) for r in initial_routes if r.get("duration_seconds", 0) > 0),
        default=0.0,
    )

    def _try_add(cand: dict[str, Any]) -> bool:
        if len(accepted) >= max_routes:
            return False
        coords = cand.get("coords") or []
        if len(coords) < 2:
            return False
        dur = float(cand.get("duration_seconds") or 0.0)
        if fastest_dur > 0.0 and dur > fastest_dur * detour_cap_ratio:
            return False
        for existing in accepted:
            if route_overlap_ratio(
                existing["coords"],
                coords,
                tolerance_miles=OVERLAP_TOLERANCE_MILES,
            ) >= overlap_threshold:
                return False
        accepted.append(cand)
        return True

    for r in initial_routes:
        _try_add(r)

    if len(accepted) < max_routes:
        for r in fetch_diversity():
            if len(accepted) >= max_routes:
                break
            _try_add(r)

    if len(accepted) < max_routes and accepted:
        primary = accepted[0]
        base_miles = float(primary.get("total_miles") or 0.0)
        candidate_vias: list[Coord] = []
        for along, scale in ((0.5, 1.0), (0.5, 1.6), (0.35, 1.1), (0.65, 1.1)):
            left, right = perpendicular_via_waypoints(
                primary["coords"], base_miles, along_fraction=along, offset_scale=scale
            )
            candidate_vias.extend([left, right])

        for via_pt in candidate_vias:
            if len(accepted) >= max_routes:
                break
            try:
                for r in fetch_via(via_pt):
                    if _try_add(r):
                        break
            except Exception as exc:
                logger.debug("Via-waypoint query failed: %s", exc)

    # Assign stable ids & detour_pct
    if accepted:
        min_dur = min(float(r["duration_seconds"]) for r in accepted) or 1.0
        for idx, r in enumerate(accepted):
            r["id"] = f"route-{chr(97 + idx)}"
            r["detour_pct"] = round(
                max(0.0, ((float(r["duration_seconds"]) - min_dur) / min_dur) * 100.0), 1
            )
    return accepted


def get_three_routes(
    origin: Coord,
    destination: Coord,
    load_weight_lb: float,
    depart_utc: datetime | None = None,
) -> tuple[list[dict[str, Any]], str, bool]:
    """Fetch 3 distinct truck-aware routes with failover & 6h caching.

    Returns (routes, provider_name, cache_hit).
    """
    gvw_lb = compute_routing_gvw_lb(load_weight_lb)
    wt_bucket = int(round(gvw_lb / 10000.0)) * 10
    cache_key = (
        f"route:v2:{origin[0]:.3f},{origin[1]:.3f}:"
        f"{destination[0]:.3f},{destination[1]:.3f}:w{wt_bucket}"
    )
    cached = cache.get(cache_key)
    if cached is not None:
        return (cached["routes"], cached["provider"], True)

    providers: list[tuple[str, Callable[[], list[dict[str, Any]]]]] = []

    if settings.TOMTOM_API_KEY:
        def _run_tomtom() -> list[dict[str, Any]]:
            primary = _fetch_tomtom(
                origin, destination, gvw_lb, max_alternatives=2, source="primary", depart_utc=depart_utc
            )
            if not primary:
                return []

            def _div() -> list[dict[str, Any]]:
                out: list[dict[str, Any]] = []
                for avoid, rtype in (("tollRoads", "fastest"), (None, "shortest")):
                    try:
                        out.extend(
                            _fetch_tomtom(
                                origin, destination, gvw_lb,
                                max_alternatives=1, avoid=avoid, route_type=rtype,
                                source="diversity", depart_utc=depart_utc,
                            )
                        )
                    except Exception:
                        continue
                return out

            def _via(pt: Coord) -> list[dict[str, Any]]:
                return _fetch_tomtom(
                    origin, destination, gvw_lb,
                    via=pt, max_alternatives=0, source="via_waypoint", depart_utc=depart_utc,
                )

            return ensure_three_routes(primary, fetch_diversity=_div, fetch_via=_via)

        providers.append(("tomtom", _run_tomtom))

    if settings.STADIA_API_KEY:
        def _run_stadia() -> list[dict[str, Any]]:
            primary = _fetch_stadia_valhalla(origin, destination, gvw_lb, alternates=2, source="primary")
            if not primary:
                return []

            def _div() -> list[dict[str, Any]]:
                out: list[dict[str, Any]] = []
                try:
                    out.extend(
                        _fetch_stadia_valhalla(
                            origin, destination, gvw_lb, alternates=1, use_tolls=0.0, source="diversity"
                        )
                    )
                except Exception:
                    pass
                return out

            def _via(pt: Coord) -> list[dict[str, Any]]:
                return _fetch_stadia_valhalla(
                    origin, destination, gvw_lb, via=pt, alternates=0, source="via_waypoint"
                )

            return ensure_three_routes(primary, fetch_diversity=_div, fetch_via=_via)

        providers.append(("stadia", _run_stadia))

    def _run_osrm() -> list[dict[str, Any]]:
        primary = _fetch_osrm(origin, destination, alternatives=3, source="primary")
        if not primary:
            return []

        def _div() -> list[dict[str, Any]]:
            return []

        def _via(pt: Coord) -> list[dict[str, Any]]:
            return _fetch_osrm(origin, destination, via=pt, alternatives=0, source="via_waypoint")

        return ensure_three_routes(primary, fetch_diversity=_div, fetch_via=_via)

    providers.append(("osrm", _run_osrm))

    for name, fn in providers:
        try:
            routes = fn()
            if routes:
                routes = _disambiguate_route_labels(routes)
                cache.set(cache_key, {"routes": routes, "provider": name}, timeout=settings.CACHE_TTL_ROUTE)
                return (routes, name, False)
        except Exception as exc:
            logger.warning("Routing provider %s failed: %s", name, exc)

    fallback = get_fallback_routes(origin, destination)
    return (fallback, "fallback", False)
