import { evaluateRisk } from '../domain/riskEngine';
import type {
  CorridorHeatmap,
  TripAnalyzeResponse,
} from '../types/api';

const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
const HOURLY_VARS = 'wind_speed_10m,wind_gusts_10m,rain,showers,snowfall,temperature_2m';
const CHUNK_SIZE = 50;
const CELL_STEP = 0.25; // ~17 mi cells keep Open-Meteo cost low & fast

interface HourlyRecord {
  times: string[];
  wind_mph: (number | null)[];
  wind_gust_mph: (number | null)[];
  rain_in_hr: (number | null)[];
  snow_in_hr: (number | null)[];
  temp_f: (number | null)[];
}

function quantize(v: number): number {
  return Math.round(v / CELL_STEP) * CELL_STEP;
}

function cellKey(lat: number, lon: number): string {
  return `${quantize(lat).toFixed(2)},${quantize(lon).toFixed(2)}`;
}

function parseRecord(raw: any): HourlyRecord {
  const h = raw?.hourly ?? {};
  const times: string[] = Array.isArray(h.time) ? h.time : [];
  const n = times.length;
  const wind_mph: (number | null)[] = [];
  const wind_gust_mph: (number | null)[] = [];
  const rain_in_hr: (number | null)[] = [];
  const snow_in_hr: (number | null)[] = [];
  const temp_f: (number | null)[] = [];

  for (let i = 0; i < n; i++) {
    const w = typeof h.wind_speed_10m?.[i] === 'number' ? Math.max(0, h.wind_speed_10m[i]) : null;
    const g = typeof h.wind_gusts_10m?.[i] === 'number' ? Math.max(0, h.wind_gusts_10m[i]) : null;
    const r = typeof h.rain?.[i] === 'number' ? Math.max(0, h.rain[i]) : null;
    const sh = typeof h.showers?.[i] === 'number' ? Math.max(0, h.showers[i]) : null;
    const sn = typeof h.snowfall?.[i] === 'number' ? Math.max(0, h.snowfall[i]) : null;
    const tf = typeof h.temperature_2m?.[i] === 'number' ? h.temperature_2m[i] : null;
    wind_mph.push(w);
    wind_gust_mph.push(g);
    // Open-Meteo liquid rain = rain + showers (never raw precipitation!)
    rain_in_hr.push(r === null && sh === null ? null : (r ?? 0) + (sh ?? 0));
    snow_in_hr.push(sn);
    temp_f.push(tf);
  }

  return { times, wind_mph, wind_gust_mph, rain_in_hr, snow_in_hr, temp_f };
}

function findTimeIndex(times: string[], targetUtcIso: string): number {
  if (!times.length) return 0;
  const ms = Date.parse(targetUtcIso);
  if (Number.isNaN(ms)) return 0;
  const floored = new Date(ms);
  floored.setUTCMinutes(0, 0, 0);
  const stamp = floored.toISOString().slice(0, 16);
  const exact = times.indexOf(stamp);
  if (exact >= 0) return exact;
  const t0 = Date.parse(`${times[0]}:00Z`);
  if (Number.isNaN(t0)) return 0;
  return Math.max(0, Math.min(times.length - 1, Math.round((ms - t0) / 3_600_000)));
}

function lerpAt(arr: (number | null)[], fracHr: number): { val: number | null; clamped: boolean } {
  if (!arr.length) return { val: null, clamped: false };
  const maxIdx = arr.length - 1;
  const clamped = fracHr > maxIdx;
  const f = Math.max(0, Math.min(maxIdx, fracHr));
  const i0 = Math.floor(f);
  const i1 = Math.min(maxIdx, i0 + 1);
  const v0 = arr[i0];
  const v1 = arr[i1];
  if (v0 === null && v1 === null) return { val: null, clamped };
  if (v0 === null) return { val: v1, clamped };
  if (v1 === null || i0 === i1) return { val: v0, clamped };
  return { val: v0 + (v1 - v0) * (f - i0), clamped };
}

function ceilAt(arr: (number | null)[], fracHr: number): number | null {
  if (!arr.length) return null;
  const idx = Math.max(0, Math.min(arr.length - 1, Math.ceil(fracHr)));
  return arr[idx] ?? null;
}

/**
 * Browser-side Open-Meteo rescue when a shared cloud backend IP (e.g. Render Free)
 * hits Open-Meteo's per-IP 429 limit. Open-Meteo supports CORS `*` natively, so
 * every viewer fetches live weather cleanly from their own IP quota.
 */
