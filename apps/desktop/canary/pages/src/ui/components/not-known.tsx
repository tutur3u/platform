const LOOK =
  'inline-flex h-5 w-9 shrink-0 items-center justify-center rounded-full bg-input';

/** A switch that stands in the middle, because nobody knows which way it is. With `onTurnOn` a click turns it on. */
export function NotKnown({
  label,
  onTurnOn,
}: {
  label: string;
  onTurnOn?: () => void;
}) {
  const knob = <span className="size-4 rounded-full bg-background" />;
  return onTurnOn ? (
    <button
      type="button"
      data-slot="not-known"
      aria-label={label}
      title={label}
      onClick={onTurnOn}
      className={`${LOOK} outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50`}
    >
      {knob}
    </button>
  ) : (
    <span
      role="img"
      data-slot="not-known"
      aria-label={label}
      title={label}
      className={`${LOOK} opacity-50`}
    >
      {knob}
    </span>
  );
}
