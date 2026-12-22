/** The Lumen mark: the four Tuturuuu brand colors, the same in both themes. */
export function LumenMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 320" className={className} aria-hidden="true">
      <g fill="none" strokeWidth="48" strokeLinecap="round">
        <path stroke="#4180E9" d="M24 24V232a64 64 0 0 0 64 64H296" />
        <path stroke="#4ACA3F" d="M104 165V74" />
        <path stroke="#E94646" d="M155 216H246" />
        <path stroke="#FB7B05" d="M169 151L282 38" />
      </g>
    </svg>
  );
}
