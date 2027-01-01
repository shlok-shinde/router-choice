"""US freight corridor presets, bundled hub lookup, and lightweight IANA TZ resolver."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from routing.domain.geometry import Coord, cumulative_distances_miles, haversine_miles, slerp_coord

_DATA_DIR = Path(__file__).resolve().parent


@lru_cache(maxsize=1)
def load_us_hubs() -> list[dict[str, Any]]:
    with open(_DATA_DIR / "us_hubs.json", "r", encoding="utf-8") as fh:
        return json.load(fh)


def resolve_us_timezone(lat: float, lon: float) -> str:
    """Resolve approximate US IANA timezone via nearest bundled hub (zero heavy deps)."""
    hubs = load_us_hubs()
    best_tz = "America/Chicago"
    best_dist = float("inf")
    for hub in hubs:
        d = haversine_miles(lat, lon, hub["lat"], hub["lon"])
        if d < best_dist:
            best_dist = d
            best_tz = hub["tz"]
    if best_dist > 350.0:
        if lon <= -114.5:
            return "America/Los_Angeles"
        if lon <= -102.0:
            return "America/Denver"
        if lon <= -87.0:
            return "America/Chicago"
        return "America/New_York"
    return best_tz


def _densify_waypoints(waypoints: list[Coord], target_step_mi: float = 8.0) -> list[Coord]:
    """Densify highway anchor waypoints smoothly for clean fallback rendering."""
    dense: list[Coord] = [waypoints[0]]
    for i in range(len(waypoints) - 1):
        p1, p2 = waypoints[i], waypoints[i + 1]
        seg = haversine_miles(p1[0], p1[1], p2[0], p2[1])
        steps = max(1, int(round(seg / target_step_mi)))
        for s in range(1, steps + 1):
            dense.append(slerp_coord(p1, p2, s / steps, seg))
    return dense


def _build_realistic_profile(coords: list[Coord], total_miles: float, total_seconds: float) -> list[list[float]]:
    """Build piecewise ETA profile slightly slower at urban endpoints and mountain passes."""
    cum_hav = cumulative_distances_miles(coords)
    hav_total = cum_hav[-1] or 1.0
    scale = total_miles / hav_total
    raw_weights: list[float] = [0.0]
    for i in range(1, len(coords)):
        seg = (cum_hav[i] - cum_hav[i - 1]) * scale
        mid_frac = ((cum_hav[i] + cum_hav[i - 1]) / 2.0) / hav_total
        # Slight speed reduction near endpoints (urban ramps)
        speed_factor = 0.78 if (mid_frac < 0.08 or mid_frac > 0.92) else 1.04
        raw_weights.append(raw_weights[-1] + seg / speed_factor)
    w_total = raw_weights[-1] or 1.0
    return [
        [round(cum_hav[i] * scale, 2), round((raw_weights[i] / w_total) * total_seconds, 1)]
        for i in range(len(coords))
    ]


PRESETS: list[dict[str, Any]] = [
    {
        "id": "den-slc",
        "title": "Denver → Salt Lake City",
        "subtitle": "Wyoming I-80 crosswinds vs I-70 mountain snow (Hero weight-flip demo)",
        "tag": "Wind · Weight Flip",
        "origin": {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903},
        "destination": {"label": "Salt Lake City, UT", "lat": 40.7608, "lon": -111.8910},
        "default_load_weight_lb": 35000,
        "default_interval_miles": 25,
    },
    {
        "id": "chi-buf",
        "title": "Chicago → Buffalo",
        "subtitle": "I-90 Lake Erie snow-squall band vs I-80 southern bypass",
        "tag": "Snow Band",
        "origin": {"label": "Chicago, IL", "lat": 41.8781, "lon": -87.6298},
        "destination": {"label": "Buffalo, NY", "lat": 42.8864, "lon": -78.8784},
        "default_load_weight_lb": 35000,
        "default_interval_miles": 25,
    },
    {
        "id": "atl-chi",
        "title": "Atlanta → Chicago",
        "subtitle": "I-75/I-65 vs I-24/I-57 convective Midwest fronts & >11h HOS",
        "tag": "Rain · HOS >11h",
        "origin": {"label": "Atlanta, GA", "lat": 33.7490, "lon": -84.3880},
        "destination": {"label": "Chicago, IL", "lat": 41.8781, "lon": -87.6298},
        "default_load_weight_lb": 45000,
        "default_interval_miles": 25,
    },
    {
        "id": "dal-den",
        "title": "Dallas → Denver",
        "subtitle": "Multi-timezone CT → MT progression with (+1d) ETA continuity",
        "tag": "Multi-TZ",
        "origin": {"label": "Dallas, TX", "lat": 32.7767, "lon": -96.7970},
        "destination": {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903},
        "default_load_weight_lb": 35000,
        "default_interval_miles": 25,
    },
]

# Realistic US Interstate anchor waypoints for offline/CI fallback
_PRESET_ANCHORS: dict[str, list[dict[str, Any]]] = {
    "den-slc": [
        {
            "id": "route-a",
            "label": "via I-25 N / I-80 W",
            "total_miles": 521.4,
            "duration_seconds": 27480,
            "waypoints": [
                (39.7392, -104.9903),  # Denver, CO
                (40.1672, -104.9700),  # Firestone
                (40.5853, -105.0040),  # Fort Collins
                (41.1400, -104.8202),  # Cheyenne, WY
                (41.3114, -105.5911),  # Laramie
                (41.7911, -106.0400),  # Medicine Bow / Elk Mtn
                (41.7911, -106.6400),  # Sinclair
                (41.7911, -107.2387),  # Rawlins
                (41.6880, -108.1500),  # Wamsutter
                (41.5875, -109.2029),  # Rock Springs
                (41.5286, -109.4662),  # Green River
                (41.3150, -110.2200),  # Lyman
                (41.2683, -110.9632),  # Evanston
                (41.0000, -111.3400),  # Coalville
                (40.7608, -111.8910),  # Salt Lake City, UT
            ],
        },
        {
            "id": "route-b",
            "label": "via I-70 W / US-6 W",
            "total_miles": 532.6,
            "duration_seconds": 28680,
            "waypoints": [
                (39.7392, -104.9903),  # Denver
                (39.7000, -105.3600),  # Evergreen
                (39.6870, -105.9100),  # Eisenhower Tunnel
                (39.6403, -106.3742),  # Vail
                (39.5505, -107.3248),  # Glenwood Springs
                (39.4400, -107.9400),  # Parachute
                (39.0639, -108.5506),  # Grand Junction
                (39.1800, -109.0300),  # Fruita / UT line
                (38.9950, -110.1600),  # Green River, UT
                (39.5994, -110.8107),  # Price, UT
                (39.8400, -111.1600),  # Soldier Summit
                (40.1150, -111.6549),  # Spanish Fork
                (40.2338, -111.6585),  # Provo
                (40.7608, -111.8910),  # Salt Lake City
            ],
        },
        {
            "id": "route-c",
            "label": "via US-40 W",
            "total_miles": 506.8,
            "duration_seconds": 30120,
            "waypoints": [
                (39.7392, -104.9903),  # Denver
                (39.7700, -105.6200),  # Empire / Berthoud
                (39.9142, -105.7800),  # Winter Park
                (40.0861, -105.9395),  # Granby
                (40.0600, -106.3870),  # Kremmling
                (40.4850, -106.8317),  # Steamboat Springs
                (40.5153, -107.5465),  # Craig
                (40.2400, -108.4500),  # Dinosaur
                (40.4555, -109.5287),  # Vernal, UT
                (40.1633, -110.4029),  # Duchesne
                (40.5069, -111.4132),  # Heber City
                (40.6461, -111.4980),  # Park City
                (40.7608, -111.8910),  # Salt Lake City
            ],
        },
    ],
    "chi-buf": [
        {
            "id": "route-a",
            "label": "via I-90 E (Lake Erie)",
            "total_miles": 537.2,
            "duration_seconds": 29520,
            "waypoints": [
                (41.8781, -87.6298),
                (41.6820, -86.2520),
                (41.6528, -83.5379),
                (41.4993, -81.6944),
                (42.1292, -80.0851),
                (42.4900, -79.3300),
                (42.8864, -78.8784),
            ],
        },
        {
            "id": "route-b",
            "label": "via I-80 E / I-79 N",
            "total_miles": 584.5,
            "duration_seconds": 31800,
            "waypoints": [
                (41.8781, -87.6298),
                (41.5800, -86.1000),
                (41.2000, -83.6000),
                (41.0998, -80.6495),
                (41.2200, -80.1200),
                (42.1500, -79.9500),
                (42.8864, -78.8784),
            ],
        },
        {
            "id": "route-c",
            "label": "via US-30 E / I-71 N",
            "total_miles": 599.1,
            "duration_seconds": 33420,
            "waypoints": [
                (41.8781, -87.6298),
                (41.4600, -87.0500),
                (41.0793, -85.1394),
                (40.7500, -82.5150),
                (41.2800, -81.4800),
                (41.9800, -79.7200),
                (42.8864, -78.8784),
            ],
        },
    ],
    "atl-chi": [
        {
            "id": "route-a",
            "label": "via I-75 N / I-65 N",
            "total_miles": 716.4,
            "duration_seconds": 39960,
            "waypoints": [
                (33.7490, -84.3880),
                (35.0456, -85.3097),
                (36.1627, -86.7816),
                (38.2527, -85.7585),
                (39.7684, -86.1581),
                (40.4200, -86.8750),
                (41.8781, -87.6298),
            ],
        },
        {
            "id": "route-b",
            "label": "via I-24 W / I-57 N",
            "total_miles": 768.2,
            "duration_seconds": 42480,
            "waypoints": [
                (33.7490, -84.3880),
                (35.0456, -85.3097),
                (36.1627, -86.7816),
                (37.0834, -88.6000),
                (38.3170, -88.9030),
                (40.1164, -88.2434),
                (41.8781, -87.6298),
            ],
        },
        {
            "id": "route-c",
            "label": "via I-75 N / I-71 / I-65",
            "total_miles": 774.9,
            "duration_seconds": 43260,
            "waypoints": [
                (33.7490, -84.3880),
                (35.9606, -83.9207),
                (38.0406, -84.5037),
                (39.1031, -84.5120),
                (39.7684, -86.1581),
                (40.9500, -87.1500),
                (41.8781, -87.6298),
            ],
        },
    ],
    "dal-den": [
        {
            "id": "route-a",
            "label": "via US-287 N / I-25 N",
            "total_miles": 794.0,
            "duration_seconds": 43920,
            "waypoints": [
                (32.7767, -96.7970),
                (33.9137, -98.4934),
                (35.2220, -101.8313),
                (36.4567, -103.1800),
                (36.9034, -104.4391),
                (38.2544, -104.6091),
                (39.7392, -104.9903),
            ],
        },
        {
            "id": "route-b",
            "label": "via I-35 N / I-70 W",
            "total_miles": 886.3,
            "duration_seconds": 47520,
            "waypoints": [
                (32.7767, -96.7970),
                (35.4676, -97.5164),
                (37.6872, -97.3301),
                (38.8403, -97.6114),
                (39.2600, -101.7100),
                (39.2700, -103.6900),
                (39.7392, -104.9903),
            ],
        },
        {
            "id": "route-c",
            "label": "via I-20 W / US-87 N",
            "total_miles": 852.6,
            "duration_seconds": 48300,
            "waypoints": [
                (32.7767, -96.7970),
                (32.4487, -99.7331),
                (33.5779, -101.8552),
                (35.2220, -101.8313),
                (37.1770, -104.5005),
                (38.8339, -104.8214),
                (39.7392, -104.9903),
            ],
        },
    ],
}


def find_matching_preset(origin: Coord, destination: Coord, tol_miles: float = 35.0) -> str | None:
    for p in PRESETS:
        d_o = haversine_miles(origin[0], origin[1], p["origin"]["lat"], p["origin"]["lon"])
        d_d = haversine_miles(destination[0], destination[1], p["destination"]["lat"], p["destination"]["lon"])
        if d_o <= tol_miles and d_d <= tol_miles:
            return p["id"]
    return None


def get_fallback_routes(origin: Coord, destination: Coord) -> list[dict[str, Any]]:
    """Return realistic deterministic fallback routes for presets or generic O/D pairs."""
    preset_id = find_matching_preset(origin, destination)
    if preset_id and preset_id in _PRESET_ANCHORS:
        routes: list[dict[str, Any]] = []
        base_dur = _PRESET_ANCHORS[preset_id][0]["duration_seconds"]
        for spec in _PRESET_ANCHORS[preset_id]:
            coords = _densify_waypoints(spec["waypoints"], target_step_mi=7.5)
            detour_pct = round(max(0.0, ((spec["duration_seconds"] - base_dur) / base_dur) * 100.0), 1)
            routes.append(
                {
                    "id": spec["id"],
                    "label": spec["label"],
                    "route_source": "fallback",
                    "detour_pct": detour_pct,
                    "truck_restricted": False,
                    "total_miles": spec["total_miles"],
                    "duration_seconds": spec["duration_seconds"],
                    "coords": coords,
                    "eta_profile": _build_realistic_profile(coords, spec["total_miles"], spec["duration_seconds"]),
                }
            )
        return routes

    # Generic curved 3-route deterministic fallback for arbitrary US city pairs
    straight = max(10.0, haversine_miles(origin[0], origin[1], destination[0], destination[1]))
    road_mi = straight * 1.18
    from routing.domain.geometry import perpendicular_via_waypoints

    direct = [origin, destination]
    left, right = perpendicular_via_waypoints(direct, road_mi, along_fraction=0.5, offset_scale=0.85)
    candidates = [
        ("route-a", "Direct Highway (Fallback)", _densify_waypoints([origin, destination]), 1.0),
        ("route-b", "North/West Bypass (Fallback)", _densify_waypoints([origin, left, destination]), 1.09),
        ("route-c", "South/East Bypass (Fallback)", _densify_waypoints([origin, right, destination]), 1.14),
    ]
    out: list[dict[str, Any]] = []
    base_dur = (road_mi / 60.0) * 3600.0
    for rid, label, coords, factor in candidates:
        miles = round(road_mi * factor, 1)
        dur = round(base_dur * factor, 0)
        out.append(
            {
                "id": rid,
                "label": label,
                "route_source": "fallback",
                "detour_pct": round((factor - 1.0) * 100.0, 1),
                "truck_restricted": False,
                "total_miles": miles,
                "duration_seconds": dur,
                "coords": coords,
                "eta_profile": _build_realistic_profile(coords, miles, dur),
            }
        )
    return out
