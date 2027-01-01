import type {
  Checkpoint,
  CorridorHeatmap,
  EarliestSafeDeparture,
  MilesByTier,
  RankKeyTuple,
  Recommendation,
  RiskLabel,
  RiskResult,
  RiskScore,
  RouteOption,
  RouteSummary,
  SamplingInterval,
  TripAnalyzeResponse,
} from '../types/api';

export const RISK_LABELS: Record<RiskScore, RiskLabel> = {
  0: 'Low',
  1: 'Moderate',
  2: 'High',
  3: 'Severe',
  4: 'No Travel',
};

export const RISK_COLORS_LIGHT: Record<RiskScore, string> = {
  0: '#0D9488',
  1: '#D97706',
  2: '#EA580C',
  3: '#BE123C',
  4: '#2E1065',
};

export const RISK_COLORS_DARK: Record<RiskScore, string> = {
  0: '#2DD4BF',
  1: '#FBBF24',
  2: '#FB923C',
  3: '#F43F5E',
  4: '#FAFAFA',
};

/**
 * Exact scaled integer comparison eliminates IEEE-754 boundary drift
 * (e.g., 0.1 + 0.15 === 0.25000000000000006 -> exact 250000 vs 250000).
 * Scale factor 1e6 covers 6 decimal places cleanly (rain 0.0999 vs 0.10, etc.).
 */
const SCALE = 1_000_000;
function toScaled(x: number): number {
  return Math.round(x * SCALE);
}

/**
 * Wind (sustained wind_speed_10m, mph) — exact half-open intervals:
 *   [0, 25)   -> 0 (Low)
 *   [25, 35)  -> 1 (Moderate)
 *   [35, 45)  -> 2 (High)
 *   [45, 55)  -> 3 (Severe)
 *   [55, inf) -> 4 (No Travel)
 */
export function scoreWindBase(windMph: number): RiskScore {
  const v = Math.max(0, windMph);
  const s = toScaled(v);
  if (s >= 55 * SCALE) return 4;
  if (s >= 45 * SCALE) return 3;
  if (s >= 35 * SCALE) return 2;
  if (s >= 25 * SCALE) return 1;
  return 0;
}

/**
 * Rain (liquid rain + showers, in/hr) — exact half-open intervals:
 *   [0, 0.10)    -> 0 (Low)
 *   [0.10, 0.25) -> 1 (Moderate)
 *   [0.25, 0.50) -> 2 (High)
 *   [0.50, 1.00] -> 3 (Severe)   <-- 1.00 inclusive!
 *   (1.00, inf)  -> 4 (No Travel) <-- >1.00 strict!
 */
export function scoreRain(rainInHr: number): RiskScore {
  const v = Math.max(0, rainInHr);
  const s = toScaled(v);
  if (s > 1 * SCALE) return 4;
  if (s >= Math.round(0.5 * SCALE)) return 3;
  if (s >= Math.round(0.25 * SCALE)) return 2;
  if (s >= Math.round(0.1 * SCALE)) return 1;
  return 0;
}

/**
 * Snow (new snowfall rate, in/hr) — exact half-open intervals:
 *   [0, 0.5)   -> 0 (Low)
 *   [0.5, 1.0) -> 1 (Moderate)
 *   [1.0, 2.0) -> 2 (High)
 *   [2.0, 3.0] -> 3 (Severe)   <-- 3.0 inclusive!
 *   (3.0, inf) -> 4 (No Travel) <-- >3.0 strict!
 */
export function scoreSnow(snowInHr: number): RiskScore {
  const v = Math.max(0, snowInHr);
  const s = toScaled(v);
  if (s > 3 * SCALE) return 4;
  if (s >= 2 * SCALE) return 3;
  if (s >= 1 * SCALE) return 2;
  if (s >= Math.round(0.5 * SCALE)) return 1;
  return 0;
}

