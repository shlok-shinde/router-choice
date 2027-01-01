import { useState, useRef, useEffect } from 'react';
import { ChevronDown, Moon, Sun, Wind, CloudRain, Snowflake, ShieldAlert, Check } from 'lucide-react';
import { SpotterLogo } from './SpotterLogo';
import type { HeatmapMetric, PresetCorridor, ThemeMode } from '../types/api';

interface HeaderProps {
  activeCorridorLabel: string;
  dataSource: 'live' | 'sample_fallback' | 'cached' | 'loading';
  coldStart: boolean;
  metric: HeatmapMetric;
  onMetricChange: (m: HeatmapMetric) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  presets: PresetCorridor[];
  activePresetId: string | null;
  onSelectPreset: (preset: PresetCorridor) => void;
}

const METRICS: { id: HeatmapMetric; label: string; Icon: typeof ShieldAlert }[] = [
  { id: 'risk', label: 'Risk', Icon: ShieldAlert },
  { id: 'wind', label: 'Wind', Icon: Wind },
  { id: 'rain', label: 'Rain', Icon: CloudRain },
  { id: 'snow', label: 'Snow', Icon: Snowflake },
];

export function Header({
  activeCorridorLabel,
  dataSource,
  coldStart,
  metric,
  onMetricChange,
  theme,
  onToggleTheme,
  presets,
  activePresetId,
  onSelectPreset,
}: HeaderProps) {
  const [presetsOpen, setPresetsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setPresetsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const statusConfig = coldStart
    ? { dot: 'bg-amber-400 animate-pulse', text: 'Waking engine…', tone: 'text-amber-200' }
    : dataSource === 'loading'
    ? { dot: 'bg-[#BCDDDE] animate-pulse', text: 'Routing…', tone: 'text-[#BCDDDE]' }
    : dataSource === 'sample_fallback'
    ? { dot: 'bg-amber-400', text: 'Sample', tone: 'text-amber-200' }
    : dataSource === 'cached'
    ? { dot: 'bg-teal-300', text: 'Cached', tone: 'text-teal-200' }
    : { dot: 'bg-emerald-400', text: 'Live', tone: 'text-emerald-200' };

  return (
    <header className="relative z-40 flex h-[48px] w-full shrink-0 items-center justify-between gap-1.5 border-b border-white/10 bg-[#043D4C] px-2.5 text-white sm:gap-2 sm:px-4">
      {/* Left: Spotter Logo + Quiet Corridor Readout */}
      <div className="flex min-w-0 items-center gap-3.5">
        <SpotterLogo />

        <div className="hidden items-center gap-2 border-l border-white/15 pl-3.5 md:flex">
          <span className="font-mono-tabular text-[11.5px] font-semibold tracking-wide text-white/95 whitespace-nowrap">
            {activeCorridorLabel}
          </span>
          <span className={`inline-flex items-center gap-1.5 text-[10.5px] font-medium leading-none whitespace-nowrap ${statusConfig.tone}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${statusConfig.dot}`} />
            {statusConfig.text}
          </span>
        </div>
      </div>

      {/* Center: Hairline Segmented Metric Switch */}
      <nav
        aria-label="Heatmap metric layer"
        className="flex items-center rounded-lg border border-white/12 bg-black/20 p-0.5"
      >
        {METRICS.map(({ id, label, Icon }) => {
          const active = metric === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onMetricChange(id)}
              aria-pressed={active}
              className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-semibold tracking-[-0.01em] transition-colors cursor-pointer sm:gap-1.5 sm:px-2.5 ${
                active
                  ? 'bg-white text-[#043D4C]'
                  : 'text-[#BCDDDE]/85 hover:bg-white/8 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Right: Theme Toggle + Corridor Presets Dropdown */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={onToggleTheme}
          title={theme === 'light' ? 'Switch to dark Fiord map' : 'Switch to light Positron map'}
          aria-label="Toggle color theme"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/12 bg-white/6 text-[#BCDDDE] transition-colors hover:bg-white/14 hover:text-white cursor-pointer"
        >
          {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
        </button>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setPresetsOpen((o) => !o)}
            aria-expanded={presetsOpen}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-2.5 text-[12px] font-medium text-white transition-colors hover:bg-white/15 cursor-pointer"
          >
            <span className="hidden sm:inline">Corridors</span>
            <span className="sm:hidden">Routes</span>
            <ChevronDown className={`h-3.5 w-3.5 text-[#BCDDDE] transition-transform duration-150 ${presetsOpen ? 'rotate-180' : ''}`} />
          </button>

          {presetsOpen && (
            <div className="absolute right-0 mt-2 w-[300px] overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-panel-solid)] p-1.5 text-[var(--text-primary)] shadow-[var(--shadow-popover)] z-50">
              <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Showcase US Corridors
              </div>
              {presets.map((preset) => {
                const isCurrent = preset.id === activePresetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onSelectPreset(preset);
                      setPresetsOpen(false);
                    }}
                    className={`flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition cursor-pointer ${
                      isCurrent
                        ? 'bg-[var(--surface-subtle)]'
                        : 'hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-tabular text-[12px] font-semibold text-[var(--text-primary)]">
                          {preset.shortLabel}
                        </span>
                        <span className="rounded bg-[#043D4C]/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#0B5C6E] dark:bg-teal-400/15 dark:text-teal-300">
                          {preset.highlight}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-secondary)] truncate">
                        {preset.subtitle}
                      </div>
                    </div>
                    {isCurrent && <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#0D9488]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
