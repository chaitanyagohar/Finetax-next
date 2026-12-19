/* Decorative shapes. All are aria-hidden and ignore the pointer, so they never get in the way. */

export function HeroDecor({ dark = false }: { dark?: boolean }) {
  return (
    <svg viewBox="0 0 320 160" className="pointer-events-none absolute right-0 top-0 h-full w-[420px] max-w-[70%]" aria-hidden="true" preserveAspectRatio="xMaxYMin slice">
      <defs>
        <radialGradient id="hero-glow" cx="85%" cy="10%" r="70%">
          <stop offset="0%" stopColor="#ffbb21" stopOpacity={dark ? 0.35 : 0.16} />
          <stop offset="100%" stopColor="#ffbb21" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="320" height="160" fill="url(#hero-glow)" />
      <g fill="none" stroke="#ffbb21" className={dark ? "decor-spin" : undefined} style={{ transformOrigin: "300px 10px" }}>
        <circle cx="300" cy="10" r="46" strokeOpacity="0.35" />
        <circle cx="300" cy="10" r="78" strokeOpacity="0.18" strokeDasharray="3 7" />
        <circle cx="300" cy="10" r="112" strokeOpacity="0.1" />
      </g>
      <g fill={dark ? "#ffffff" : "#0f172a"} fillOpacity={dark ? 0.14 : 0.12}>
        {Array.from({ length: 4 }).map((_, row) =>
          Array.from({ length: 6 }).map((_, col) => <circle key={`${row}-${col}`} cx={150 + col * 14} cy={100 + row * 14} r="1.4" />)
        )}
      </g>
      <circle cx="254" cy="56" r="4" fill="#ffbb21" className="decor-float" />
    </svg>
  );
}

/** Small illustration for empty lists: a stack of cards with a coral marker. */
export function EmptyArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 84" className={`h-16 w-24 ${className}`} aria-hidden="true">
      <rect x="22" y="14" width="76" height="52" rx="8" fill="var(--color-surface-alt)" stroke="var(--color-border)" />
      <rect x="14" y="22" width="76" height="52" rx="8" fill="var(--color-surface)" stroke="var(--color-border)" />
      <rect x="24" y="34" width="40" height="5" rx="2.5" fill="var(--color-border)" />
      <rect x="24" y="45" width="28" height="4" rx="2" fill="var(--color-border)" />
      <rect x="24" y="55" width="50" height="4" rx="2" fill="var(--color-border)" />
      <circle cx="92" cy="20" r="10" fill="var(--color-accent)" />
      <path d="M88 20h8M92 16v8" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