/**
 * Load weight escalation rules (strict > boundaries on user load_weight_lb):
 *   wind >= 55 mph                      -> No Travel (4) for any load (NOT load-escalated)
 *   45 <= wind < 55 mph & weight > 30k  -> No Travel (4) (load-escalated!)
 *   35 <= wind < 45 mph & weight > 40k  -> Severe (3)    (load-escalated!)
 */
export function scoreWindWithLoad(
  windMph: number,
  loadWeightLb: number
): { baseScore: RiskScore; loadScore: RiskScore; escalated: boolean; rule: string } {
  const baseScore = scoreWindBase(windMph);
  const v = Math.max(0, windMph);
  const ws = toScaled(v);
  const w = Number(loadWeightLb);

  if (ws >= 55 * SCALE) {
    return {
      baseScore,
      loadScore: 4,
      escalated: false,
      rule: 'Wind ≥ 55 mph → No Travel (all loads)',
    };
  }
  if (ws >= 45 * SCALE && w > 30_000) {
    return {
      baseScore,
      loadScore: 4,
      escalated: true,
      rule: '45–54 mph + >30,000 lb → No Travel',
    };
  }
  if (ws >= 35 * SCALE && w > 40_000) {
    return {
      baseScore,
      loadScore: 3,
      escalated: true,
      rule: '35–44 mph + >40,000 lb → Severe',
    };
  }

  let rule = 'Wind < 25 mph → Low';
  if (baseScore === 3) rule = '45–54 mph (≤30,000 lb) → Severe';
  else if (baseScore === 2) rule = '35–44 mph (≤40,000 lb) → High';
  else if (baseScore === 1) rule = '25–34 mph → Moderate';

  return { baseScore, loadScore: baseScore, escalated: false, rule };
}

function fmtNum(val: number, decimals: number): string {
  return val.toFixed(decimals);
}

/**
 * Combined checkpoint risk score with deterministic tie-break priority:
 *   "wind+load" > "wind" > "snow" > "rain"
 */
