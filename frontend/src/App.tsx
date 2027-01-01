import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { TripControls } from './components/TripControls';
import { RouteCards } from './components/RouteCards';
import { TimelineScrubber } from './components/TimelineScrubber';
import { StatusBanners } from './components/StatusBanners';
import { MapCanvas } from './map/MapCanvas';
import { PRESET_CORRIDORS } from './data/presets';
import sampleDenSlcRaw from './data/sample-corridor-den-slc.json';
import {
  computeCorridorSparkline,
  rescoreTripLocally,
} from './domain/riskEngine';
import {
  analyzeTrip,
  exportTripBriefCsv,
  exportTripBriefJson,
  fetchBackendPresets,
} from './services/api';
import { hydrateWeatherFromBrowser } from './services/openMeteoRescue';
import type {
  HeatmapMetric,
  LocationPoint,
  PinnedCheckpoint,
  PresetCorridor,
  SamplingInterval,
  ThemeMode,
  TripAnalyzeResponse,
} from './types/api';

const SAMPLE_FALLBACK_DATA = sampleDenSlcRaw as unknown as TripAnalyzeResponse;

function toLocalDateTimeInput(isoUtc: string): string {
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    now.setMinutes(0, 0, 0);
    return toLocalDateTimeInput(now.toISOString());
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultDepartureInput(): string {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return toLocalDateTimeInput(d.toISOString());
}

function localInputToUtcIso(val: string): string {
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString();
  return parsed.toISOString();
}

function shortCityCode(label: string): string {
  const map: Record<string, string> = {
    'denver, co': 'DEN',
    'salt lake city, ut': 'SLC',
    'chicago, il': 'CHI',
    'buffalo, ny': 'BUF',
    'atlanta, ga': 'ATL',
    'dallas, tx': 'DAL',
  };
  const key = label.trim().toLowerCase();
  if (map[key]) return map[key];
  const city = label.split(',')[0].trim();
  return city.slice(0, 3).toUpperCase() || 'HUB';
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [metric, setMetric] = useState<HeatmapMetric>('risk');
  const [railOpen, setRailOpen] = useState(true);

  const [presets, setPresets] = useState<PresetCorridor[]>(PRESET_CORRIDORS);
  const [activePresetId, setActivePresetId] = useState<string | null>('den-slc');

  const [origin, setOrigin] = useState<LocationPoint>(PRESET_CORRIDORS[0].origin);
  const [destination, setDestination] = useState<LocationPoint>(PRESET_CORRIDORS[0].destination);
  const [departureInput, setDepartureInput] = useState<string>(() => defaultDepartureInput());
  const [loadWeightLb, setLoadWeightLb] = useState<number>(35000);
  const [intervalMiles, setIntervalMiles] = useState<SamplingInterval>(25);

  // Authoritative base trip response (cached raw weather + 10-mi base checkpoints + 49h heatmap)
  const [trip, setTrip] = useState<TripAnalyzeResponse>(SAMPLE_FALLBACK_DATA);
  const [loadingStep, setLoadingStep] = useState<0 | 1 | 2 | 3>(0);
  const [coldStart, setColdStart] = useState(false);

  const [selectedRouteId, setSelectedRouteId] = useState<string>(
    SAMPLE_FALLBACK_DATA.recommendation.recommended_route_id
  );
  const [hoveredRouteId, setHoveredRouteId] = useState<string | null>(null);
  const [pinnedCheckpoint, setPinnedCheckpoint] = useState<PinnedCheckpoint | null>(null);
  const [fitTrigger, setFitTrigger] = useState(0);

  // Rescore telemetry badge pulse
  const [rescoreTick, setRescoreTick] = useState(0);

  // Decoupled 60fps Forecast Timeline playback refs
  const sliderHourRef = useRef<number>(0);
  const [displayHour, setDisplayHour] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  const imperativeTimeHookRef = useRef<((hour: number) => void) | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  // Sync theme attribute on document root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Instant 0ms local re-scoring whenever Load Weight or Sampling Interval changes!
  const scored = useMemo(() => {
    return rescoreTripLocally(trip, loadWeightLb, intervalMiles);
  }, [trip, loadWeightLb, intervalMiles]);

  const sparkline = useMemo(() => {
    return computeCorridorSparkline(trip.corridor_heatmap, loadWeightLb);
  }, [trip.corridor_heatmap, loadWeightLb]);

  // Ensure selectedRouteId always points to a valid route
  useEffect(() => {
    if (!scored.routes.some((r) => r.id === selectedRouteId)) {
      setSelectedRouteId(scored.recommendation.recommended_route_id || scored.routes[0]?.id || '');
    }
  }, [scored.routes, scored.recommendation.recommended_route_id, selectedRouteId]);

  // Check FMCSA light-trailer blowover advisory condition (<=25k lb + wind >=45 mph)
  const lowWeightWindAdvisory = useMemo(() => {
    if (loadWeightLb > 25000) return false;
    return scored.routes.some((r) =>
      r.checkpoints_base_10mi.some((cp) => (cp.weather.wind_mph ?? 0) >= 45)
    );
  }, [loadWeightLb, scored.routes]);

  const hasClampedForecast = useMemo(() => {
    return scored.routes.some((r) =>
      r.checkpoints_base_10mi.some((cp) => cp.weather.is_forecast_clamped)
    );
  }, [scored.routes]);

  const maxHour = Math.max(1, (trip.corridor_heatmap?.hours || 49) - 1);

  const recommendedRoute = useMemo(() => {
    return (
      scored.routes.find((r) => r.id === scored.recommendation.recommended_route_id) ||
      scored.routes[0]
    );
  }, [scored.routes, scored.recommendation.recommended_route_id]);

  const arrivalHourOffset = recommendedRoute ? recommendedRoute.duration_seconds / 3600 : 8;

  const registerImperativeTimeHook = useCallback((fn: (hour: number) => void) => {
    imperativeTimeHookRef.current = fn;
  }, []);

  const setHourSmooth = useCallback(
    (h: number) => {
      const clamped = Math.max(0, Math.min(maxHour, h));
      sliderHourRef.current = clamped;
      imperativeTimeHookRef.current?.(clamped);
      setDisplayHour(clamped);
    },
    [maxHour]
  );

  // 60fps requestAnimationFrame playback loop (updates WebGL uniform every frame, throttles React badge ~15Hz!)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();
    let lastDomUpdate = 0;

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      const rateHoursPerSec = 3.0 * speed; // 1x = 3h/s (~16s full 48h sweep)
      let next = sliderHourRef.current + dtSec * rateHoursPerSec;
      if (next >= maxHour) {
        next = 0; // loop smoothly
      }
      sliderHourRef.current = next;
      imperativeTimeHookRef.current?.(next);

      if (now - lastDomUpdate > 66) {
        lastDomUpdate = now;
        setDisplayHour(next);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, speed, maxHour]);

  // Execute live backend trip analysis with phased loading + graceful fallback
  const runAnalyze = useCallback(
    async (
      o: LocationPoint,
      d: LocationPoint,
      depLocal: string,
      weightLb: number,
      step: SamplingInterval,
      presetId: string | null = activePresetId
    ) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      setColdStart(false);
      setLoadingStep(1);
      setPinnedCheckpoint(null);

      // Gentle visual step progression while backend processes routing+weather+scoring
      const t2 = window.setTimeout(() => setLoadingStep((s) => (s === 1 ? 2 : s)), 420);
      const t3 = window.setTimeout(() => setLoadingStep((s) => (s === 2 ? 3 : s)), 1100);

      try {
        const res = await analyzeTrip(
          {
            origin: o,
            destination: d,
            departure_time: localInputToUtcIso(depLocal),
            load_weight_lb: weightLb,
            interval_miles: step,
          },
          {
            signal: ctrl.signal,
            onColdStart: () => setColdStart(true),
          }
        );

        if (ctrl.signal.aborted) return;

        // If backend returned real routes but its shared IP hit Open-Meteo 429,
        // rescue live hourly weather directly from the viewer's own browser IP (CORS `*`).
        let finalRes = res;
        if (
          res.routes.length > 0 &&
          (res.meta.weather_provider === 'unavailable' ||
            (res.corridor_heatmap?.stations?.lon?.length ?? 0) === 0)
        ) {
          setLoadingStep(2);
          const rescued = await hydrateWeatherFromBrowser(res, weightLb, ctrl.signal);
          if (ctrl.signal.aborted) return;
          if (rescued) {
            finalRes = rescued;
          }
        }

        setTrip(finalRes);
        setSelectedRouteId(finalRes.recommendation.recommended_route_id || finalRes.routes[0]?.id || '');
        setHourSmooth(0);
        setFitTrigger((c) => c + 1);
      } catch (err: any) {
        if (ctrl.signal.aborted || err?.name === 'AbortError') return;
        // Cleanly fall back to bundled DEN->SLC snapshot when backend is unreachable
        if (presetId === 'den-slc' || !trip.routes.length) {
          setTrip({
            ...SAMPLE_FALLBACK_DATA,
            meta: {
              ...SAMPLE_FALLBACK_DATA.meta,
              data_source: 'sample_fallback',
              fallback_reason: 'Live API unavailable',
            },
          });
          setSelectedRouteId(SAMPLE_FALLBACK_DATA.recommendation.recommended_route_id);
          setHourSmooth(0);
          setFitTrigger((c) => c + 1);
        } else {
          setTrip((prev) => ({
            ...prev,
            meta: {
              ...prev.meta,
              data_source: 'sample_fallback',
              fallback_reason: 'Live API unavailable',
            },
          }));
        }
      } finally {
        window.clearTimeout(t2);
        window.clearTimeout(t3);
        if (!ctrl.signal.aborted) {
          setLoadingStep(0);
          setColdStart(false);
        }
      }
    },
    [activePresetId, setHourSmooth, trip.routes.length]
  );

  // Auto-load Hero Corridor (#1 DEN → SLC) on first mount + hydrate presets
  useEffect(() => {
    fetchBackendPresets().then((remote) => {
      if (remote && remote.length > 0) {
        setPresets(remote);
      }
    });
    runAnalyze(
      PRESET_CORRIDORS[0].origin,
      PRESET_CORRIDORS[0].destination,
      departureInput,
      35000,
      25,
      'den-slc'
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keyboard shortcuts: Space (play/pause), ←/→ (±1h, Shift ±6h), 1/2/3 (focus route), Esc (close popover)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        setPinnedCheckpoint(null);
        return;
      }
      if (inInput) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setHourSmooth(Math.round(sliderHourRef.current) + (e.shiftKey ? 6 : 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setHourSmooth(Math.round(sliderHourRef.current) - (e.shiftKey ? 6 : 1));
      } else if (e.key === '1' || e.key === '2' || e.key === '3') {
        const idx = Number(e.key) - 1;
        const ordered = [...scored.routes].sort((a, b) => {
          if (a.id === scored.recommendation.recommended_route_id) return -1;
          if (b.id === scored.recommendation.recommended_route_id) return 1;
          return 0;
        });
        if (ordered[idx]) {
          setSelectedRouteId(ordered[idx].id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [scored.routes, scored.recommendation.recommended_route_id, setHourSmooth]);

  const handleLoadWeightChange = (lb: number) => {
    setLoadWeightLb(lb);
    setRescoreTick((t) => t + 1);
  };

  const handleIntervalChange = (step: SamplingInterval) => {
    setIntervalMiles(step);
    setRescoreTick((t) => t + 1);
    setPinnedCheckpoint(null);
  };

  const handleSelectPreset = (preset: PresetCorridor) => {
    setActivePresetId(preset.id);
    setOrigin(preset.origin);
    setDestination(preset.destination);
    const weight = preset.defaultLoadLb ?? loadWeightLb;
    setLoadWeightLb(weight);
    runAnalyze(preset.origin, preset.destination, departureInput, weight, intervalMiles, preset.id);
  };

  const handleSwap = () => {
    const nextOrigin = destination;
    const nextDest = origin;
    setOrigin(nextOrigin);
    setDestination(nextDest);
    setActivePresetId(null);
  };

  const handleApplySafeShift = (shiftHours: number) => {
    const baseMs = Date.parse(localInputToUtcIso(departureInput));
    if (Number.isNaN(baseMs)) return;
    const shifted = toLocalDateTimeInput(new Date(baseMs + shiftHours * 3_600_000).toISOString());
    setDepartureInput(shifted);
    runAnalyze(origin, destination, shifted, loadWeightLb, intervalMiles, activePresetId);
  };

  const originCp = scored.routes[0]?.checkpoints_base_10mi?.[0];
  const originTzAbbr = originCp?.tz_abbr;
  const originUtcOffsetMinutes = (() => {
    const raw = originCp?.eta_local;
    if (!raw) return null;
    const match = raw.match(/([+-])(\d{2}):(\d{2})$/);
    if (!match) return raw.endsWith('Z') ? 0 : null;
    const sign = match[1] === '-' ? -1 : 1;
    return sign * (Number(match[2]) * 60 + Number(match[3]));
  })();

  const activeCorridorLabel = `${shortCityCode(origin.label)} → ${shortCityCode(destination.label)}`;

  const mobileSummary = recommendedRoute
    ? `${recommendedRoute.label} · ${Math.round(recommendedRoute.total_miles)} mi · ${scored.recommendation.all_routes_unsafe ? 'Unsafe (NT)' : 'Recommended'}`
    : 'Route details';

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <Header
        activeCorridorLabel={activeCorridorLabel}
        dataSource={loadingStep > 0 ? 'loading' : trip.meta.data_source}
        coldStart={coldStart}
        metric={metric}
        onMetricChange={setMetric}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
        presets={presets}
        activePresetId={activePresetId}
        onSelectPreset={handleSelectPreset}
      />

      <main className="relative flex-1 min-h-0 w-full overflow-hidden">
        <MapCanvas
          routes={scored.routes}
          recommendation={scored.recommendation}
          heatmap={trip.corridor_heatmap}
          metric={metric}
          theme={theme}
          loadWeightLb={loadWeightLb}
          selectedRouteId={selectedRouteId}
          hoveredRouteId={hoveredRouteId}
          sliderHourRef={sliderHourRef}
          sliderTickVersion={displayHour}
          railOpen={railOpen}
          pinnedCheckpoint={pinnedCheckpoint}
          onSelectRoute={setSelectedRouteId}
          onHoverRoute={setHoveredRouteId}
          onPinCheckpoint={setPinnedCheckpoint}
          registerImperativeTimeHook={registerImperativeTimeHook}
          fitTrigger={fitTrigger}
        />

        {/* Top-center floating status / cold-start / fallback banners */}
        <div
          className={`pointer-events-none absolute top-3 z-20 flex justify-center px-3 transition-all duration-300 ${
            railOpen ? 'left-0 right-0 lg:left-[392px]' : 'left-0 right-0'
          }`}
        >
          <StatusBanners
            loadingStep={loadingStep}
            coldStart={coldStart}
            isFallback={trip.meta.data_source === 'sample_fallback'}
            fallbackReason={trip.meta.fallback_reason}
            weatherMissingCount={trip.meta.weather_missing_count}
            hasClampedForecast={hasClampedForecast}
            onRetryLive={() =>
              runAnalyze(origin, destination, departureInput, loadWeightLb, intervalMiles, activePresetId)
            }
          />
        </div>

        {/* Left Collapsible Rail (Desktop) / 3-Snap Sheet (Mobile) */}
        <Sidebar
          open={railOpen}
          onToggleOpen={() => setRailOpen((o) => !o)}
          summaryTitle={mobileSummary}
        >
          <TripControls
            origin={origin}
            destination={destination}
            onOriginChange={(pt) => {
              setOrigin(pt);
              setActivePresetId(null);
            }}
            onDestinationChange={(pt) => {
              setDestination(pt);
              setActivePresetId(null);
            }}
            onSwap={handleSwap}
            departureLocalInput={departureInput}
            onDepartureChange={setDepartureInput}
            loadWeightLb={loadWeightLb}
            onLoadWeightChange={handleLoadWeightChange}
            intervalMiles={intervalMiles}
            onIntervalChange={handleIntervalChange}
            onAnalyze={() =>
              runAnalyze(origin, destination, departureInput, loadWeightLb, intervalMiles, activePresetId)
            }
            isLoading={loadingStep > 0}
            rescoreMs={scored.rescoreMs}
            rescoreTick={rescoreTick}
            lowWeightWindAdvisory={lowWeightWindAdvisory}
          />

          <RouteCards
            routes={scored.routes}
            recommendation={scored.recommendation}
            selectedRouteId={selectedRouteId}
            hoveredRouteId={hoveredRouteId}
            onSelectRoute={setSelectedRouteId}
            onHoverRoute={setHoveredRouteId}
            onJumpToCheckpoint={(routeId, checkpointIndex) => {
              setSelectedRouteId(routeId);
              setPinnedCheckpoint({ routeId, checkpointIndex });
            }}
            onApplySafeShift={handleApplySafeShift}
            onExportJson={() =>
              exportTripBriefJson(
                trip,
                scored.routes,
                loadWeightLb,
                intervalMiles,
                origin.label,
                destination.label
              )
            }
            onExportCsv={() =>
              exportTripBriefCsv(scored.routes, loadWeightLb, origin.label, destination.label)
            }
            isLoading={loadingStep > 0}
          />
        </Sidebar>

        {/* Bottom-docked 0–48h Forecast Timeline Scrubber (clears bottom-right attribution cleanly!) */}
        <div
          className={`pointer-events-none fixed bottom-[96px] z-20 flex justify-center px-3 transition-all duration-300 lg:bottom-8 ${
            railOpen ? 'left-0 right-0 lg:left-[396px] lg:right-[108px]' : 'left-0 right-0 lg:right-[108px]'
          }`}
        >
          <div className="pointer-events-auto w-full max-w-[700px]">
            <TimelineScrubber
              hour={displayHour}
              maxHour={maxHour}
              isPlaying={isPlaying}
              speed={speed}
              referenceTimeUtc={trip.corridor_heatmap?.reference_time_utc || trip.meta.reference_time_utc}
              originUtcOffsetMinutes={originUtcOffsetMinutes}
              originTzAbbr={originTzAbbr}
              arrivalHourOffset={arrivalHourOffset}
              sparkline={sparkline}
              theme={theme}
              onHourChange={(h) => {
                setIsPlaying(false);
                setHourSmooth(h);
              }}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onCycleSpeed={() => setSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
