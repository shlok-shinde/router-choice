export type RiskScore = 0 | 1 | 2 | 3 | 4;

export type RiskLabel = 'Low' | 'Moderate' | 'High' | 'Severe' | 'No Travel';

export type SamplingInterval = 10 | 25 | 50;

export type HeatmapMetric = 'risk' | 'wind' | 'rain' | 'snow';

export type ThemeMode = 'light' | 'dark';

export interface LocationPoint {
  label: string;
  lat: number;
  lon: number;
}

export interface TripAnalyzeRequest {
  origin: LocationPoint;
  destination: LocationPoint;
  departure_time: string;
  load_weight_lb: number;
  interval_miles: SamplingInterval;
}

export interface CheckpointWeather {
  wind_mph: number | null;
  wind_gust_mph: number | null;
  rain_in_hr: number | null;
  snow_in_hr: number | null;
  temp_f: number | null;
  weather_missing: boolean;
  is_extended_forecast: boolean;
  is_forecast_clamped: boolean;
}

export interface CheckpointHourlySlice {
  wind_mph: (number | null)[];
  wind_gust_mph?: (number | null)[];
  rain_in_hr: (number | null)[];
  snow_in_hr: (number | null)[];
}

export interface RiskResult {
  score: RiskScore;
  label: RiskLabel;
  base_wind_score: RiskScore;
  load_wind_score: RiskScore;
  rain_score: RiskScore;
  snow_score: RiskScore;
  escalated_by_load: boolean;
  dominant_factor: 'wind+load' | 'wind' | 'snow' | 'rain' | 'missing' | 'clear';
  contributing_factors: string[];
  explanation: string;
  rule_triggered?: string;
}

export interface Checkpoint {
  index: number;
  mile: number;
  lat: number;
  lon: number;
  segment_miles: number;
  eta_utc: string;
  eta_local: string;
  tz_abbr: string;
  day_offset: number;
  weather: CheckpointWeather;
  hourly_slice?: CheckpointHourlySlice;
  risk: RiskResult;
}

export interface MilesByTier {
  low: number;
  moderate: number;
  high: number;
  severe: number;
  no_travel: number;
}

export type RankKeyTuple = [number, number, number, number, number, number, string];

export interface RouteSummary {
  miles_by_tier: MilesByTier;
  weighted_avg_risk: number;
  rank_key: RankKeyTuple;
}

export interface RouteOption {
  id: string;
  label: string;
  route_source: 'primary' | 'diversity' | 'via_waypoint' | 'fallback';
  detour_pct: number;
  truck_restricted: boolean;
  total_miles: number;
  duration_seconds: number;
  eta_method: 'step_interpolation' | 'proportional_fallback';
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  eta_profile: [number, number][];
  checkpoints_base_10mi: Checkpoint[];
  checkpoints?: Checkpoint[]; // resampled client-side for active interval
  summary: RouteSummary;
}

export interface EarliestSafeDeparture {
  shift_hours: number;
  departure_utc: string;
  route_id: string;
  route_label: string;
  no_travel_miles: number;
  severe_miles: number;
}

export interface Recommendation {
  recommended_route_id: string;
  all_routes_unsafe: boolean;
  deciding_criterion: string;
  explanation: string;
  earliest_safe_departure: EarliestSafeDeparture | null;
}

export interface CorridorStations {
  lon: number[];
  lat: number[];
  wind_mph: (number | null)[][];
  rain_in_hr: (number | null)[][];
  snow_in_hr: (number | null)[][];
}

export interface CorridorHeatmap {
  hours: number;
  reference_time_utc: string;
  bounds: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  mask_polygon?: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: any;
  };
  stations: CorridorStations;
}

export interface TripMeta {
  request_id: string;
  provider: string;
  weather_provider: string;
  data_source: 'live' | 'sample_fallback' | 'cached';
  cache_hit?: { routes: boolean; weather: boolean };
  reference_time_utc: string;
  horizon_hours: number;
  forecast_max_utc: string;
  weather_missing_count: number;
  fallback_reason?: string;
}

export interface TripAnalyzeResponse {
  meta: TripMeta;
  routes: RouteOption[];
  recommendation: Recommendation;
  corridor_heatmap: CorridorHeatmap;
}

export interface PresetCorridor {
  id: string;
  shortLabel: string;
  title: string;
  subtitle: string;
  highlight: string;
  origin: LocationPoint;
  destination: LocationPoint;
  defaultLoadLb?: number;
}

export interface GeocodeSuggestion {
  label: string;
  lat: number;
  lon: number;
  state?: string;
  source?: 'hub' | 'geoapify' | 'photon';
}

export interface PinnedCheckpoint {
  routeId: string;
  checkpointIndex: number; // index inside resampled checkpoints
}