export function evaluateRisk(
  input: {
    wind_mph: number | null;
    rain_in_hr: number | null;
    snow_in_hr: number | null;
    weather_missing?: boolean;
  },
  loadWeightLb: number
): RiskResult {
  const windMissing = input.wind_mph === null || input.wind_mph === undefined || Number.isNaN(input.wind_mph);
  const rainMissing = input.rain_in_hr === null || input.rain_in_hr === undefined || Number.isNaN(input.rain_in_hr);
  const snowMissing = input.snow_in_hr === null || input.snow_in_hr === undefined || Number.isNaN(input.snow_in_hr);

  if (input.weather_missing && windMissing && rainMissing && snowMissing) {
    return {
      score: 0,
      label: 'Low',
      base_wind_score: 0,
      load_wind_score: 0,
      rain_score: 0,
      snow_score: 0,
      escalated_by_load: false,
      dominant_factor: 'missing',
      contributing_factors: ['missing'],
      explanation: 'Weather telemetry unavailable for this checkpoint.',
      rule_triggered: 'Missing weather data (flagged, not defaulted to clear)',
    };
  }

  const windVal = windMissing ? 0 : Math.max(0, input.wind_mph!);
  const rainVal = rainMissing ? 0 : Math.max(0, input.rain_in_hr!);
  const snowVal = snowMissing ? 0 : Math.max(0, input.snow_in_hr!);

  const windRes = scoreWindWithLoad(windVal, loadWeightLb);
  const rainScore = rainMissing ? 0 : scoreRain(rainVal);
  const snowScore = snowMissing ? 0 : scoreSnow(snowVal);

  const maxScore = Math.max(
    windRes.baseScore,
    windRes.loadScore,
    rainScore,
    snowScore
  ) as RiskScore;

  if (maxScore === 0) {
    return {
      score: 0,
      label: 'Low',
      base_wind_score: windRes.baseScore,
      load_wind_score: windRes.loadScore,
      rain_score: rainScore,
      snow_score: snowScore,
      escalated_by_load: false,
      dominant_factor: windMissing || rainMissing || snowMissing ? 'missing' : 'clear',
      contributing_factors: windMissing || rainMissing || snowMissing ? ['partial_missing'] : [],
      explanation:
        windMissing || rainMissing || snowMissing
          ? 'Partial weather data missing; available readings are Low risk.'
          : 'Clear corridor conditions below all risk thresholds.',
      rule_triggered: 'All hazards in Low tier',
    };
  }

  const contributing: string[] = [];
  if (windRes.loadScore === maxScore && windRes.escalated) contributing.push('wind+load');
  if ((windRes.baseScore === maxScore || windRes.loadScore === maxScore) && !contributing.includes('wind')) {
    if (!windRes.escalated || windRes.baseScore === maxScore) contributing.push('wind');
  }
  if (snowScore === maxScore) contributing.push('snow');
  if (rainScore === maxScore) contributing.push('rain');

  // Strict tie-break priority: "wind+load" > "wind" > "snow" > "rain"
  let dominant_factor: RiskResult['dominant_factor'] = 'rain';
  if (windRes.escalated && windRes.loadScore === maxScore) dominant_factor = 'wind+load';
  else if (windRes.loadScore === maxScore || windRes.baseScore === maxScore) dominant_factor = 'wind';
  else if (snowScore === maxScore) dominant_factor = 'snow';
  else dominant_factor = 'rain';

  let rule_triggered = '';
  let explanation = '';
  const loadFmt = Math.round(loadWeightLb).toLocaleString('en-US');

  if (dominant_factor === 'wind+load') {
    rule_triggered = windRes.rule;
    explanation = `Wind ${fmtNum(windVal, 1)} mph (${RISK_LABELS[windRes.baseScore]}) escalated to ${RISK_LABELS[maxScore]} at ${loadFmt} lb (${windRes.rule}).`;
  } else if (dominant_factor === 'wind') {
    rule_triggered = windRes.rule;
    explanation = `Wind ${fmtNum(windVal, 1)} mph triggers ${RISK_LABELS[maxScore]} (${windRes.rule}).`;
  } else if (dominant_factor === 'snow') {
    const band =
      snowScore === 4
        ? '>3.0 in/hr'
        : snowScore === 3
        ? '2.0–3.0 in/hr'
        : snowScore === 2
        ? '1.0–1.99 in/hr'
        : '0.5–0.99 in/hr';
    rule_triggered = `Snow ${band} → ${RISK_LABELS[snowScore]}`;
    explanation = `Snowfall ${fmtNum(snowVal, 2)} in/hr triggers ${RISK_LABELS[maxScore]} (${band}).`;
  } else {
    const band =
      rainScore === 4
        ? '>1.00 in/hr'
        : rainScore === 3
        ? '0.50–1.00 in/hr'
        : rainScore === 2
        ? '0.25–0.49 in/hr'
        : '0.10–0.24 in/hr';
    rule_triggered = `Rain ${band} → ${RISK_LABELS[rainScore]}`;
    explanation = `Rain ${fmtNum(rainVal, 2)} in/hr triggers ${RISK_LABELS[maxScore]} (${band}).`;
  }

  return {
    score: maxScore,
    label: RISK_LABELS[maxScore],
    base_wind_score: windRes.baseScore,
    load_wind_score: windRes.loadScore,
    rain_score: rainScore,
    snow_score: snowScore,
    escalated_by_load: windRes.escalated && windRes.loadScore === maxScore,
    dominant_factor,
    contributing_factors: contributing,
    explanation,
    rule_triggered,
  };
}

/**
 * Voronoi / midpoint segment mile weights.
 * Proven telescoping sum: sum(w_i) === d_n - d_0 === total_miles.
 */
