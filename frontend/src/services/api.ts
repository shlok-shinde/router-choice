import { searchLocalHubs } from '../data/usHubs';
import type {
  GeocodeSuggestion,
  PresetCorridor,
  RouteOption,
  TripAnalyzeRequest,
  TripAnalyzeResponse,
} from '../types/api';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || 'http://localhost:8000';

export function getApiBaseUrl(): string {
  return API_BASE;
}

export interface AnalyzeOptions {
  signal?: AbortSignal;
  onColdStart?: () => void;
}

export async function analyzeTrip(
  payload: TripAnalyzeRequest,
  options: AnalyzeOptions = {}
): Promise<TripAnalyzeResponse> {
  const coldTimer = window.setTimeout(() => {
    options.onColdStart?.();
  }, 3500);

  try {
    const res = await fetch(`${API_BASE}/api/trips/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: options.signal,
    });

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        detail = err?.error || err?.detail || detail;
      } catch {
        // ignore json parse failure
      }
      throw new Error(detail);
    }

    const data = (await res.json()) as TripAnalyzeResponse;
    return data;
  } finally {
    window.clearTimeout(coldTimer);
  }
}

export async function autocompleteLocations(
  query: string,
  signal?: AbortSignal
): Promise<GeocodeSuggestion[]> {
  const localMatches = searchLocalHubs(query, 6);
  const trimmed = query.trim();
  if (trimmed.length < 3) {
    return localMatches;
  }

  try {
    const res = await fetch(
      `${API_BASE}/api/geocode/autocomplete?q=${encodeURIComponent(trimmed)}&country=us`,
      { signal }
    );
    if (!res.ok) return localMatches;
    const data = await res.json();
    const remote: GeocodeSuggestion[] = (data?.results || data || []).map((item: any) => ({
      label: item.label || item.name,
      lat: Number(item.lat),
      lon: Number(item.lon ?? item.lng),
      state: item.state,
      source: item.source || 'geoapify',
    }));

    // Merge local hubs first, deduplicating by lower-case label
    const seen = new Set(localMatches.map((m) => m.label.toLowerCase()));
    const merged = [...localMatches];
    for (const r of remote) {
      if (r.label && !seen.has(r.label.toLowerCase())) {
        seen.add(r.label.toLowerCase());
        merged.push(r);
      }
    }
    return merged.slice(0, 7);
  } catch {
    return localMatches;
  }
}

export async function fetchBackendPresets(): Promise<PresetCorridor[] | null> {
  try {
    const res = await fetch(`${API_BASE}/api/presets`);
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data?.presets) ? data.presets : Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportTripBriefJson(
  trip: TripAnalyzeResponse,
  routes: RouteOption[],
  loadWeightLb: number,
  intervalMiles: number,
  originLabel: string,
  destLabel: string
) {
  const payload = {
    exported_at: new Date().toISOString(),
    product: 'Spotter RouteChoice',
    corridor: `${originLabel} -> ${destLabel}`,
    load_weight_lb: loadWeightLb,
    interval_miles: intervalMiles,
    data_source: trip.meta.data_source,
    recommendation: trip.recommendation,
    routes: routes.map((r) => ({
      id: r.id,
      label: r.label,
      total_miles: r.total_miles,
      duration_minutes: Math.round(r.duration_seconds / 60),
      summary: r.summary,
      checkpoints: (r.checkpoints || r.checkpoints_base_10mi).map((cp) => ({
        mile: cp.mile,
        eta_local: cp.eta_local,
        tz_abbr: cp.tz_abbr,
        wind_mph: cp.weather.wind_mph,
        wind_gust_mph: cp.weather.wind_gust_mph,
        rain_in_hr: cp.weather.rain_in_hr,
        snow_in_hr: cp.weather.snow_in_hr,
        risk_tier: cp.risk.label,
        risk_score: cp.risk.score,
        escalated_by_load: cp.risk.escalated_by_load,
        rule_triggered: cp.risk.rule_triggered || cp.risk.explanation,
      })),
    })),
  };

  const slug = `${originLabel}-${destLabel}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  triggerDownload(
    `routechoice-brief-${slug}-${loadWeightLb}lb.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  );
}

export function exportTripBriefCsv(
  routes: RouteOption[],
  loadWeightLb: number,
  originLabel: string,
  destLabel: string
) {
  const headers = [
    'route_id',
    'route_label',
    'mile',
    'segment_miles',
    'eta_local',
    'tz_abbr',
    'wind_mph',
    'wind_gust_mph',
    'rain_in_hr',
    'snow_in_hr',
    'risk_score',
    'risk_label',
    'escalated_by_load',
    'dominant_factor',
    'rule_explanation',
  ];

  const escapeCsv = (val: unknown) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const rows: string[] = [headers.join(',')];
  for (const r of routes) {
    const cps = r.checkpoints || r.checkpoints_base_10mi;
    for (const cp of cps) {
      rows.push(
        [
          r.id,
          r.label,
          cp.mile,
          cp.segment_miles,
          cp.eta_local,
          cp.tz_abbr,
          cp.weather.wind_mph ?? '',
          cp.weather.wind_gust_mph ?? '',
          cp.weather.rain_in_hr ?? '',
          cp.weather.snow_in_hr ?? '',
          cp.risk.score,
          cp.risk.label,
          cp.risk.escalated_by_load,
          cp.risk.dominant_factor,
          cp.risk.explanation,
        ]
          .map(escapeCsv)
          .join(',')
      );
    }
  }

  const slug = `${originLabel}-${destLabel}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  triggerDownload(
    `routechoice-brief-${slug}-${loadWeightLb}lb.csv`,
    rows.join('\n'),
    'text/csv;charset=utf-8'
  );
}
