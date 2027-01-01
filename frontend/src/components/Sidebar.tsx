import { useState } from 'react';
import { ChevronLeft, ChevronRight, GripHorizontal } from 'lucide-react';

interface SidebarProps {
  open: boolean;
  onToggleOpen: () => void;
  summaryTitle: string;
  children: React.ReactNode;
}

type SheetSnap = 'peek' | 'half' | 'full';

/**
 * Desktop (>=1024px): Persistent collapsible 372px floating left rail.
 * Mobile (<1024px): Clean 3-snap bottom sheet drawer (peek / half / full).
 */
export function Sidebar({ open, onToggleOpen, summaryTitle, children }: SidebarProps) {
  const [snap, setSnap] = useState<SheetSnap>('peek');

  const cycleSnap = () => {
    setSnap((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'));
  };

  const sheetHeightClass =
    snap === 'peek' ? 'h-[62px]' : snap === 'half' ? 'h-[48dvh]' : 'h-[82dvh]';

  return (
    <>
      {/* Desktop Floating Collapsible Left Rail */}
      <aside
        aria-label="Trip controls and routes"
        className={`pointer-events-none fixed bottom-3 left-3 top-[60px] z-30 hidden transition-transform duration-300 ease-out lg:flex ${
          open ? 'translate-x-0' : '-translate-x-[384px]'
        }`}
      >
        <div className="pointer-events-auto panel-frosted flex h-full w-[372px] flex-col overflow-hidden rounded-xl">
          <div className="custom-scroll flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">{children}</div>
        </div>

        {/* Collapse / Expand edge tab */}
        <button
          type="button"
          onClick={onToggleOpen}
          aria-label={open ? 'Collapse sidebar' : 'Expand sidebar'}
          className="pointer-events-auto mt-3 flex h-8 w-6 items-center justify-center rounded-r-lg border border-l-0 border-[var(--border-hairline)] bg-[var(--surface-panel)] text-[var(--text-muted)] shadow-sm backdrop-blur transition-colors hover:text-[var(--text-primary)] cursor-pointer"
        >
          {open ? <ChevronLeft className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
      </aside>

      {/* Mobile / Tablet 3-Snap Bottom Sheet Drawer */}
      <div
        className={`fixed bottom-0 left-0 right-0 z-30 flex flex-col rounded-t-2xl border border-b-0 border-[var(--border-hairline)] shadow-[var(--shadow-panel)] transition-[height] duration-300 ease-out lg:hidden ${
          snap === 'peek'
            ? 'bg-white/[0.98] dark:bg-[#082029]/[0.98]'
            : 'bg-white/[0.97] dark:bg-[#082029]/[0.97]'
        } ${sheetHeightClass}`}
      >
        <button
          type="button"
          onClick={cycleSnap}
          aria-label="Toggle route details drawer"
          className="flex shrink-0 flex-col items-center justify-center gap-0.5 px-4 py-2 cursor-pointer"
        >
          <GripHorizontal className="h-4 w-6 text-[var(--text-muted)]" />
          <div className="flex w-full items-center justify-between text-[11.5px]">
            <span className="truncate font-semibold text-[var(--text-primary)]">
              {summaryTitle}
            </span>
            <span className="shrink-0 font-semibold text-[#0B5C6E] dark:text-[#2DD4BF]">
              {snap === 'peek' ? 'Expand' : snap === 'half' ? 'Full' : 'Minimize'}
            </span>
          </div>
        </button>
        <div className="custom-scroll flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)] pb-4">
          {snap !== 'peek' && children}
        </div>
      </div>
    </>
  );
}