export function computeVoronoiWeights(miles: number[]): number[] {
  const n = miles.length;
  if (n === 0) return [];
  if (n === 1) return [0];
  const weights: number[] = new Array(n);
  weights[0] = (miles[1] - miles[0]) / 2;
  for (let i = 1; i < n - 1; i++) {
    weights[i] = (miles[i + 1] - miles[i - 1]) / 2;
  }
  weights[n - 1] = (miles[n - 1] - miles[n - 2]) / 2;
  return weights;
}

/**
 * Client-side resampling from checkpoints_base_10mi to 10 / 25 / 50 mi interval.
 * Picks the closest base checkpoint to each target distance d = 0, step, 2*step, ..., L
 * (always preserving start & exact destination endpoint), then recomputes Voronoi weights
 * so total miles always telescope exactly to route.total_miles.
 */
export function resampleCheckpoints(
  baseCheckpoints: Checkpoint[],
  intervalMiles: SamplingInterval,
  totalMiles: number
): Checkpoint[] {
  if (baseCheckpoints.length === 0) return [];
  if (intervalMiles === 10) {
    const weights = computeVoronoiWeights(baseCheckpoints.map((c) => c.mile));
    return baseCheckpoints.map((cp, idx) => ({
      ...cp,
      index: idx,
      segment_miles: Number(weights[idx].toFixed(3)),
    }));
  }

  const endMile = totalMiles > 0 ? totalMiles : baseCheckpoints[baseCheckpoints.length - 1].mile;
  const targets: number[] = [];
  for (let d = 0; d < endMile - 0.05; d += intervalMiles) {
    targets.push(d);
  }
  targets.push(endMile);

  // For each target mile, choose closest base checkpoint (deduplicating identical indices)
  const chosenIndices: number[] = [];
  let cursor = 0;
  for (const t of targets) {
    while (
      cursor < baseCheckpoints.length - 1 &&
      Math.abs(baseCheckpoints[cursor + 1].mile - t) <= Math.abs(baseCheckpoints[cursor].mile - t)
    ) {
      cursor++;
    }
    if (chosenIndices.length === 0 || chosenIndices[chosenIndices.length - 1] !== cursor) {
      chosenIndices.push(cursor);
    }
  }

  // Always include final destination checkpoint
  const lastIdx = baseCheckpoints.length - 1;
  if (chosenIndices[chosenIndices.length - 1] !== lastIdx) {
    chosenIndices.push(lastIdx);
  }

  const selected = chosenIndices.map((idx) => baseCheckpoints[idx]);
  const weights = computeVoronoiWeights(selected.map((c) => c.mile));

  return selected.map((cp, idx) => ({
    ...cp,
    index: idx,
    segment_miles: Number(weights[idx].toFixed(3)),
  }));
}

