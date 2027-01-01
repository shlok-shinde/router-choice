import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpDown,
  CalendarClock,
  Info,
  Search,
} from 'lucide-react';
import { autocompleteLocations } from '../services/api';
import type { GeocodeSuggestion, LocationPoint, SamplingInterval } from '../types/api';

const LOAD_PRESETS = [
  { lb: 15000, short: '15k', desc: 'Light' },
  { lb: 35000, short: '35k', desc: 'Std' },
  { lb: 45000, short: '45k', desc: 'Heavy' },
  { lb: 80000, short: '80k', desc: 'Max' },
];

const INTERVALS: SamplingInterval[] = [10, 25, 50];

interface LocationInputProps {
  id: string;
  label: string;
  value: LocationPoint;
  onSelect: (pt: LocationPoint) => void;
  icon: 'origin' | 'dest';
}

function LocationInput({ id, label, value, onSelect, icon }: LocationInputProps) {
  const [text, setText] = useState(value.label);
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<GeocodeSuggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setText(value.label);
  }, [value.label]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (!open) return;
    const q = text.trim();
    if (!q) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const results = await autocompleteLocations(q, ctrl.signal);
      if (!ctrl.signal.aborted) {
        setSuggestions(results);
        setActiveIndex(-1);
      }
    }, 180);

    return () => window.clearTimeout(timer);
  }, [text, open]);

  const choose = (s: GeocodeSuggestion) => {
    setText(s.label);
    setOpen(false);
    onSelect({ label: s.label, lat: s.lat, lon: s.lon });
  };

  return (
    <div ref={wrapRef} className="relative">
      <label
        htmlFor={id}
        className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/55 px-2.5 py-1.5 focus-within:border-[#0B5C6E] focus-within:bg-[var(--surface-panel-solid)] focus-within:ring-2 focus-within:ring-[#0B5C6E]/15 transition-colors"
      >
        <span className="sr-only">{label}</span>
        {icon === 'origin' ? (
          <span className="h-2 w-2 shrink-0 rounded-full border-2 border-[#0D9488] bg-transparent" aria-hidden="true" />
        ) : (
          <span className="h-2 w-2 shrink-0 rounded-[2px] bg-[#043D4C] dark:bg-[#BCDDDE]" aria-hidden="true" />
        )}
        <input
          id={id}
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (!open || suggestions.length === 0) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIndex((i) => Math.min(suggestions.length - 1, i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIndex((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter' && activeIndex >= 0) {
              e.preventDefault();
              choose(suggestions[activeIndex]);
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
          placeholder={label}
          autoComplete="off"
          className="w-full bg-transparent text-[12.5px] font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />
      </label>

      {open && suggestions.length > 0 && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-52 overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-panel-solid)] p-1 shadow-[var(--shadow-popover)] custom-scroll"
        >
          {suggestions.map((s, idx) => (
            <li key={`${s.label}-${s.lat}-${s.lon}`}>
              <button
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(s);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] transition cursor-pointer ${
                  idx === activeIndex
                    ? 'bg-[var(--surface-hover)] text-[var(--text-primary)]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                <span className="truncate font-medium">{s.label}</span>
                <span className="shrink-0 text-[10px] font-medium uppercase text-[var(--text-muted)]">
                  {s.source === 'hub' ? 'Hub' : 'Search'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface TripControlsProps {
  origin: LocationPoint;
  destination: LocationPoint;
  onOriginChange: (pt: LocationPoint) => void;
  onDestinationChange: (pt: LocationPoint) => void;
  onSwap: () => void;
  departureLocalInput: string;
  onDepartureChange: (val: string) => void;
  loadWeightLb: number;
  onLoadWeightChange: (lb: number) => void;
  intervalMiles: SamplingInterval;
  onIntervalChange: (step: SamplingInterval) => void;
  onAnalyze: () => void;
  isLoading: boolean;
  rescoreMs: number | null;
  rescoreTick: number;
  lowWeightWindAdvisory: boolean;
}

export function TripControls({
  origin,
  destination,
  onOriginChange,
  onDestinationChange,
  onSwap,
  departureLocalInput,
  onDepartureChange,
  loadWeightLb,
  onLoadWeightChange,
  intervalMiles,
  onIntervalChange,
  onAnalyze,
  isLoading,
  rescoreMs,
  rescoreTick,
  lowWeightWindAdvisory,
}: TripControlsProps) {
  const [weightInfoOpen, setWeightInfoOpen] = useState(false);

  const sliderPct = Math.max(0, Math.min(100, (loadWeightLb / 80000) * 100));
  const mark30 = (30000 / 80000) * 100;
  const mark40 = (40000 / 80000) * 100;

  return (
    <section
      aria-label="Trip controls"
      className="px-3.5 py-3"
    >
      {/* Origin & Destination with architectural connector */}
      <div className="relative flex flex-col gap-1.5">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-[13.5px] top-[20px] bottom-[20px] z-10 w-px border-l border-dashed border-[var(--border-strong)]"
        />
        <LocationInput
          id="origin-input"
          label="Origin city"
          value={origin}
          onSelect={onOriginChange}
          icon="origin"
        />
        <LocationInput
          id="dest-input"
          label="Destination city"
          value={destination}
          onSelect={onDestinationChange}
          icon="dest"
        />
        <button
          type="button"
          onClick={onSwap}
          title="Swap origin and destination"
          aria-label="Swap origin and destination"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--surface-panel-solid)] text-[var(--text-muted)] shadow-sm transition-colors hover:border-[#0B5C6E] hover:text-[#043D4C] dark:hover:text-teal-300 cursor-pointer"
        >
          <ArrowUpDown className="h-3 w-3" />
        </button>
      </div>

      {/* Departure Time + Analyze button */}
      <div className="mt-2 flex items-center gap-1.5">
        <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/55 px-2.5 py-1.5 focus-within:border-[#0B5C6E] focus-within:bg-[var(--surface-panel-solid)] transition-colors">
          <CalendarClock className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <input
            type="datetime-local"
            value={departureLocalInput}
            onChange={(e) => onDepartureChange(e.target.value)}
            aria-label="Departure date and time"
            className="w-full min-w-0 bg-transparent font-mono-tabular text-[11px] font-medium text-[var(--text-primary)] focus:outline-none"
          />
        </label>
        <button
          type="button"
          onClick={onAnalyze}
          disabled={isLoading}
          className="flex h-[32px] shrink-0 items-center gap-1.5 rounded-lg bg-[#043D4C] px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[#0B5C6E] disabled:opacity-60 cursor-pointer dark:bg-[#0B5C6E] dark:hover:bg-[#0F768C]"
        >
          <Search className="h-3 w-3" />
          <span>{isLoading ? 'Routing' : 'Analyze'}</span>
        </button>
      </div>

      {/* Load Weight Slider + Presets */}
      <div className="mt-3 pt-2.5 border-t border-[var(--border-hairline)]/70">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Load Weight
            </span>
            <button
              type="button"
              onClick={() => setWeightInfoOpen((v) => !v)}
              aria-label="Load weight rule info"
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              <Info className="h-3 w-3" />
            </button>
          </div>
          <span className="font-mono-tabular text-[13px] font-semibold text-[var(--text-primary)]">
            {loadWeightLb.toLocaleString('en-US')}{' '}
            <span className="text-[10.5px] font-medium text-[var(--text-muted)]">lb</span>
          </span>
        </div>

        {weightInfoOpen && (
          <div className="mt-1.5 rounded-lg border-l-2 border-[#0B5C6E] bg-[var(--surface-subtle)] px-2.5 py-2 text-[10.5px] leading-relaxed text-[var(--text-secondary)]">
            Applied directly to wind escalation rules:
            <br />
            <span className="font-mono-tabular font-medium text-[var(--text-primary)]">45–54 mph + &gt;30,000 lb</span> → No Travel
            <br />
            <span className="font-mono-tabular font-medium text-[var(--text-primary)]">35–44 mph + &gt;40,000 lb</span> → Severe
            <br />
            Routing API adds ~32k lb tare (capped 80k GVW).
          </div>
        )}

        {/* Slider with crisp single-color fill & threshold ticks strictly centered on track */}
        <div className="mt-1.5 mb-2">
          <div className="relative h-[20px] w-full flex items-center">
            <div className="pointer-events-none absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[5px] rounded-full bg-[var(--surface-subtle)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#043D4C] dark:bg-[#2DD4BF]"
                style={{ width: `${sliderPct}%` }}
              />
            </div>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 h-[11px] w-px bg-[var(--border-strong)]"
              style={{ left: `${mark30}%` }}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 h-[11px] w-px bg-[var(--border-strong)]"
              style={{ left: `${mark40}%` }}
            />
            <input
              type="range"
              min={0}
              max={80000}
              step={500}
              value={loadWeightLb}
              aria-label="Load weight in pounds"
              onChange={(e) => onLoadWeightChange(Number(e.target.value))}
              className="spotter-slider absolute inset-0 z-10 h-full w-full"
            />
          </div>
          <div className="relative h-[11px] w-full">
            <div
              className="pointer-events-none absolute top-0 -translate-x-1/2 font-mono-tabular text-[9px] font-medium text-[var(--text-muted)] leading-none"
              style={{ left: `${mark30}%` }}
            >
              30k
            </div>
            <div
              className="pointer-events-none absolute top-0 -translate-x-1/2 font-mono-tabular text-[9px] font-medium text-[var(--text-muted)] leading-none"
              style={{ left: `${mark40}%` }}
            >
              40k
            </div>
          </div>
        </div>

        {/* Weight Quick Presets */}
        <div className="grid grid-cols-4 gap-1">
          {LOAD_PRESETS.map((p) => {
            const active = loadWeightLb === p.lb;
            return (
              <button
                key={p.lb}
                type="button"
                onClick={() => onLoadWeightChange(p.lb)}
                className={`flex flex-col items-center justify-center rounded-md border py-1 text-center transition-colors cursor-pointer ${
                  active
                    ? 'border-[#043D4C] bg-[#043D4C] text-white dark:border-[#2DD4BF]/60 dark:bg-[#0B5C6E]'
                    : 'border-[var(--border-hairline)] bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="font-mono-tabular text-[11px] font-semibold leading-none">
                  {p.short}
                </span>
                <span className={`mt-0.5 text-[9px] leading-none ${active ? 'text-[#BCDDDE]' : 'text-[var(--text-muted)]'}`}>
                  {p.desc}
                </span>
              </button>
            );
          })}
        </div>

        {/* Quiet FMCSA blowover advisory when light trailer faces >=45 mph winds */}
        {lowWeightWindAdvisory && (
          <p className="mt-2 border-l-2 border-[var(--risk-1)] bg-[var(--risk-1-bg)] px-2 py-1 text-[10px] leading-snug text-[var(--risk-1-text)]">
            <strong>49 CFR § 392.14:</strong> Light/empty trailers (≤25k lb) face blowover risk in ≥45 mph gusts.
          </p>
        )}
      </div>

      {/* Sampling Interval + Quiet Local Re-score Readout */}
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
            Sample
          </span>
          <div className="inline-flex rounded-md border border-[var(--border-hairline)] bg-[var(--surface-subtle)]/70 p-0.5">
            {INTERVALS.map((step) => {
              const active = intervalMiles === step;
              return (
                <button
                  key={step}
                  type="button"
                  onClick={() => onIntervalChange(step)}
                  aria-pressed={active}
                  className={`rounded px-2 py-0.5 font-mono-tabular text-[10.5px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--surface-panel-solid)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {step} mi
                </button>
              );
            })}
          </div>
        </div>

        {rescoreMs !== null && (
          <span
            key={rescoreTick}
            className="rescore-flash inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium text-[var(--text-muted)] whitespace-nowrap"
            title="Zero API calls — recomputed locally in TypeScript"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#0D9488] dark:bg-[#2DD4BF]" />
            Local · {rescoreMs.toFixed(1)} ms
          </span>
        )}
      </div>
    </section>
  );
}
