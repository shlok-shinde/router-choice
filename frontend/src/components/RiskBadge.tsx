import type { RiskScore } from '../types/api';
import { RISK_LABELS } from '../domain/riskEngine';

interface RiskBadgeProps {
  score: RiskScore;
  size?: 'xs' | 'sm';
  compact?: boolean;
}

const STYLE_MAP: Record<RiskScore, string> = {
  0: 'bg-[var(--risk-0-bg)] text-[var(--risk-0-text)] border-[var(--risk-0-border)]',
  1: 'bg-[var(--risk-1-bg)] text-[var(--risk-1-text)] border-[var(--risk-1-border)]',
  2: 'bg-[var(--risk-2-bg)] text-[var(--risk-2-text)] border-[var(--risk-2-border)]',
  3: 'bg-[var(--risk-3-bg)] text-[var(--risk-3-text)] border-[var(--risk-3-border)]',
  4: 'bg-[var(--risk-4-bg)] text-[var(--risk-4-text)] border-[var(--risk-4-border)]',
};

const GLYPH_MAP: Record<RiskScore, string> = {
  0: '•',
  1: '△',
  2: '▲',
  3: '◆',
  4: '⊘',
};

export function RiskBadge({ score, size = 'sm', compact = false }: RiskBadgeProps) {
  const pad = size === 'xs' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border font-semibold leading-none whitespace-nowrap ${pad} ${STYLE_MAP[score]}`}
    >
      <span aria-hidden="true" className="text-[10px] leading-none">
        {GLYPH_MAP[score]}
      </span>
      <span>{compact && score === 4 ? 'NT' : RISK_LABELS[score]}</span>
    </span>
  );
}