function roundTo(x: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

export function computeRouteSummary(
  routeId: string,
  checkpoints: Checkpoint[],
  totalMiles: number,
  durationSeconds: number
): RouteSummary {
  const miles_by_tier: MilesByTier = {
    low: 0,
    moderate: 0,
    high: 0,
    severe: 0,
    no_travel: 0,
  };

  let weightedSum = 0;
  let totalWeight = 0;

  for (const cp of checkpoints) {
    const w = Math.max(0, cp.segment_miles);
    totalWeight += w;
    weightedSum += w * cp.risk.score;
    switch (cp.risk.score) {
      case 0:
        miles_by_tier.low += w;
        break;
      case 1:
        miles_by_tier.moderate += w;
        break;
      case 2:
        miles_by_tier.high += w;
        break;
      case 3:
        miles_by_tier.severe += w;
        break;
      case 4:
        miles_by_tier.no_travel += w;
        break;
    }
  }

  const weighted_avg_risk = totalWeight > 0 ? weightedSum / totalWeight : 0;
  const durationMin = durationSeconds / 60;
  const effectiveMiles = totalMiles > 0 ? totalMiles : totalWeight;

  const rank_key: RankKeyTuple = [
    roundTo(miles_by_tier.no_travel, 1),
    roundTo(miles_by_tier.severe, 1),
    roundTo(miles_by_tier.high, 1),
    roundTo(weighted_avg_risk, 3),
    roundTo(durationMin, 1),
    roundTo(effectiveMiles, 1),
    routeId,
  ];

  return {
    miles_by_tier: {
      low: roundTo(miles_by_tier.low, 1),
      moderate: roundTo(miles_by_tier.moderate, 1),
      high: roundTo(miles_by_tier.high, 1),
      severe: roundTo(miles_by_tier.severe, 1),
      no_travel: roundTo(miles_by_tier.no_travel, 1),
    },
    weighted_avg_risk: roundTo(weighted_avg_risk, 2),
    rank_key,
  };
}

export function compareRankKeys(a: RankKeyTuple, b: RankKeyTuple): number {
  for (let i = 0; i < 6; i++) {
    if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
  }
  return a[6].localeCompare(b[6]);
}

function buildRecommendationExplanation(
  winner: RouteOption,
  runnerUp: RouteOption | undefined,
  allUnsafe: boolean
): { deciding_criterion: string; explanation: string } {
  if (allUnsafe) {
    return {
      deciding_criterion: 'no_travel_miles',
      explanation: `All 3 routes include No Travel segments (${winner.summary.miles_by_tier.no_travel.toFixed(1)} mi fewest on ${winner.label}). Consider delaying departure.`,
    };
  }
  if (!runnerUp) {
    return {
      deciding_criterion: 'single_route',
      explanation: `${winner.label} evaluated with ${winner.summary.miles_by_tier.severe.toFixed(1)} Severe mi.`,
    };
  }

  const w = winner.summary.rank_key;
  const r = runnerUp.summary.rank_key;
  const deltaMin = Math.round((winner.duration_seconds - runnerUp.duration_seconds) / 60);
  const timeSuffix =
    deltaMin > 0 ? ` (+${deltaMin} min vs ${runnerUp.label})` : deltaMin < 0 ? ` (${deltaMin} min faster)` : '';

  if (w[0] < r[0]) {
    return {
      deciding_criterion: 'no_travel_miles',
      explanation: `${winner.label} avoids No Travel (0.0 mi vs ${r[0].toFixed(1)} mi on ${runnerUp.label})${timeSuffix}.`,
    };
  }
  if (w[1] < r[1]) {
    return {
      deciding_criterion: 'severe_miles',
      explanation: `${winner.label} has fewer Severe miles (${w[1].toFixed(1)} vs ${r[1].toFixed(1)} mi on ${runnerUp.label})${timeSuffix}.`,
    };
  }
  if (w[2] < r[2]) {
    return {
      deciding_criterion: 'high_miles',
      explanation: `Tied on Severe mi (${w[1].toFixed(1)}); ${winner.label} has fewer High miles (${w[2].toFixed(1)} vs ${r[2].toFixed(1)} mi on ${runnerUp.label})${timeSuffix}.`,
    };
  }
  if (w[3] < r[3]) {
    return {
      deciding_criterion: 'weighted_avg_risk',
      explanation: `Lower distance-weighted risk (${w[3].toFixed(2)} vs ${r[3].toFixed(2)} on ${runnerUp.label})${timeSuffix}.`,
    };
  }
  return {
    deciding_criterion: 'duration_min',
    explanation: `Weather risk tied; ${winner.label} is shortest travel time (${Math.round(winner.duration_seconds / 60)} min vs ${Math.round(runnerUp.duration_seconds / 60)} min).`,
  };
}

/**
 * Scan +1..+48h departure shift using each checkpoint's hourly_slice (0 extra API calls!)
 * to find the earliest safe (0 No Travel miles) departure window when all 3 routes are unsafe.
 */
export function scanEarliestSafeDeparture(
  routes: RouteOption[],
  referenceTimeUtc: string,
  loadWeightLb: number,
  maxShiftHours = 48
): EarliestSafeDeparture | null {
  const hasSlices = routes.some((r) =>
    r.checkpoints_base_10mi.some(
      (cp) => cp.hourly_slice && cp.hourly_slice.wind_mph && cp.hourly_slice.wind_mph.length > 0
    )
  );
  if (!hasSlices) return null;

  const refMs = Date.parse(referenceTimeUtc);
  if (Number.isNaN(refMs)) return null;

  for (let shift = 1; shift <= maxShiftHours; shift++) {
    let bestRoute: { route: RouteOption; sevMiles: number } | null = null;
    for (const route of routes) {
      let ntMiles = 0;
      let sevMiles = 0;
      let hasAnyData = false;
      for (const cp of route.checkpoints_base_10mi) {
        const slice = cp.hourly_slice;
        if (!slice) continue;
        const cpEtaMs = Date.parse(cp.eta_utc);
        const baseHour = Number.isNaN(cpEtaMs) ? 0 : Math.round((cpEtaMs - refMs) / 3_600_000);
        const idx = baseHour + shift;
        if (idx < 0 || idx >= slice.wind_mph.length) {
          // If beyond slice length, clamp to last available hour
          const clampedIdx = Math.min(Math.max(idx, 0), slice.wind_mph.length - 1);
          const wind = slice.wind_mph[clampedIdx] ?? null;
          const rain = slice.rain_in_hr?.[clampedIdx] ?? null;
          const snow = slice.snow_in_hr?.[clampedIdx] ?? null;
          hasAnyData = true;
          const risk = evaluateRisk({ wind_mph: wind, rain_in_hr: rain, snow_in_hr: snow }, loadWeightLb);
          if (risk.score === 4) ntMiles += cp.segment_miles;
          else if (risk.score === 3) sevMiles += cp.segment_miles;
        } else {
          const wind = slice.wind_mph[idx] ?? null;
          const rain = slice.rain_in_hr?.[idx] ?? null;
          const snow = slice.snow_in_hr?.[idx] ?? null;
          hasAnyData = true;
          const risk = evaluateRisk({ wind_mph: wind, rain_in_hr: rain, snow_in_hr: snow }, loadWeightLb);
          if (risk.score === 4) ntMiles += cp.segment_miles;
          else if (risk.score === 3) sevMiles += cp.segment_miles;
        }
      }
      if (hasAnyData && roundTo(ntMiles, 1) === 0) {
        if (!bestRoute || sevMiles < bestRoute.sevMiles) {
          bestRoute = { route, sevMiles: roundTo(sevMiles, 1) };
        }
      }
    }
    if (bestRoute) {
      return {
        shift_hours: shift,
        departure_utc: new Date(refMs + shift * 3_600_000).toISOString(),
        route_id: bestRoute.route.id,
        route_label: bestRoute.route.label,
        no_travel_miles: 0,
        severe_miles: bestRoute.sevMiles,
      };
    }
  }
  return null;
}

/**
 * Full instant local re-scoring engine (<1 ms, 0 API calls).
 * Runs on every Load Weight slider tick or Sampling Interval toggle!
 */
export function rescoreTripLocally(
  trip: TripAnalyzeResponse,
  loadWeightLb: number,
  intervalMiles: SamplingInterval
): {
  routes: RouteOption[];
  recommendation: Recommendation;
  rescoreMs: number;
} {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const updatedRoutes: RouteOption[] = trip.routes.map((route) => {
    const scoredBase: Checkpoint[] = route.checkpoints_base_10mi.map((cp) => ({
      ...cp,
      risk: evaluateRisk(
        {
          wind_mph: cp.weather.wind_mph,
          rain_in_hr: cp.weather.rain_in_hr,
          snow_in_hr: cp.weather.snow_in_hr,
          weather_missing: cp.weather.weather_missing,
        },
        loadWeightLb
      ),
    }));

    const checkpoints = resampleCheckpoints(scoredBase, intervalMiles, route.total_miles);
    const summary = computeRouteSummary(
      route.id,
      checkpoints,
      route.total_miles,
      route.duration_seconds
    );

    return {
      ...route,
      checkpoints_base_10mi: scoredBase,
      checkpoints,
      summary,
    };
  });

  const sorted = [...updatedRoutes].sort((a, b) =>
    compareRankKeys(a.summary.rank_key, b.summary.rank_key)
  );
  const winner = sorted[0];
  const runnerUp = sorted[1];
  const allUnsafe = sorted.length > 0 && sorted.every((r) => r.summary.rank_key[0] > 0);

  const { deciding_criterion, explanation } = buildRecommendationExplanation(
    winner,
    runnerUp,
    allUnsafe
  );

  const earliest_safe_departure = allUnsafe
    ? scanEarliestSafeDeparture(updatedRoutes, trip.meta.reference_time_utc, loadWeightLb)
    : null;

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    routes: updatedRoutes,
    recommendation: {
      recommended_route_id: winner?.id ?? '',
      all_routes_unsafe: allUnsafe,
      deciding_criterion,
      explanation,
      earliest_safe_departure,
    },
    rescoreMs: Math.max(0.1, roundTo(t1 - t0, 2)),
  };
}

