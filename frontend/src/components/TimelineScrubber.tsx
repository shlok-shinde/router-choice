import { useEffect, useRef } from 'react';
import { Pause, Play } from 'lucide-react';
import { RISK_COLORS_DARK, RISK_COLORS_LIGHT } from '../domain/riskEngine';
import type { ThemeMode } from '../types/api';

interface TimelineScrubberProps {
  hour: number;
  maxHour: number;
  isPlaying: boolean;
  speed: 1 | 2 | 4;
  referenceTimeUtc: string;
  originUtcOffsetMinutes?: number | null;
  originTzAbbr?: string;
  arrivalHourOffset: number;
  sparkline: { maxRisk: number[]; p90Risk: number[]; peakWind: number[] };
  theme: ThemeMode;
  onHourChange: (h: number) => void;
  onTogglePlay: () => void;
  onCycleSpeed: () => void;
}

function formatSnapshotTimestamp(
  referenceTimeUtc: string,
  hourOffset: number,
  originUtcOffsetMinutes?: number | null,
  originTzAbbr?: string
): string {
  const baseMs = Date.parse(referenceTimeUtc);
  if (Number.isNaN(baseMs)) return `+${hourOffset.toFixed(0)}h`;
  const targetMs = baseMs + hourOffset * 3_600_000;
  const plus = `+${hourOffset < 10 ? hourOffset.toFixed(1).replace(/\.0$/, '') : Math.round(hourOffset)}h`;

  if (typeof originUtcOffsetMinutes === 'number' && !Number.isNaN(originUtcOffsetMinutes)) {
    const shifted = new Date(targetMs + originUtcOffsetMinutes * 60_000);
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(shifted);
    const tz = originTzAbbr ? ` ${originTzAbbr}` : '';
    return `${formatted}${tz} (${plus})`;
  }

  const dt = new Date(targetMs);
  const formatted = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(dt);
  return `${formatted} (${plus})`;
}

