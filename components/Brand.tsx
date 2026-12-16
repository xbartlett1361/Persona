// The Persona lockup: the face logo and the "persona" wordmark (Quicksand, the logo's lettering).
export function Brand({ children, className = "brand" }: { children?: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a 12 KB logo, no resizing needed */}
      <img className="brand-logo" src="/brand/mark.webp" alt="" width={46} height={44} />
      <span className="wordmark" aria-label="Persona">persona</span>
      {children}
    </div>
  );
}