/**
 * Compute continuous float risk score [0..4] for the corridor heatmap Combined Risk texture
 * when Load Weight changes — runs ~6,370 evals in <0.3 ms!
 */
export function computeHeatmapRiskGrid(
  heatmap: CorridorHeatmap,
  loadWeightLb: number
): Float32Array {
  const nStations = heatmap.stations.lon.length;
  const nHours = heatmap.hours;
  const out = new Float32Array(nStations * nHours);

  for (let s = 0; s < nStations; s++) {
    const wArr = heatmap.stations.wind_mph[s] ?? [];
    const rArr = heatmap.stations.rain_in_hr[s] ?? [];
    const snArr = heatmap.stations.snow_in_hr[s] ?? [];
    const offset = s * nHours;
    for (let h = 0; h < nHours; h++) {
      const wind = wArr[h] ?? null;
      const rain = rArr[h] ?? null;
      const snow = snArr[h] ?? null;
      if (wind === null && rain === null && snow === null) {
        out[offset + h] = 0;
        continue;
      }
      const wScore = wind !== null ? scoreWindWithLoad(wind, loadWeightLb).loadScore : 0;
      const rScore = rain !== null ? scoreRain(rain) : 0;
      const sScore = snow !== null ? scoreSnow(snow) : 0;
      out[offset + h] = Math.max(wScore, rScore, sScore);
    }
  }
  return out;
}