export function TimelineScrubber({
  hour,
  maxHour,
  isPlaying,
  speed,
  referenceTimeUtc,
  originUtcOffsetMinutes,
  originTzAbbr,
  arrivalHourOffset,
  sparkline,
  theme,
  onHourChange,
  onTogglePlay,
  onCycleSpeed,
}: TimelineScrubberProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Draw embedded risk sparkline + peak wind hairline onto canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 480;
    const h = canvas.clientHeight || 36;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const n = sparkline.maxRisk.length;
    if (n === 0) return;

    const palette = theme === 'dark' ? RISK_COLORS_DARK : RISK_COLORS_LIGHT;
    const colW = w / n;

    // Build diagonal hatch pattern for No Travel (tier 4) matching the route ribbon
    let noTravelPattern: CanvasPattern | null = null;
    const pCanvas = document.createElement('canvas');
    pCanvas.width = 10;
    pCanvas.height = 10;
    const pCtx = pCanvas.getContext('2d');
    if (pCtx) {
      pCtx.fillStyle = '#2E1065';
      pCtx.fillRect(0, 0, 10, 10);
      pCtx.strokeStyle = theme === 'dark' ? '#FB7185' : '#F43F5E';
      pCtx.lineWidth = 2.4;
      pCtx.beginPath();
      pCtx.moveTo(-2, 10);
      pCtx.lineTo(10, -2);
      pCtx.moveTo(0, 12);
      pCtx.lineTo(12, 0);
      pCtx.stroke();
      noTravelPattern = ctx.createPattern(pCanvas, 'repeat');
    }

    // Risk intensity bar strip per hour
    for (let i = 0; i < n; i++) {
      const tier = Math.min(4, Math.max(0, Math.round(sparkline.maxRisk[i]))) as 0 | 1 | 2 | 3 | 4;
      if (tier === 4 && noTravelPattern) {
        ctx.fillStyle = noTravelPattern;
        ctx.globalAlpha = 0.92;
      } else {
        ctx.fillStyle = palette[tier];
        ctx.globalAlpha = tier === 0 ? 0.22 : tier === 1 ? 0.45 : tier === 2 ? 0.65 : tier === 3 ? 0.78 : 0.9;
      }
      const barH = tier === 0 ? h * 0.35 : h * (0.45 + tier * 0.13);
      ctx.fillRect(i * colW, h - barH, Math.ceil(colW) + 0.5, barH);
    }

    // Subtle hairline sparkline showing peak wind mph across corridor (0..65 mph)
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = theme === 'dark' ? '#ECF4F6' : '#0D242B';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * colW;
      const windNorm = Math.min(1, (sparkline.peakWind[i] ?? 0) / 65);
      const y = h - 4 - windNorm * (h - 9);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Subtle 12h vertical grid lines
    ctx.globalAlpha = 0.28;
    ctx.strokeStyle = theme === 'dark' ? '#A9C2C9' : '#043D4C';
    ctx.lineWidth = 1;
    for (const tick of [12, 24, 36]) {
      const x = (tick / maxHour) * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }, [sparkline, theme, maxHour]);

  const arrPct = Math.max(2, Math.min(98, (arrivalHourOffset / maxHour) * 100));
  const playheadPct = Math.max(0, Math.min(100, (hour / maxHour) * 100));

  return (
    <div className="panel-frosted w-full max-w-[760px] rounded-xl px-3.5 py-2.5">
      {/* Top row: Play + Speed + Corridor-Local Timestamp + Quiet Semantics Label */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause forecast playback' : 'Play forecast playback'}
            title="Play / Pause (Space)"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#043D4C] text-white transition-colors hover:bg-[#0B5C6E] cursor-pointer dark:bg-[#2DD4BF] dark:text-[#043B4B] dark:hover:bg-[#5EEAD4]"
          >
            {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="ml-0.5 h-3 w-3" />}
          </button>

          <button
            type="button"
            onClick={onCycleSpeed}
            title="Playback speed"
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono-tabular text-[10.5px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[#0B5C6E] cursor-pointer"
          >
            {speed}×
          </button>

          <span className="font-mono-tabular text-[12px] font-semibold text-[var(--text-primary)] whitespace-nowrap">
            {formatSnapshotTimestamp(referenceTimeUtc, hour, originUtcOffsetMinutes, originTzAbbr)}
          </span>
        </div>

        <div className="hidden items-center gap-1.5 text-[10px] font-medium text-[var(--text-muted)] sm:inline-flex">
          <span className="h-1.5 w-1.5 rounded-full bg-[#0D9488] dark:bg-[#2DD4BF]" />
          <span>Forecast snapshot</span>
          <span aria-hidden="true">·</span>
          <span>Routes ETA-locked</span>
        </div>
      </div>

      {/* Embedded Sparkline Scrubber Track */}
      <div className="relative mt-2 pt-3">
        {/* DEP▼ marker anchored at T=0 */}
        <div className="pointer-events-none absolute left-0 top-0 flex items-center gap-0.5 font-mono-tabular text-[9px] font-bold text-[#043D4C] dark:text-[#2DD4BF]">
          <span>DEP▼</span>
        </div>

        {/* ▲ARR marker at recommended route ETA */}
        <div
          className="pointer-events-none absolute top-0 -translate-x-1/2 font-mono-tabular text-[9px] font-bold text-[#0D9488] dark:text-[#2DD4BF] whitespace-nowrap"
          style={{ left: `${arrPct}%` }}
        >
          {arrivalHourOffset <= maxHour ? 'ARR▼' : 'ARR▸48h+'}
        </div>

        <div className="relative h-[36px] w-full overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-subtle)]">
          <canvas ref={canvasRef} className="block h-full w-full" />

          {/* Subtle progress highlight */}
          <div
            className="pointer-events-none absolute bottom-0 left-0 top-0 border-r-2 border-[#043D4C]/60 bg-[#043D4C]/5 dark:border-[#2DD4BF]/70 dark:bg-[#2DD4BF]/5"
            style={{ width: `${playheadPct}%` }}
          />

          <input
            type="range"
            min={0}
            max={maxHour}
            step={0.1}
            value={hour}
            aria-label="Forecast hour offset from departure"
            onChange={(e) => onHourChange(Number(e.target.value))}
            className="timeline-range absolute inset-0 z-10"
          />
        </div>

        {/* Hour Ticks */}
        <div className="mt-1 flex items-center justify-between font-mono-tabular text-[9.5px] font-medium text-[var(--text-muted)]">
          <span>0h</span>
          <span>+12h</span>
          <span>+24h</span>
          <span>+36h</span>
          <span>+48h</span>
        </div>
      </div>
    </div>
  );
}
