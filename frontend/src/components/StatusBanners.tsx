import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';

interface StatusBannersProps {
  loadingStep: 0 | 1 | 2 | 3; // 0 idle, 1 routing, 2 weather, 3 scoring
  coldStart: boolean;
  isFallback: boolean;
  fallbackReason?: string;
  weatherMissingCount: number;
  hasClampedForecast: boolean;
  onRetryLive: () => void;
}

export function StatusBanners({
  loadingStep,
  coldStart,
  isFallback,
  fallbackReason,
  weatherMissingCount,
  hasClampedForecast,
  onRetryLive,
}: StatusBannersProps) {
  return (
    <div className="pointer-events-none flex flex-col items-center gap-1.5">
      {/* Phased Loading Stepper Pill */}
      {loadingStep > 0 && (
        <div className="pointer-events-auto panel-frosted flex items-center gap-2.5 rounded-full px-3.5 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)]">
          <Step label="1. Routing" done={loadingStep > 1} active={loadingStep === 1} />
          <span className="text-[var(--text-muted)]">→</span>
          <Step label="2. 48h Weather" done={loadingStep > 2} active={loadingStep === 2} />
          <span className="text-[var(--text-muted)]">→</span>
          <Step label="3. Scoring" done={false} active={loadingStep === 3} />
        </div>
      )}

      {/* Calm Cold-Start Pill after 3.5s */}
      {coldStart && loadingStep > 0 && (
        <div className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-50/95 px-3 py-1 text-[11px] font-medium text-amber-900 shadow-sm dark:bg-amber-950/90 dark:text-amber-100">
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>Waking weather engine (first load ~30s)…</span>
        </div>
      )}

      {/* Sample Fallback Notice — architectural hairline bar, never fake live data */}
      {isFallback && loadingStep === 0 && (
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-white/94 px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] shadow-sm backdrop-blur dark:border-amber-400/35 dark:bg-[#0A2630]/94">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            <strong className="font-semibold">Sample snapshot</strong>
            {fallbackReason ? ` · ${fallbackReason}` : ' · Backend offline'}
          </span>
          <button
            type="button"
            onClick={onRetryLive}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[#0B5C6E] cursor-pointer"
          >
            <RefreshCw className="h-2.5 w-2.5" />
            Retry
          </button>
        </div>
      )}

      {/* Missing weather or clamped horizon notes */}
      {loadingStep === 0 && (weatherMissingCount > 0 || hasClampedForecast) && (
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--surface-panel)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] shadow-sm">
          {weatherMissingCount > 0 && (
            <span>{weatherMissingCount} checkpoint(s) missing live telemetry</span>
          )}
          {hasClampedForecast && (
            <span>Extended ETA beyond forecast window clamped to latest hour</span>
          )}
        </div>
      )}
    </div>
  );
}

function Step({ label, done, active }: { label: string; done: boolean; active: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 ${
        done
          ? 'text-[#0D9488] dark:text-[#2DD4BF]'
          : active
          ? 'font-semibold text-[var(--text-primary)]'
          : 'text-[var(--text-muted)]'
      }`}
    >
      {done && <CheckCircle2 className="h-3 w-3" />}
      {active && <Loader2 className="h-3 w-3 animate-spin" />}
      {label}
    </span>
  );
}