/**
 * Build 49-hour corridor risk sparkline + peak wind mph series for the Timeline Scrubber track.
 */
export function computeCorridorSparkline(
  heatmap: CorridorHeatmap,
  loadWeightLb: number
): { maxRisk: number[]; p90Risk: number[]; peakWind: number[] } {
  const nStations = heatmap.stations.lon.length;
  const nHours = heatmap.hours;
  const maxRisk = new Array<number>(nHours).fill(0);
  const p90Risk = new Array<number>(nHours).fill(0);
  const peakWind = new Array<number>(nHours).fill(0);

  if (nStations === 0) return { maxRisk, p90Risk, peakWind };

  const riskGrid = computeHeatmapRiskGrid(heatmap, loadWeightLb);
  const col = new Float32Array(nStations);

  for (let h = 0; h < nHours; h++) {
    let mRisk = 0;
    let mWind = 0;
    for (let s = 0; s < nStations; s++) {
      const r = riskGrid[s * nHours + h];
      col[s] = r;
      if (r > mRisk) mRisk = r;
      const w = heatmap.stations.wind_mph[s]?.[h] ?? 0;
      if (w > mWind) mWind = w;
    }
    col.sort();
    maxRisk[h] = mRisk;
    p90Risk[h] = col[Math.min(nStations - 1, Math.floor(nStations * 0.9))];
    peakWind[h] = mWind;
  }

  return { maxRisk, p90Risk, peakWind };
}

