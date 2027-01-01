import { describe, expect, it } from 'vitest';
import vectorsFile from '../../data/risk-rule-vectors.json';
import sampleCorridor from '../../data/sample-corridor-den-slc.json';
import {
  compareRankKeys,
  computeVoronoiWeights,
  evaluateRisk,
  interpolateTruckPosition,
  resampleCheckpoints,
  rescoreTripLocally,
  scanEarliestSafeDeparture,
  scoreRain,
  scoreSnow,
  scoreWindBase,
} from '../riskEngine';
import type { RankKeyTuple, TripAnalyzeResponse } from '../../types/api';

describe('Shared Golden Test Vectors (T01–T30 parity with backend)', () => {
  const vectors = vectorsFile.vectors as any[];

  it('T01: Wind half-open boundaries [0,25), [25,35), [35,45), [45,55), [55,+inf)', () => {
    const v = vectors.find((x) => x.id === 'T01');
    for (const c of v.input.cases) {
      expect(scoreWindBase(c.wind_mph)).toBe(c.expected_score);
      const res = evaluateRisk(
        { wind_mph: c.wind_mph, rain_in_hr: 0, snow_in_hr: 0 },
        v.input.load_weight_lb
      );
      expect(res.score).toBe(c.expected_score);
      expect(res.label).toBe(c.expected_label);
    }
  });

  it('T02: Rain boundaries with strict >1.00 for No Travel', () => {
    const v = vectors.find((x) => x.id === 'T02');
    for (const c of v.input.cases) {
      expect(scoreRain(c.rain_in_hr)).toBe(c.expected_score);
      const res = evaluateRisk({ wind_mph: 0, rain_in_hr: c.rain_in_hr, snow_in_hr: 0 }, 0);
      expect(res.label).toBe(c.expected_label);
    }
  });

  it('T03: Snow boundaries with strict >3.0 for No Travel', () => {
    const v = vectors.find((x) => x.id === 'T03');
    for (const c of v.input.cases) {
      expect(scoreSnow(c.snow_in_hr)).toBe(c.expected_score);
      const res = evaluateRisk({ wind_mph: 0, rain_in_hr: 0, snow_in_hr: c.snow_in_hr }, 0);
      expect(res.label).toBe(c.expected_label);
    }
  });

  it('T04: IEEE-754 float trap (0.1 + 0.15 === 0.25 -> High)', () => {
    const v = vectors.find((x) => x.id === 'T04');
    const sum = v.input.rain_a + v.input.rain_b;
    const res = evaluateRisk(
      { wind_mph: v.input.wind_mph, rain_in_hr: sum, snow_in_hr: v.input.snow_in_hr },
      v.input.load_weight_lb
    );
    expect(res.score).toBe(v.expected.score);
    expect(res.label).toBe(v.expected.label);
    expect(res.dominant_factor).toBe(v.expected.dominant_factor);
  });

  it('T05: Wind 45-54.99 mph load boundary (30,000 vs 30,001 lb)', () => {
    const v = vectors.find((x) => x.id === 'T05');
    for (const c of v.input.cases) {
      const res = evaluateRisk(
        { wind_mph: c.wind_mph, rain_in_hr: c.rain_in_hr, snow_in_hr: c.snow_in_hr },
        c.load_weight_lb
      );
      expect(res.score).toBe(c.expected.score);
      expect(res.label).toBe(c.expected.label);
      expect(res.escalated_by_load).toBe(c.expected.escalated_by_load);
      expect(res.dominant_factor).toBe(c.expected.dominant_factor);
    }
  });

  it('T06: Wind 35-44.99 mph load boundary (40,000 vs 40,001 lb)', () => {
    const v = vectors.find((x) => x.id === 'T06');
    for (const c of v.input.cases) {
      const res = evaluateRisk(
        { wind_mph: c.wind_mph, rain_in_hr: c.rain_in_hr, snow_in_hr: c.snow_in_hr },
        c.load_weight_lb
      );
      expect(res.score).toBe(c.expected.score);
      expect(res.label).toBe(c.expected.label);
      expect(res.escalated_by_load).toBe(c.expected.escalated_by_load);
      expect(res.dominant_factor).toBe(c.expected.dominant_factor);
    }
  });

  it('T07: Wind >= 55 mph is No Travel for any load (not escalated)', () => {
    const v = vectors.find((x) => x.id === 'T07');
    for (const c of v.input.cases) {
      const res = evaluateRisk(
        { wind_mph: c.wind_mph, rain_in_hr: c.rain_in_hr, snow_in_hr: c.snow_in_hr },
        c.load_weight_lb
      );
      expect(res.score).toBe(4);
      expect(res.escalated_by_load).toBe(false);
      expect(res.dominant_factor).toBe('wind');
    }
  });

  it('T08 & T09: Multi-hazard max severity and tie-break priority', () => {
    const t08 = vectors.find((x) => x.id === 'T08');
    const r8 = evaluateRisk(
      { wind_mph: t08.input.wind_mph, rain_in_hr: t08.input.rain_in_hr, snow_in_hr: t08.input.snow_in_hr },
      t08.input.load_weight_lb
    );
    expect(r8.score).toBe(t08.expected.score);
    expect(r8.dominant_factor).toBe(t08.expected.dominant_factor);

    const t09 = vectors.find((x) => x.id === 'T09');
    const r9 = evaluateRisk(
      { wind_mph: t09.input.wind_mph, rain_in_hr: t09.input.rain_in_hr, snow_in_hr: t09.input.snow_in_hr },
      t09.input.load_weight_lb
    );
    expect(r9.score).toBe(t09.expected.score);
    expect(r9.dominant_factor).toBe(t09.expected.dominant_factor);
    expect(r9.contributing_factors).toEqual(t09.expected.contributing_factors);
  });

  it('T13 & T16: Voronoi telescoping weights sum identically & prevent distortion', () => {
    const w50 = computeVoronoiWeights([0, 50, 100, 105]);
    expect(w50).toEqual([25, 50, 27.5, 2.5]);
    expect(w50.reduce((a, b) => a + b, 0)).toBe(105);

    const w101 = computeVoronoiWeights([0, 50, 100, 101]);
    expect(w101).toEqual([25, 50, 25.5, 0.5]);
    const scores = [0, 0, 3, 3];
    const weightedAvg =
      w101.reduce((acc, w, i) => acc + w * scores[i], 0) / w101.reduce((a, b) => a + b, 0);
    expect(weightedAvg).toBeCloseTo(0.772, 3);
  });

  it('T24–T28: Lexicographic rank_key prevents No Travel inversion & handles ties', () => {
    const toKey = (r: any): RankKeyTuple => [
      Math.round(r.no_travel_miles * 10) / 10,
      Math.round(r.severe_miles * 10) / 10,
      Math.round(r.high_miles * 10) / 10,
      Math.round(r.weighted_avg_risk * 1000) / 1000,
      Math.round(r.duration_min * 10) / 10,
      Math.round(r.distance_miles * 10) / 10,
      r.id,
    ];

    for (const id of ['T24', 'T25', 'T26', 'T27', 'T28']) {
      const v = vectors.find((x) => x.id === id);
      const sorted = [...v.input.routes].sort((a: any, b: any) =>
        compareRankKeys(toKey(a), toKey(b))
      );
      expect(sorted[0].id).toBe(v.expected.winner_id);
    }
  });

  it('T29: scanEarliestSafeDeparture finds earliest safe shift (+6h on route-b) when all routes have No Travel', () => {
    const refUtc = '2027-01-01T15:00:00Z';
    const makeUnsafeRoute = (id: string, label: string, clearAtHour: number | null) => ({
      id,
      label,
      route_source: 'primary' as const,
      detour_pct: 0,
      truck_restricted: true,
      total_miles: 100,
      duration_seconds: 3600,
      eta_method: 'step_interpolation' as const,
      geometry: { type: 'LineString' as const, coordinates: [[-105, 40], [-106, 40]] as [number, number][] },
      eta_profile: [[0, 0], [100, 3600]] as [number, number][],
      checkpoints_base_10mi: [
        {
          index: 0,
          mile: 0,
          lat: 40,
          lon: -105,
          segment_miles: 100,
          eta_utc: refUtc,
          eta_local: '2027-01-01T08:00:00-07:00',
          tz_abbr: 'MST',
          day_offset: 0,
          weather: {
            wind_mph: 50,
            wind_gust_mph: 60,
            rain_in_hr: 0,
            snow_in_hr: 0,
            temp_f: 30,
            weather_missing: false,
            is_extended_forecast: false,
            is_forecast_clamped: false,
          },
          hourly_slice: {
            wind_mph: Array.from({ length: 49 }, (_, h) =>
              clearAtHour !== null && h >= clearAtHour ? 20 : 50
            ),
            rain_in_hr: Array(49).fill(0),
            snow_in_hr: Array(49).fill(0),
          },
          risk: evaluateRisk({ wind_mph: 50, rain_in_hr: 0, snow_in_hr: 0 }, 35000),
        },
      ],
      summary: {
        miles_by_tier: { low: 0, moderate: 0, high: 0, severe: 0, no_travel: 100 },
        weighted_avg_risk: 4,
        rank_key: [100, 0, 0, 4, 60, 100, id] as RankKeyTuple,
      },
    });

    const routes = [
      makeUnsafeRoute('route-a', 'I-80 W', 12),
      makeUnsafeRoute('route-b', 'I-70 W', 6),
      makeUnsafeRoute('route-c', 'US-40 W', 10),
    ];
    const safe = scanEarliestSafeDeparture(routes, refUtc, 35000);
    expect(safe).not.toBeNull();
    expect(safe!.shift_hours).toBe(6);
    expect(safe!.route_id).toBe('route-b');
  });

  it('T30: Missing weather telemetry never silently classifies as clear', () => {
    const res = evaluateRisk(
      { wind_mph: null, rain_in_hr: 0, snow_in_hr: 0, weather_missing: true },
      35000
    );
    expect(res.dominant_factor).toBe('missing');
  });
});

