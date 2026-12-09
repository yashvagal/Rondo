export function BrandMark({ className = "brand-mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="17" fill="none" stroke="var(--accent)" strokeWidth="7" />
      <circle cx="47" cy="17" r="6.5" fill="var(--text)" />
    </svg>
  );
}

export function Brand({ href }: { href?: string }) {
  const inner = (
    <>
      <BrandMark />
      <span>rondo</span>
    </>
  );
  return href ? (
    <a className="brand" href={href}>
      {inner}
    </a>
  ) : (
    <span className="brand">{inner}</span>
  );
}

// The rondo motif: rings returning to the same centre.
export function Rings({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 240 240" aria-hidden="true">
      {[110, 86, 62, 38].map((r, i) => (
        <circle key={r} cx="120" cy="120" r={r} fill="none" stroke="var(--accent)" strokeOpacity={0.18 + i * 0.18} strokeWidth="8" />
      ))}
      <circle cx="198" cy="42" r="12" fill="var(--text)" />
    </svg>
  );
}