/**
 * Compute great-circle bearing (degrees clockwise from north) between two lon/lat points.
 */
function bearingDeg(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const toRad = Math.PI / 180;
  const φ1 = lat1 * toRad;
  const φ2 = lat2 * toRad;
  const Δλ = (lon2 - lon1) * toRad;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export interface TruckGhostState {
  lon: number;
  lat: number;
  bearing: number;
  mile: number;
  status: 'waiting' | 'enroute' | 'arrived';
  label: string;
}

/**
 * Inverse-ETA truck position lookup d(T) along a route polyline.
 * Uses eta_profile [[mile, elapsed_sec], ...] so speed slows through cities and speeds on interstates.
 */
export function interpolateTruckPosition(
  route: RouteOption,
  elapsedSeconds: number
): TruckGhostState {
  const cps = route.checkpoints_base_10mi;
  const coords = route.geometry.coordinates;
  const startPt = coords[0] ?? [cps[0]?.lon ?? -104.99, cps[0]?.lat ?? 39.74];
  const endPt =
    coords[coords.length - 1] ?? [
      cps[cps.length - 1]?.lon ?? -111.89,
      cps[cps.length - 1]?.lat ?? 40.76,
    ];

  if (elapsedSeconds <= 0) {
    const nextPt = coords[1] ?? endPt;
    const hrs = Math.abs(elapsedSeconds) / 3600;
    return {
      lon: startPt[0],
      lat: startPt[1],
      bearing: bearingDeg(startPt[0], startPt[1], nextPt[0], nextPt[1]),
      mile: 0,
      status: 'waiting',
      label: hrs >= 0.1 ? `Departs in ${hrs.toFixed(1)}h` : 'At origin',
    };
  }

  if (elapsedSeconds >= route.duration_seconds) {
    const prevPt = coords[Math.max(0, coords.length - 2)] ?? startPt;
    return {
      lon: endPt[0],
      lat: endPt[1],
      bearing: bearingDeg(prevPt[0], prevPt[1], endPt[0], endPt[1]),
      mile: route.total_miles,
      status: 'arrived',
      label: '✓ Arrived',
    };
  }

  // Inverse lookup in eta_profile to get current mile d(T)
  let targetMile = (elapsedSeconds / route.duration_seconds) * route.total_miles;
  const profile = route.eta_profile;
  if (profile && profile.length >= 2) {
    for (let i = 0; i < profile.length - 1; i++) {
      const [m0, t0] = profile[i];
      const [m1, t1] = profile[i + 1];
      if (elapsedSeconds >= t0 && elapsedSeconds <= t1) {
        const frac = t1 > t0 ? (elapsedSeconds - t0) / (t1 - t0) : 0;
        targetMile = m0 + frac * (m1 - m0);
        break;
      }
    }
  }

  // Interpolate position along checkpoints_base_10mi (fast & exact mile mapping)
  if (cps.length >= 2) {
    for (let i = 0; i < cps.length - 1; i++) {
      const a = cps[i];
      const b = cps[i + 1];
      if (targetMile >= a.mile && targetMile <= b.mile) {
        const frac = b.mile > a.mile ? (targetMile - a.mile) / (b.mile - a.mile) : 0;
        const lon = a.lon + frac * (b.lon - a.lon);
        const lat = a.lat + frac * (b.lat - a.lat);
        return {
          lon,
          lat,
          bearing: bearingDeg(a.lon, a.lat, b.lon, b.lat),
          mile: Math.round(targetMile),
          status: 'enroute',
          label: `MI ${Math.round(targetMile)}`,
        };
      }
    }
  }

  return {
    lon: startPt[0],
    lat: startPt[1],
    bearing: bearingDeg(startPt[0], startPt[1], endPt[0], endPt[1]),
    mile: Math.round(targetMile),
    status: 'enroute',
    label: `MI ${Math.round(targetMile)}`,
  };
}
