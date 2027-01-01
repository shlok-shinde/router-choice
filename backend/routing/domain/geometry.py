"""Geodesic geometry utilities (Haversine, SLERP, polyline decode, overlap)."""
from __future__ import annotations

import math
from typing import Sequence

EARTH_RADIUS_MILES = 3958.7613
DUPLICATE_EPS_MILES = 0.05

Coord = tuple[float, float]  # (lat, lon)


def haversine_miles(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in statute miles between two (lat, lon) points."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2.0) ** 2
    )
    a = min(1.0, max(0.0, a))
    return 2.0 * EARTH_RADIUS_MILES * math.asin(math.sqrt(a))


def cumulative_distances_miles(coords: Sequence[Coord]) -> list[float]:
    """Return cumulative Haversine distances starting at 0.0."""
    if not coords:
        return []
    cum = [0.0]
    for i in range(1, len(coords)):
        lat1, lon1 = coords[i - 1]
        lat2, lon2 = coords[i]
        cum.append(cum[-1] + haversine_miles(lat1, lon1, lat2, lon2))
    return cum


def slerp_coord(p1: Coord, p2: Coord, fraction: float, seg_miles: float) -> Coord:
    """Spherical linear interpolation between two (lat, lon) coordinates."""
    u = max(0.0, min(1.0, fraction))
    if seg_miles <= 0.01 or u <= 0.0:
        return (p1[0] + u * (p2[0] - p1[0]), p1[1] + u * (p2[1] - p1[1]))
    if u >= 1.0:
        return p2

    phi1, lam1 = math.radians(p1[0]), math.radians(p1[1])
    phi2, lam2 = math.radians(p2[0]), math.radians(p2[1])
    delta = seg_miles / EARTH_RADIUS_MILES
    sin_delta = math.sin(delta)
    if abs(sin_delta) < 1e-12:
        return (p1[0] + u * (p2[0] - p1[0]), p1[1] + u * (p2[1] - p1[1]))

    a = math.sin((1.0 - u) * delta) / sin_delta
    b = math.sin(u * delta) / sin_delta

    vx = a * math.cos(phi1) * math.cos(lam1) + b * math.cos(phi2) * math.cos(lam2)
    vy = a * math.cos(phi1) * math.sin(lam1) + b * math.cos(phi2) * math.sin(lam2)
    vz = a * math.sin(phi1) + b * math.sin(phi2)

    lat = math.degrees(math.atan2(vz, math.sqrt(vx * vx + vy * vy)))
    lon = math.degrees(math.atan2(vy, vx))
    return (lat, lon)


def sample_distances(
    total_miles: float,
    step_miles: float,
    eps: float = DUPLICATE_EPS_MILES,
) -> list[float]:
    """Generate sampling distances d_k = 0, step, 2*step, ..., total_miles with dup guard."""
    if total_miles <= 0.0:
        return [0.0]
    if step_miles <= 0.0:
        raise ValueError("step_miles must be positive")
    if total_miles <= eps:
        return [0.0, total_miles]

    distances: list[float] = []
    k = 0
    while True:
        d = round(k * step_miles, 6)
        if d >= total_miles - eps:
            break
        distances.append(d)
        k += 1
    distances.append(total_miles)
    return distances


def resample_polyline(
    coords: Sequence[Coord],
    total_miles: float,
    step_miles: float,
    eps: float = DUPLICATE_EPS_MILES,
) -> list[tuple[float, float, float]]:
    """Resample polyline [(lat, lon), ...] into [(mile, lat, lon), ...] in O(M + n)."""
    if not coords:
        return []
    if len(coords) == 1:
        return [(0.0, coords[0][0], coords[0][1])]

    cum_hav = cumulative_distances_miles(coords)
    total_hav = cum_hav[-1]
    api_total = total_miles if total_miles > 0.0 else total_hav
    if total_hav <= 1e-9:
        return [(0.0, coords[0][0], coords[0][1])]

    scale = api_total / total_hav
    cum_scaled = [d * scale for d in cum_hav]
    targets = sample_distances(api_total, step_miles, eps=eps)

    sampled: list[tuple[float, float, float]] = []
    seg_idx = 0
    max_seg = len(coords) - 2

    for target_d in targets:
        while seg_idx < max_seg and cum_scaled[seg_idx + 1] < target_d:
            seg_idx += 1
        d0 = cum_scaled[seg_idx]
        d1 = cum_scaled[seg_idx + 1]
        span = d1 - d0
        frac = 0.0 if span <= 1e-12 else (target_d - d0) / span
        hav_seg = cum_hav[seg_idx + 1] - cum_hav[seg_idx]
        lat, lon = slerp_coord(coords[seg_idx], coords[seg_idx + 1], frac, hav_seg)
        sampled.append((target_d, lat, lon))

    return sampled


