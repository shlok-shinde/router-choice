"""Corridor heatmap station generator (perpendicular transects <= 150 stations)."""
from __future__ import annotations

import math
from typing import Sequence

from .geometry import (
    Coord,
    cumulative_distances_miles,
    offset_point,
    slerp_coord,
)


def build_corridor_stations(
    route_coords_list: Sequence[Sequence[Coord]],
    *,
    flank_miles: float = 30.0,
    max_stations: int = 150,
    dedup_cell_deg: float = 0.08,
) -> list[Coord]:
    """Generate centerline + ±flank transect stations deduplicated across all routes."""
    if not route_coords_list:
        return []

    raw_stations: list[Coord] = []
    # Distribute station budget across routes proportionally
    n_routes = len(route_coords_list)
    per_route_transects = max(6, min(16, (max_stations // (3 * max(1, n_routes))) + 1))

    for coords in route_coords_list:
        if len(coords) < 2:
            continue
        cum = cumulative_distances_miles(coords)
        total = cum[-1]
        if total <= 1e-6:
            raw_stations.append(coords[0])
            continue

        step = total / max(1, per_route_transects - 1)
        seg_idx = 0
        for k in range(per_route_transects):
            target = min(total, k * step)
            while seg_idx < len(cum) - 2 and cum[seg_idx + 1] < target:
                seg_idx += 1
            d0, d1 = cum[seg_idx], cum[seg_idx + 1]
            frac = 0.0 if d1 == d0 else (target - d0) / (d1 - d0)
            lat, lon = slerp_coord(coords[seg_idx], coords[seg_idx + 1], frac, d1 - d0)

            i_prev = max(0, seg_idx - 1)
            i_next = min(len(coords) - 1, seg_idx + 1)
            cos_lat = max(0.1, math.cos(math.radians(lat)))
            dx = (coords[i_next][1] - coords[i_prev][1]) * 69.172 * cos_lat
            dy = (coords[i_next][0] - coords[i_prev][0]) * 69.0
            mag = math.hypot(dx, dy)
            nx, ny = (-dy / mag, dx / mag) if mag > 1e-6 else (0.0, 1.0)

            raw_stations.append((lat, lon))
            raw_stations.append(offset_point(lat, lon, nx * flank_miles, ny * flank_miles))
            raw_stations.append(offset_point(lat, lon, -nx * flank_miles, -ny * flank_miles))

    # Deduplicate to approximate ~5.5 mi cells
    seen: set[tuple[int, int]] = set()
    deduped: list[Coord] = []
    for lat, lon in raw_stations:
        key = (round(lat / dedup_cell_deg), round(lon / dedup_cell_deg))
        if key in seen:
            continue
        seen.add(key)
        deduped.append((round(lat, 4), round(lon, 4)))

    if len(deduped) > max_stations:
        step_idx = (len(deduped) - 1) / (max_stations - 1)
        deduped = [deduped[int(round(i * step_idx))] for i in range(max_stations - 1)] + [
            deduped[-1]
        ]

    return deduped


def compute_corridor_bounds(
    stations: Sequence[Coord],
    pad_deg: float = 0.25,
) -> list[float]:
    """Return [min_lon, min_lat, max_lon, max_lat] bounding box."""
    if not stations:
        return [-125.0, 24.0, -66.0, 50.0]
    lats = [p[0] for p in stations]
    lons = [p[1] for p in stations]
    return [
        round(min(lons) - pad_deg, 4),
        round(min(lats) - pad_deg, 4),
        round(max(lons) + pad_deg, 4),
        round(max(lats) + pad_deg, 4),
    ]


def build_corridor_mask_polygon(
    route_coords_list: Sequence[Sequence[Coord]],
    half_width_miles: float = 38.0,
) -> dict:
    """Build a MultiPolygon/Polygon mask enclosing all route ribbons ±half_width_miles."""
    if not route_coords_list:
        return {"type": "Polygon", "coordinates": []}

    # Build a clean ribbon polygon around the primary route (and union via bounds envelope)
    primary = route_coords_list[0]
    if len(primary) < 2:
        return {"type": "Polygon", "coordinates": []}

    all_pts = [pt for route in route_coords_list for pt in route]
    lats = [p[0] for p in all_pts]
    lons = [p[1] for p in all_pts]
    mid_lat = sum(lats) / len(lats)
    cos_lat = max(0.1, math.cos(math.radians(mid_lat)))
    pad_lat = half_width_miles / 69.0
    pad_lon = half_width_miles / (69.172 * cos_lat)

    # Sample ~24 points along primary corridor + build wide ribbon expanded to cover alts
    min_lon = min(lons) - pad_lon
    max_lon = max(lons) + pad_lon
    min_lat = min(lats) - pad_lat
    max_lat = max(lats) + pad_lat

    # Create left/right hull across longitudinal slices for sleek organic corridor mask
    n_slices = 18
    if (max_lon - min_lon) >= (max_lat - min_lat):
        slice_span = (max_lon - min_lon) / n_slices
        upper: list[list[float]] = []
        lower: list[list[float]] = []
        for s in range(n_slices + 1):
            x = min(lons) + ((max(lons) - min(lons)) * s / n_slices)
            near = [
                p[0]
                for p in all_pts
                if abs(p[1] - x) <= max(slice_span * 1.2, 0.35)
            ]
            if not near:
                continue
            upper.append([round(x, 4), round(max(near) + pad_lat, 4)])
            lower.append([round(x, 4), round(min(near) - pad_lat, 4)])
        if len(upper) >= 3:
            # Cap ends slightly west/east
            ring = (
                [[round(min_lon, 4), round(upper[0][1] - pad_lat * 0.4, 4)]]
                + upper
                + [[round(max_lon, 4), round(upper[-1][1] - pad_lat * 0.4, 4)]]
                + [[round(max_lon, 4), round(lower[-1][1] + pad_lat * 0.4, 4)]]
                + list(reversed(lower))
                + [[round(min_lon, 4), round(lower[0][1] + pad_lat * 0.4, 4)]]
            )
            ring.append(ring[0])
            return {"type": "Polygon", "coordinates": [ring]}
    else:
        slice_span = (max_lat - min_lat) / n_slices
        east: list[list[float]] = []
        west: list[list[float]] = []
        for s in range(n_slices + 1):
            y = min(lats) + ((max(lats) - min(lats)) * s / n_slices)
            near = [
                p[1]
                for p in all_pts
                if abs(p[0] - y) <= max(slice_span * 1.2, 0.35)
            ]
            if not near:
                continue
            east.append([round(max(near) + pad_lon, 4), round(y, 4)])
            west.append([round(min(near) - pad_lon, 4), round(y, 4)])
        if len(east) >= 3:
            ring = (
                [[round(east[0][0] - pad_lon * 0.4, 4), round(min_lat, 4)]]
                + east
                + [[round(east[-1][0] - pad_lon * 0.4, 4), round(max_lat, 4)]]
                + [[round(west[-1][0] + pad_lon * 0.4, 4), round(max_lat, 4)]]
                + list(reversed(west))
                + [[round(west[0][0] + pad_lon * 0.4, 4), round(min_lat, 4)]]
            )
            ring.append(ring[0])
            return {"type": "Polygon", "coordinates": [ring]}

    # Fallback bounding rectangle
    ring = [
        [round(min_lon, 4), round(min_lat, 4)],
        [round(max_lon, 4), round(min_lat, 4)],
        [round(max_lon, 4), round(max_lat, 4)],
        [round(min_lon, 4), round(max_lat, 4)],
        [round(min_lon, 4), round(min_lat, 4)],
    ]
    return {"type": "Polygon", "coordinates": [ring]}
