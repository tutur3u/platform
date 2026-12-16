'use client';
import { classNames as cn } from './class-names';

const VISIBLE = 3;

const ALPHANUMERIC = /^[\p{L}\p{N}]/u;

function initial(name: string) {
  const first = Array.from(name.trim()).find((char) => ALPHANUMERIC.test(char));
  return (first ?? '?').toLocaleUpperCase();
}

/** Small overlapping initials, as in the pane header, for the people named, with the rest as a count. */
export function PresenceStack({
  names,
  className,
}: {
  names: readonly string[];
  className?: string;
}) {
  const people = [...new Set(names)];
  if (people.length === 0) return null;
  return (
    <span
      role="img"
      aria-label={people.join(', ')}
      title={people.join(', ')}
      className={cn('flex shrink-0 -space-x-1', className)}
    >
      {people.slice(0, VISIBLE).map((name) => (
        <span
          key={name}
          title={name}
          aria-hidden="true"
          className="grid size-5 shrink-0 place-items-center rounded-full border border-background bg-accent font-bold font-sans text-xs text-accent-foreground"
        >
          {initial(name)}
        </span>
      ))}
      {people.length > VISIBLE && (
        <span
          aria-hidden="true"
          className="self-center pl-1.5 font-sans text-muted-foreground text-xs"
        >
          +{people.length - VISIBLE}
        </span>
      )}
    </span>
  );
}