def downsample_coords(coords: Sequence[Coord], n_points: int = 50) -> list[Coord]:
    """Evenly downsample a polyline to approximately n_points by distance."""
    if len(coords) <= 2 or n_points <= 2:
        return list(coords)
    cum = cumulative_distances_miles(coords)
    total = cum[-1]
    if total <= 1e-9:
        return [coords[0], coords[-1]]
    step = total / (n_points - 1)
    pts = resample_polyline(coords, total, step, eps=1e-4)
    return [(lat, lon) for _, lat, lon in pts]


def route_overlap_ratio(
    route_a: Sequence[Coord],
    route_b: Sequence[Coord],
    tolerance_miles: float = 5.0,
    samples: int = 50,
) -> float:
    """Fraction of sampled points on route_b within tolerance_miles of route_a."""
    pts_a = downsample_coords(route_a, samples)
    pts_b = downsample_coords(route_b, samples)
    if not pts_a or not pts_b:
        return 0.0

    within = 0
    for lat_b, lon_b in pts_b:
        for lat_a, lon_a in pts_a:
            # Fast bounding-box rejection before Haversine (~69 mi/deg lat)
            if abs(lat_b - lat_a) > 0.12:
                continue
            if haversine_miles(lat_b, lon_b, lat_a, lon_a) <= tolerance_miles:
                within += 1
                break
    return within / len(pts_b)


def offset_point(lat: float, lon: float, east_miles: float, north_miles: float) -> Coord:
    """Approximate local tangent plane offset in miles to (lat, lon)."""
    dlat = north_miles / 69.0
    cos_lat = max(0.1, math.cos(math.radians(lat)))
    dlon = east_miles / (69.172 * cos_lat)
    return (lat + dlat, lon + dlon)


def perpendicular_via_waypoints(
    coords: Sequence[Coord],
    total_miles: float,
    along_fraction: float = 0.5,
    offset_scale: float = 1.0,
) -> tuple[Coord, Coord]:
    """Generate two ±perpendicular via-waypoints around the corridor midpoint.

    Δ = clamp(0.12 * total_miles, 15, 75) * offset_scale miles.
    """
    if len(coords) < 2:
        return (coords[0], coords[0])

    cum = cumulative_distances_miles(coords)
    total_hav = cum[-1]
    if total_hav <= 1e-6:
        return (coords[0], coords[-1])

    target = total_hav * max(0.15, min(0.85, along_fraction))
    idx = 0
    while idx < len(cum) - 2 and cum[idx + 1] < target:
        idx += 1
    frac = 0.0 if cum[idx + 1] == cum[idx] else (target - cum[idx]) / (cum[idx + 1] - cum[idx])
    mid_lat, mid_lon = slerp_coord(coords[idx], coords[idx + 1], frac, cum[idx + 1] - cum[idx])

    # Tangent direction using a slightly wider chord for stability
    i_prev = max(0, idx - max(1, len(coords) // 12))
    i_next = min(len(coords) - 1, idx + max(1, len(coords) // 12))
    p_prev = coords[i_prev]
    p_next = coords[i_next]
    cos_lat = max(0.1, math.cos(math.radians(mid_lat)))
    dx = (p_next[1] - p_prev[1]) * 69.172 * cos_lat
    dy = (p_next[0] - p_prev[0]) * 69.0
    mag = math.hypot(dx, dy)
    if mag <= 1e-6:
        nx, ny = 0.0, 1.0
    else:
        nx, ny = -dy / mag, dx / mag

    delta = max(15.0, min(75.0, 0.12 * total_miles)) * offset_scale
    left = offset_point(mid_lat, mid_lon, nx * delta, ny * delta)
    right = offset_point(mid_lat, mid_lon, -nx * delta, -ny * delta)
    return (left, right)


def decode_polyline(encoded: str, precision: int = 6) -> list[Coord]:
    """Decode Google/Valhalla encoded polyline string into [(lat, lon), ...]."""
    coords: list[Coord] = []
    index = 0
    lat = 0
    lon = 0
    factor = 10**precision
    length = len(encoded)

    while index < length:
        for is_lon in (False, True):
            shift = 0
            result = 0
            while index < length:
                b = ord(encoded[index]) - 63
                index += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if (result & 1) else (result >> 1)
            if is_lon:
                lon += delta
            else:
                lat += delta
        coords.append((lat / factor, lon / factor))
    return coords


def coords_to_geojson_line(coords: Sequence[Coord]) -> dict:
    """Convert [(lat, lon), ...] to GeoJSON LineString [[lon, lat], ...]."""
    return {
        "type": "LineString",
        "coordinates": [[round(lon, 5), round(lat, 5)] for lat, lon in coords],
    }


def simplify_coords(coords: Sequence[Coord], max_points: int = 350) -> list[Coord]:
    """Uniformly thin overly dense polylines while keeping endpoints intact."""
    if len(coords) <= max_points:
        return list(coords)
    step = (len(coords) - 1) / (max_points - 1)
    result = [coords[int(round(i * step))] for i in range(max_points - 1)]
    result.append(coords[-1])
    return result
