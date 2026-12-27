export function TuturuuuLogo({ className = 'size-7 rounded-md', label = '' }: { className?: string; label?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${className}`}>
      <img className="size-full object-contain dark:hidden" src="/assets/tuturuuu-light-rounded.png" alt={label} />
      <img className="hidden size-full object-contain dark:block" src="/assets/tuturuuu-dark-rounded.png" alt={label} />
    </span>
  );
}
