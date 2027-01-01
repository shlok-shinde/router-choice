import type { HeatmapMetric, RouteOption, ThemeMode } from '../types/api';

const MI_PER_DEG_LAT = 69.0467;

export function milesPerDegLon(latDeg: number): number {
  return Math.max(10, Math.cos((latDeg * Math.PI) / 180) * MI_PER_DEG_LAT);
}

/**
 * Minimum distance in miles from point (lon, lat) to a polyline segment [(x1,y1), (x2,y2)].
 */
function pointToSegmentMiles(
  lon: number,
  lat: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  scaleLon: number
): number {
  const px = lon * scaleLon;
  const py = lat * MI_PER_DEG_LAT;
  const ax = x1 * scaleLon;
  const ay = y1 * MI_PER_DEG_LAT;
  const bx = x2 * scaleLon;
  const by = y2 * MI_PER_DEG_LAT;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Simplify a polyline to <= maxPts vertices so corridor mask distance checks stay <2ms.
 */
function downsampleLine(coords: [number, number][], maxPts = 120): [number, number][] {
  if (coords.length <= maxPts) return coords;
  const out: [number, number][] = [];
  const step = (coords.length - 1) / (maxPts - 1);
  for (let i = 0; i < maxPts - 1; i++) {
    out.push(coords[Math.round(i * step)]);
  }
  out.push(coords[coords.length - 1]);
  return out;
}

export interface CorridorBounds {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

export function computePaddedCorridorBounds(
  routes: RouteOption[],
  stationBounds?: [number, number, number, number],
  padMiles = 48
): CorridorBounds {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  for (const r of routes) {
    for (const [lon, lat] of r.geometry.coordinates) {
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }

  if (stationBounds && (!Number.isFinite(minLon) || stationBounds.length === 4)) {
    minLon = Math.min(minLon, stationBounds[0]);
    minLat = Math.min(minLat, stationBounds[1]);
    maxLon = Math.max(maxLon, stationBounds[2]);
    maxLat = Math.max(maxLat, stationBounds[3]);
  }

  if (!Number.isFinite(minLon)) {
    return { minLon: -112.5, minLat: 38.5, maxLon: -104.0, maxLat: 42.3 };
  }

  const midLat = (minLat + maxLat) / 2;
  const padLat = padMiles / MI_PER_DEG_LAT;
  const padLon = padMiles / milesPerDegLon(midLat);

  return {
    minLon: minLon - padLon,
    minLat: minLat - padLat,
    maxLon: maxLon + padLon,
    maxLat: maxLat + padLat,
  };
}

/**
 * Color ramps matching 04-map-heatmap-and-ux.md §3.3 & 00-final-blueprint.md §4.1.
 * Lower tails fade smoothly to alpha=0 so calm corridors show clean basemap roads!
 */
type ColorStop = [number, number, number, number, number]; // [value, r, g, b, a (0..255)]

const RAMP_RISK_LIGHT: ColorStop[] = [
  [0.0, 13, 148, 136, 0],
  [0.25, 13, 148, 136, 28],
  [0.7, 13, 148, 136, 68],
  [1.15, 217, 119, 6, 112],
  [1.85, 234, 88, 12, 148],
  [2.65, 190, 18, 60, 174],
  [3.4, 136, 19, 55, 194],
  [4.0, 46, 16, 101, 208],
];

const RAMP_RISK_DARK: ColorStop[] = [
  [0.0, 45, 212, 191, 0],
  [0.25, 45, 212, 191, 30],
  [0.7, 45, 212, 191, 70],
  [1.15, 251, 191, 36, 116],
  [1.85, 251, 146, 60, 152],
  [2.65, 244, 63, 94, 178],
  [3.4, 225, 29, 72, 196],
  [4.0, 168, 85, 247, 205],
];

const RAMP_WIND: ColorStop[] = [
  [0, 148, 163, 184, 0],
  [12, 148, 163, 184, 0],
  [19, 253, 224, 71, 46],
  [25, 250, 204, 21, 92],
  [35, 251, 146, 60, 142],
  [45, 225, 29, 72, 176],
  [55, 76, 5, 100, 206],
  [70, 46, 16, 101, 215],
];

const RAMP_RAIN: ColorStop[] = [
  [0, 56, 189, 248, 0],
  [0.02, 56, 189, 248, 0],
  [0.08, 56, 189, 248, 72],
  [0.15, 14, 165, 233, 110],
  [0.25, 37, 99, 235, 140],
  [0.5, 67, 56, 202, 172],
  [1.0, 88, 28, 135, 202],
  [1.3, 59, 7, 100, 212],
];

const RAMP_SNOW: ColorStop[] = [
  [0, 165, 243, 252, 0],
  [0.05, 165, 243, 252, 0],
  [0.2, 103, 232, 249, 68],
  [0.5, 56, 189, 248, 108],
  [1.0, 96, 165, 250, 142],
  [2.0, 129, 140, 248, 172],
  [3.0, 192, 38, 211, 198],
  [3.6, 134, 25, 143, 210],
];

export const METRIC_MAX_VALUE: Record<HeatmapMetric, number> = {
  risk: 4.0,
  wind: 70.0,
  rain: 1.3,
  snow: 3.6,
};

export function sampleRampRGBA(
  metric: HeatmapMetric,
  value: number,
  theme: ThemeMode
): [number, number, number, number] {
  const stops =
    metric === 'risk'
      ? theme === 'dark'
        ? RAMP_RISK_DARK
        : RAMP_RISK_LIGHT
      : metric === 'wind'
      ? RAMP_WIND
      : metric === 'rain'
      ? RAMP_RAIN
      : RAMP_SNOW;

  if (value <= stops[0][0]) {
    return [stops[0][1], stops[0][2], stops[0][3], stops[0][4]];
  }
  const last = stops[stops.length - 1];
  if (value >= last[0]) {
    return [last[1], last[2], last[3], last[4]];
  }
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (value >= a[0] && value <= b[0]) {
      const t = (value - a[0]) / Math.max(1e-9, b[0] - a[0]);
      return [
        Math.round(a[1] + t * (b[1] - a[1])),
        Math.round(a[2] + t * (b[2] - a[2])),
        Math.round(a[3] + t * (b[3] - a[3])),
        Math.round(a[4] + t * (b[4] - a[4])),
      ];
    }
  }
  return [0, 0, 0, 0];
}

export function buildRampLut256(metric: HeatmapMetric, theme: ThemeMode): Uint8Array {
  const lut = new Uint8Array(256 * 4);
  const maxVal = METRIC_MAX_VALUE[metric];
  for (let i = 0; i < 256; i++) {
    const val = (i / 255) * maxVal;
    const [r, g, b, a] = sampleRampRGBA(metric, val, theme);
    lut[i * 4 + 0] = r;
    lut[i * 4 + 1] = g;
    lut[i * 4 + 2] = b;
    lut[i * 4 + 3] = a;
  }
  return lut;
}

/**
 * Compute smooth feathered corridor mask alpha [0..255] over a grid inside bounds.
 * Full opacity within 28 mi of any route centerline; smooth smoothstep fade to 0 at 44 mi.
 */
export function buildCorridorMaskGrid(
  routes: RouteOption[],
  bounds: CorridorBounds,
  width: number,
  height: number,
  innerMiles = 28,
  outerMiles = 45
): Uint8Array {
  const mask = new Uint8Array(width * height);
  const midLat = (bounds.minLat + bounds.maxLat) / 2;
  const scaleLon = milesPerDegLon(midLat);
  const simplified = routes.map((r) => downsampleLine(r.geometry.coordinates, 100));

  for (let y = 0; y < height; y++) {
    // y=0 is top (maxLat)
    const lat = bounds.maxLat - (y / (height - 1)) * (bounds.maxLat - bounds.minLat);
    for (let x = 0; x < width; x++) {
      const lon = bounds.minLon + (x / (width - 1)) * (bounds.maxLon - bounds.minLon);
      let minDist = Infinity;
      for (const line of simplified) {
        for (let i = 0; i < line.length - 1; i++) {
          const d = pointToSegmentMiles(
            lon,
            lat,
            line[i][0],
            line[i][1],
            line[i + 1][0],
            line[i + 1][1],
            scaleLon
          );
          if (d < minDist) minDist = d;
          if (minDist <= innerMiles) break;
        }
        if (minDist <= innerMiles) break;
      }

      let alpha = 0;
      if (minDist <= innerMiles) {
        alpha = 1;
      } else if (minDist < outerMiles) {
        const u = 1 - (minDist - innerMiles) / (outerMiles - innerMiles);
        alpha = u * u * (3 - 2 * u); // smoothstep
      }
      mask[y * width + x] = Math.round(alpha * 255);
    }
  }
  return mask;
}
