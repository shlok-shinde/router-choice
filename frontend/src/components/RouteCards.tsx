import { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileSpreadsheet,
  FileJson,
} from 'lucide-react';
import { RiskBadge } from './RiskBadge';
import type { Checkpoint, Recommendation, RouteOption } from '../types/api';

interface RouteCardsProps {
  routes: RouteOption[];
  recommendation: Recommendation;
  selectedRouteId: string;
  hoveredRouteId: string | null;
  onSelectRoute: (routeId: string) => void;
  onHoverRoute: (routeId: string | null) => void;
  onJumpToCheckpoint: (routeId: string, checkpointIndex: number) => void;
  onApplySafeShift: (shiftHours: number) => void;
  onExportJson: () => void;
  onExportCsv: () => void;
  isLoading: boolean;
}

function formatDuration(sec: number): string {
  const mins = Math.round(sec / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m.toString().padStart(2, '0')}m` : `${m}m`;
}

function getWorstCheckpoints(route: RouteOption): Checkpoint[] {
  const cps = route.checkpoints || route.checkpoints_base_10mi;
  return [...cps]
    .filter((cp) => cp.risk.score >= 1)
    .sort((a, b) => {
      if (b.risk.score !== a.risk.score) return b.risk.score - a.risk.score;
      const bw = b.weather.wind_mph ?? 0;
      const aw = a.weather.wind_mph ?? 0;
      return bw - aw;
    })
    .slice(0, 3);
}

export function RouteCards({
  routes,
  recommendation,
  selectedRouteId,
  hoveredRouteId,
  onSelectRoute,
  onHoverRoute,
  onJumpToCheckpoint,
  onApplySafeShift,
  onExportJson,
  onExportCsv,
  isLoading,
}: RouteCardsProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  // Order cards by rank_key (recommended winner first)
  const ordered = [...routes].sort((a, b) => {
    if (a.id === recommendation.recommended_route_id) return -1;
    if (b.id === recommendation.recommended_route_id) return 1;
    for (let i = 0; i < 6; i++) {
      if (a.summary.rank_key[i] !== b.summary.rank_key[i]) {
        return (a.summary.rank_key[i] as number) - (b.summary.rank_key[i] as number);
      }
    }
    return a.id.localeCompare(b.id);
  });

  const fastestSec = routes.reduce(
    (min, r) => (r.duration_seconds < min ? r.duration_seconds : min),
    Infinity
  );

  if (isLoading && routes.length === 0) {
    return (
      <div className="space-y-2.5">
        {[1, 2, 3].map((n) => (
          <div
            key={n}
            className="h-[118px] animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-panel-solid)]/60 p-3"
          >
            <div className="h-3.5 w-28 rounded bg-[var(--surface-subtle)]" />
            <div className="mt-2 h-4 w-44 rounded bg-[var(--surface-subtle)]" />
            <div className="mt-3 h-2.5 w-full rounded-full bg-[var(--surface-subtle)]" />
            <div className="mt-3 h-3 w-52 rounded bg-[var(--surface-subtle)]" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <section aria-label="Route comparison" className="flex flex-col">
      {/* Header + Export Brief button */}
      <div className="flex items-center justify-between px-3.5 py-2.5">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
          Routes ({routes.length})
        </span>

        <div className="relative">
          <button
            type="button"
            onClick={() => setExportOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-transparent px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Download className="h-3 w-3" />
            <span>Brief</span>
          </button>

          {exportOpen && (
            <div className="absolute right-0 top-full z-40 mt-1 w-36 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-panel-solid)] p-1 shadow-[var(--shadow-popover)]">
              <button
                type="button"
                onClick={() => {
                  onExportJson();
                  setExportOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <FileJson className="h-3.5 w-3.5 text-[#0D9488]" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={() => {
                  onExportCsv();
                  setExportOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-[#0B5C6E]" />
                Export CSV
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Dispatch Hold Banner when ALL 3 routes contain No Travel segments */}
      {recommendation.all_routes_unsafe && (
        <div
          role="alert"
          className="mx-3.5 mb-2.5 rounded-lg border border-[#F43F5E]/70 bg-[#2E1065] px-3 py-2 text-white"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FDA4AF]" />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold tracking-tight">
                Dispatch Hold — All 3 routes contain No Travel
              </div>
              <p className="mt-0.5 text-[10px] leading-snug text-white/80">
                49 CFR § 392.14 advisory: hazardous wind or precip exceeds thresholds on every lane.
              </p>
              {recommendation.earliest_safe_departure && (
                <button
                  type="button"
                  onClick={() => onApplySafeShift(recommendation.earliest_safe_departure!.shift_hours)}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-white px-2.5 py-1 text-[10.5px] font-semibold text-[#2E1065] transition hover:bg-rose-50 cursor-pointer"
                >
                  <Clock className="h-3 w-3" />
                  <span>
                    Shift +{recommendation.earliest_safe_departure.shift_hours}h ({recommendation.earliest_safe_departure.route_label})
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Flat Editorial Route Rows (Hairline Dividers — Zero Box Soup) */}
      <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
        {ordered.map((route, idx) => {
          const isRec = route.id === recommendation.recommended_route_id;
          const isSelected = route.id === selectedRouteId;
          const isHovered = route.id === hoveredRouteId;
          const isExpanded = expandedId === route.id;
          const tiers = route.summary.miles_by_tier;
          const total = Math.max(
            0.1,
            tiers.low + tiers.moderate + tiers.high + tiers.severe + tiers.no_travel
          );
          const deltaMin = Math.round((route.duration_seconds - fastestSec) / 60);
          const hosExceeded = route.duration_seconds > 11 * 3600;
          const worstSpots = isExpanded ? getWorstCheckpoints(route) : [];

          return (
            <article
              key={route.id}
              onMouseEnter={() => onHoverRoute(route.id)}
              onMouseLeave={() => onHoverRoute(null)}
              onClick={() => onSelectRoute(route.id)}
              className={`group relative px-3.5 py-2.5 transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[#043D4C]/[0.045] dark:bg-[#2DD4BF]/[0.06]'
                  : isHovered
                  ? 'bg-[var(--surface-subtle)]/60'
                  : 'bg-transparent hover:bg-[var(--surface-subtle)]/40'
              }`}
            >
              {/* Crisp 2.5px left selection bar */}
              <span
                aria-hidden="true"
                className={`absolute bottom-0 left-0 top-0 w-[3px] transition-colors ${
                  isSelected
                    ? recommendation.all_routes_unsafe && isRec
                      ? 'bg-[#F43F5E]'
                      : 'bg-[#043D4C] dark:bg-[#2DD4BF]'
                    : 'bg-transparent'
                }`}
              />

              {/* Eyebrow Row: Rank Label + HOS + ETA Delta */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {isRec ? (
                    recommendation.all_routes_unsafe ? (
                      <span className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#BE123C] dark:text-[#FB7185] whitespace-nowrap">
                        ⊘ Best Available · Unsafe
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#0D9488] dark:text-[#2DD4BF] whitespace-nowrap">
                        Recommended
                      </span>
                    )
                  ) : (
                    <span className="font-mono-tabular text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                      Alt {idx + 1}
                    </span>
                  )}

                  {hosExceeded && (
                    <span
                      title="Exceeds FMCSA 11-hour single-driver daily driving limit"
                      className="font-mono-tabular text-[9.5px] font-semibold text-[#92400E] dark:text-[#FBBF24] whitespace-nowrap"
                    >
                      · HOS &gt;11h
                    </span>
                  )}
                </div>

                <span
                  className={`font-mono-tabular text-[10.5px] font-semibold whitespace-nowrap ${
                    deltaMin === 0 ? 'text-[#0D9488] dark:text-[#2DD4BF]' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {deltaMin === 0 ? 'Fastest' : `+${deltaMin} min`}
                </span>
              </div>

              {/* Route Name + Distance & Duration */}
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <h3 className="truncate font-display text-[13.5px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                  {route.label}
                </h3>
                <div className="shrink-0 font-mono-tabular text-[11.5px] font-medium text-[var(--text-secondary)]">
                  {formatDuration(route.duration_seconds)}
                  <span className="mx-1 text-[var(--text-muted)]">·</span>
                  {Math.round(route.total_miles)} mi
                </div>
              </div>

              {/* Proportional Severity Ribbon Bar (with diagonal hatch for No Travel!) */}
              <div
                className="mt-2 flex h-[7px] w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
                role="img"
                aria-label={`Severity miles: ${tiers.no_travel} No Travel, ${tiers.severe} Severe, ${tiers.high} High, ${tiers.moderate} Moderate, ${tiers.low} Low`}
              >
                {tiers.low > 0 && (
                  <div
                    style={{ width: `${(tiers.low / total) * 100}%`, backgroundColor: 'var(--risk-0)' }}
                    title={`Low: ${tiers.low.toFixed(1)} mi (${Math.round((tiers.low / total) * 100)}%)`}
                  />
                )}
                {tiers.moderate > 0 && (
                  <div
                    style={{ width: `${(tiers.moderate / total) * 100}%`, backgroundColor: 'var(--risk-1)' }}
                    title={`Moderate: ${tiers.moderate.toFixed(1)} mi (${Math.round((tiers.moderate / total) * 100)}%)`}
                  />
                )}
                {tiers.high > 0 && (
                  <div
                    style={{ width: `${(tiers.high / total) * 100}%`, backgroundColor: 'var(--risk-2)' }}
                    title={`High: ${tiers.high.toFixed(1)} mi (${Math.round((tiers.high / total) * 100)}%)`}
                  />
                )}
                {tiers.severe > 0 && (
                  <div
                    style={{ width: `${(tiers.severe / total) * 100}%`, backgroundColor: 'var(--risk-3)' }}
                    title={`Severe: ${tiers.severe.toFixed(1)} mi (${Math.round((tiers.severe / total) * 100)}%)`}
                  />
                )}
                {tiers.no_travel > 0 && (
                  <div
                    className="ribbon-no-travel"
                    style={{ width: `${(tiers.no_travel / total) * 100}%` }}
                    title={`No Travel: ${tiers.no_travel.toFixed(1)} mi (${Math.round((tiers.no_travel / total) * 100)}%)`}
                  />
                )}
              </div>

              {/* Clean Telemetry Strip (Only active hazards get emphasis!) */}
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono-tabular text-[10.5px]">
                {tiers.no_travel > 0 && (
                  <span className="inline-flex items-center rounded border border-[#F43F5E]/80 bg-[#2E1065] px-1.5 py-0.25 text-[10px] font-bold text-white">
                    ⊘ {tiers.no_travel.toFixed(0)} NT
                  </span>
                )}
                {tiers.severe > 0 && (
                  <span className="inline-flex items-center rounded border border-[var(--risk-3-border)] bg-[var(--risk-3-bg)] px-1.5 py-0.25 text-[10px] font-semibold text-[var(--risk-3-text)]">
                    {tiers.severe.toFixed(0)} Sev
                  </span>
                )}
                {tiers.high > 0 && (
                  <span className="inline-flex items-center rounded border border-[var(--risk-2-border)] bg-[var(--risk-2-bg)] px-1.5 py-0.25 text-[10px] font-semibold text-[var(--risk-2-text)]">
                    {tiers.high.toFixed(0)} High
                  </span>
                )}
                {tiers.no_travel === 0 && tiers.severe === 0 && tiers.high === 0 && (
                  <span className="text-[10.5px] font-medium text-[#0D9488] dark:text-[#2DD4BF]">
                    0 Sev · 0 High
                  </span>
                )}
                {tiers.moderate > 0 && (
                  <span className="text-[var(--text-secondary)]">
                    {tiers.moderate.toFixed(0)} Mod
                  </span>
                )}
                <span className="text-[var(--text-muted)]">
                  {tiers.low.toFixed(0)} Low
                </span>
                <span className="ml-auto text-[10px] text-[var(--text-muted)]">
                  avg {route.summary.weighted_avg_risk.toFixed(2)}
                </span>
              </div>

              {/* Editorial Rationale Line on Winner (No Alert Box!) */}
              {isRec && (
                <p
                  className={`mt-2 border-l-2 pl-2 text-[10.5px] leading-snug ${
                    recommendation.all_routes_unsafe
                      ? 'border-[#F43F5E] text-[var(--text-secondary)]'
                      : 'border-[#0D9488] text-[var(--text-secondary)] dark:border-[#2DD4BF]'
                  }`}
                >
                  {recommendation.explanation}
                </p>
              )}

              {/* Subtle Metadata + Expand Worst Checkpoints */}
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                <span>
                  {route.route_source === 'primary'
                    ? 'Primary corridor'
                    : route.route_source === 'via_waypoint'
                    ? 'Via alternate highway'
                    : route.route_source === 'diversity'
                    ? 'Alternate corridor'
                    : 'Corridor snapshot'}
                  {!route.truck_restricted && ' · Non-truck graph'}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedId(isExpanded ? null : route.id);
                  }}
                  className="inline-flex items-center gap-0.5 font-medium text-[#0B5C6E] hover:underline dark:text-[#2DD4BF] cursor-pointer"
                >
                  <span>{isExpanded ? 'Hide' : 'Worst spots'}</span>
                  {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              </div>

              {isExpanded && (
                <div className="mt-2 space-y-1 border-t border-[var(--border-hairline)]/70 pt-2">
                  {worstSpots.length === 0 ? (
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      All checkpoints remain Low risk along this route.
                    </div>
                  ) : (
                    worstSpots.map((cp) => (
                      <button
                        key={cp.index}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onJumpToCheckpoint(route.id, cp.index);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-panel-solid)]/80 px-2 py-1 text-left transition-colors hover:border-[#0B5C6E] cursor-pointer"
                      >
                        <span className="font-mono-tabular text-[11px] font-semibold text-[var(--text-primary)]">
                          MI {Math.round(cp.mile)}
                        </span>
                        <span className="truncate text-[10.5px] text-[var(--text-secondary)]">
                          {cp.weather.wind_mph !== null ? `${Math.round(cp.weather.wind_mph)} mph` : '—'}
                          {(cp.weather.snow_in_hr ?? 0) >= 0.5
                            ? ` · ${cp.weather.snow_in_hr?.toFixed(1)}" snow`
                            : ''}
                          {(cp.weather.rain_in_hr ?? 0) >= 0.1
                            ? ` · ${cp.weather.rain_in_hr?.toFixed(2)}" rain`
                            : ''}
                        </span>
                        <RiskBadge score={cp.risk.score} size="xs" compact />
                      </button>
                    ))
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
