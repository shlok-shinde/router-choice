export function SpotterLogo() {
  return (
    <div className="flex items-center gap-2 select-none sm:gap-2.5">
      {/* Dark teal rounded emblem badge sampled directly from fs-assessment-spotter.pdf */}
      <svg
        width="28"
        height="28"
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0 rounded-[7px] ring-1 ring-white/15 sm:h-[30px] sm:w-[30px] sm:rounded-[8px]"
      >
        <rect width="32" height="32" rx="8" fill="#043B4B" />
        {/* Signal Coral leading dot — strictly inside logo SVG only! */}
        <circle cx="11" cy="16" r="3.6" fill="#F84960" />
        {/* Pale seafoam trailing constellation dots */}
        <circle cx="19.5" cy="11" r="2.15" fill="#BCDDDE" />
        <circle cx="23.2" cy="17.2" r="2.15" fill="#BCDDDE" />
        <circle cx="17" cy="22" r="1.75" fill="#BCDDDE" fillOpacity="0.72" />
      </svg>
      <div className="flex items-baseline gap-2 leading-none">
        <span className="font-display text-[15.5px] font-bold tracking-[-0.03em] text-white sm:text-[17px]">
          spotter
        </span>
        <span className="hidden h-3.5 w-px bg-[#BCDDDE]/30 sm:inline-block self-center" />
        <span className="hidden text-[13px] font-semibold tracking-[-0.01em] text-[#BCDDDE] sm:inline-block">
          RouteChoice
        </span>
      </div>
    </div>
  );
}