describe('Local Instant Re-scoring & Interval Resampling (DEN → SLC Sample)', () => {
  const trip = sampleCorridor as unknown as TripAnalyzeResponse;

  it('matches exact backend Hero weight-flip numbers on Route A (15k/30k/30,001/35k/40,001/45k)', () => {
    const check = (lb: number) =>
      rescoreTripLocally(trip, lb, 25).routes.find((r) => r.id === 'route-a')!.summary.miles_by_tier;

    // 10-mi base parity check
    const check10 = (lb: number) =>
      rescoreTripLocally(trip, lb, 10).routes.find((r) => r.id === 'route-a')!.summary.miles_by_tier;

    expect(check10(15000).no_travel).toBe(0);
    expect(check10(15000).severe).toBe(90);
    expect(check10(30000).no_travel).toBe(0);
    expect(check10(30000).severe).toBe(90);
    expect(check10(30001).no_travel).toBe(90);
    expect(check10(30001).severe).toBe(0);
    expect(check10(35000).no_travel).toBe(90);
    expect(check10(35000).severe).toBe(0);
    expect(check10(40001).no_travel).toBe(90);
    expect(check10(40001).severe).toBe(50);
    expect(check10(45000).no_travel).toBe(90);
    expect(check10(45000).severe).toBe(50);
    expect(check10(45000).high).toBe(0);

    // 25-mi still shows dramatic No Travel escalation cleanly
    expect(check(30000).no_travel).toBe(0);
    expect(check(35000).no_travel).toBeGreaterThan(0);
  });

  it('re-scores load weight changes locally in <15ms and flips No Travel miles above 30k lb', () => {
    const at25k = rescoreTripLocally(trip, 25000, 25);
    const at45k = rescoreTripLocally(trip, 45000, 25);

    expect(at25k.rescoreMs).toBeLessThan(15);
    expect(at45k.rescoreMs).toBeLessThan(15);

    const routeA25 = at25k.routes.find((r) => r.id === 'route-a')!;
    const routeA45 = at45k.routes.find((r) => r.id === 'route-a')!;

    expect(routeA45.summary.miles_by_tier.no_travel).toBeGreaterThanOrEqual(
      routeA25.summary.miles_by_tier.no_travel
    );
  });

  it('resamples checkpoints cleanly for 10 / 25 / 50 mi while conserving total route miles', () => {
    const route = trip.routes[0];
    for (const step of [10, 25, 50] as const) {
      const cps = resampleCheckpoints(route.checkpoints_base_10mi, step, route.total_miles);
      const sum = cps.reduce((acc, cp) => acc + cp.segment_miles, 0);
      expect(sum).toBeCloseTo(route.total_miles, 0);
      expect(cps[0].mile).toBe(0);
      expect(cps[cps.length - 1].mile).toBeCloseTo(route.total_miles, 0);
    }
  });

  it('interpolates truck ghost position smoothly across departure -> enroute -> arrived', () => {
    const route = trip.routes[0];
    const start = interpolateTruckPosition(route, 0);
    const mid = interpolateTruckPosition(route, route.duration_seconds * 0.5);
    const end = interpolateTruckPosition(route, route.duration_seconds + 600);

    expect(start.status).toBe('waiting');
    expect(mid.status).toBe('enroute');
    expect(mid.mile).toBeGreaterThan(100);
    expect(end.status).toBe('arrived');
  });
});