export async function hydrateWeatherFromBrowser(
  trip: TripAnalyzeResponse,
  loadWeightLb: number,
  signal?: AbortSignal
): Promise<TripAnalyzeResponse | null> {
  const unique = new Map<string, { lat: number; lon: number }>();

  for (const r of trip.routes) {
    for (const cp of r.checkpoints_base_10mi) {
      const k = cellKey(cp.lat, cp.lon);
      if (!unique.has(k)) {
        unique.set(k, { lat: Number(quantize(cp.lat).toFixed(2)), lon: Number(quantize(cp.lon).toFixed(2)) });
      }
    }
  }

  if (unique.size === 0) return null;

  const entries = Array.from(unique.entries());
  const chunks: typeof entries[] = [];
  for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
    chunks.push(entries.slice(i, i + CHUNK_SIZE));
  }

  const wxMap = new Map<string, HourlyRecord>();
  try {
    await Promise.all(
      chunks.map(async (chunk) => {
        const lats = chunk.map(([, c]) => c.lat).join(',');
        const lons = chunk.map(([, c]) => c.lon).join(',');
        const url = `${OPEN_METEO_URL}?latitude=${lats}&longitude=${lons}&hourly=${HOURLY_VARS}&wind_speed_unit=mph&precipitation_unit=inch&temperature_unit=fahrenheit&timezone=UTC&forecast_days=7&models=best_match`;
        const res = await fetch(url, { signal });
        if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
        const data = await res.json();
        const list = Array.isArray(data) ? data : [data];
        for (let i = 0; i < chunk.length && i < list.length; i++) {
          wxMap.set(chunk[i][0], parseRecord(list[i]));
        }
      })
    );
  } catch {
    return null;
  }

  if (wxMap.size === 0) return null;

  const refIso = trip.meta.reference_time_utc;
  const nowMs = Date.now();
  let forecastMaxUtc: string | null = null;
  let missingCount = 0;

  const hydratedRoutes = trip.routes.map((route) => {
    const cps = route.checkpoints_base_10mi.map((cp) => {
      const rec = wxMap.get(cellKey(cp.lat, cp.lon));
      if (!rec || !rec.times.length) {
        missingCount += 1;
        return cp;
      }
      if (!forecastMaxUtc) {
        const last = rec.times[rec.times.length - 1];
        forecastMaxUtc = last.length === 16 ? `${last}:00Z` : last;
      }
      const t0Ms = Date.parse(`${rec.times[0]}:00Z`);
      const etaMs = Date.parse(cp.eta_utc);
      const fracHr = (etaMs - t0Ms) / 3_600_000;
      const hoursFromNow = Math.max(0, (etaMs - nowMs) / 3_600_000);
      const apiMaxHr = rec.times.length - 1;

      const w = lerpAt(rec.wind_mph, fracHr);
      const gVal = ceilAt(rec.wind_gust_mph, fracHr);
      const rVal = ceilAt(rec.rain_in_hr, fracHr);
      const sVal = ceilAt(rec.snow_in_hr, fracHr);
      const t = lerpAt(rec.temp_f, fracHr);
      const wxMissing = w.val === null || rVal === null || sVal === null;
      if (wxMissing) missingCount += 1;

      const refIdx = findTimeIndex(rec.times, refIso);
      const slice = (arr: (number | null)[]) =>
        arr.slice(refIdx, refIdx + 97).map((v) => (v === null ? null : Math.round(v * 100) / 100));

      const risk = evaluateRisk(
        {
          wind_mph: w.val,
          rain_in_hr: rVal,
          snow_in_hr: sVal,
          weather_missing: wxMissing,
        },
        loadWeightLb
      );

      return {
        ...cp,
        weather: {
          wind_mph: w.val === null ? null : Math.round(w.val * 10) / 10,
          wind_gust_mph: gVal === null ? null : Math.round(gVal * 10) / 10,
          rain_in_hr: rVal === null ? null : Math.round(rVal * 100) / 100,
          snow_in_hr: sVal === null ? null : Math.round(sVal * 100) / 100,
          temp_f: t.val === null ? null : Math.round(t.val * 10) / 10,
          weather_missing: wxMissing,
          is_extended_forecast: hoursFromNow > 48,
          is_forecast_clamped: hoursFromNow > apiMaxHr || w.clamped,
        },
        hourly_slice: {
          wind_mph: slice(rec.wind_mph),
          rain_in_hr: slice(rec.rain_in_hr),
          snow_in_hr: slice(rec.snow_in_hr),
        },
        risk,
      };
    });

    return {
      ...route,
      checkpoints_base_10mi: cps,
    };
  });

  // Build 49h corridor heatmap matrix from the deduplicated station cells
  const hours = 49;
  const stLon: number[] = [];
  const stLat: number[] = [];
  const windMat: (number | null)[][] = [];
  const rainMat: (number | null)[][] = [];
  const snowMat: (number | null)[][] = [];

  for (const [key, coord] of entries.slice(0, 150)) {
    const rec = wxMap.get(key);
    if (!rec || !rec.times.length) continue;
    const startIdx = findTimeIndex(rec.times, refIso);
    const row = (arr: (number | null)[]) =>
      Array.from({ length: hours }, (_, h) => {
        const idx = Math.min(arr.length - 1, startIdx + h);
        const v = arr[idx];
        return typeof v === 'number' ? Math.round(v * 100) / 100 : null;
      });
    stLon.push(coord.lon);
    stLat.push(coord.lat);
    windMat.push(row(rec.wind_mph));
    rainMat.push(row(rec.rain_in_hr));
    snowMat.push(row(rec.snow_in_hr));
  }

  const minLon = stLon.length ? Math.min(...stLon) - 0.5 : -125;
  const maxLon = stLon.length ? Math.max(...stLon) + 0.5 : -66;
  const minLat = stLat.length ? Math.min(...stLat) - 0.5 : 24;
  const maxLat = stLat.length ? Math.max(...stLat) + 0.5 : 50;

  const corridor_heatmap: CorridorHeatmap = {
    hours,
    reference_time_utc: refIso,
    bounds: [minLon, minLat, maxLon, maxLat],
    mask_polygon: trip.corridor_heatmap?.mask_polygon ?? { type: 'Polygon', coordinates: [] },
    stations: {
      lon: stLon,
      lat: stLat,
      wind_mph: windMat,
      rain_in_hr: rainMat,
      snow_in_hr: snowMat,
    },
  };

  return {
    ...trip,
    meta: {
      ...trip.meta,
      weather_provider: 'open-meteo',
      data_source: trip.meta.provider === 'fallback' ? 'sample_fallback' : 'live',
      forecast_max_utc: forecastMaxUtc ?? trip.meta.forecast_max_utc ?? '',
      weather_missing_count: missingCount,
    },
    routes: hydratedRoutes,
    corridor_heatmap,
  };
}
