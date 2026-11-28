'use client';

import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useId, useState } from 'react';

export interface SheetNameBoxProps {
  /** Current reference, such as `B3` or `A1:C4`. */
  readonly value: string;
  /** Parse and apply a typed reference. Return false when it is invalid. */
  readonly onNavigate: (reference: string) => boolean;
  /** Called after a successful jump or Escape so the grid can take focus. */
  readonly onDone?: () => void;
  readonly label: string;
  readonly placeholder: string;
  readonly invalidMessage: string;
  readonly className?: string;
}

/**
 * Shows the active reference and jumps to a typed one. The draft lives only
 * while the field is focused; otherwise the controlled value is shown.
 */
export function SheetNameBox({
  value,
  onNavigate,
  onDone,
  label,
  placeholder,
  invalidMessage,
  className,
}: SheetNameBoxProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();

  const reset = () => {
    setDraft(null);
    setInvalid(false);
  };

  return (
    <div className={cn('relative w-28 shrink-0', className)}>
      <Input
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        value={draft ?? value}
        className="h-8 font-mono text-xs"
        onFocus={(event) => {
          setDraft(value);
          event.currentTarget.select();
        }}
        onBlur={reset}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          setInvalid(false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            reset();
            onDone?.();
          } else if (event.key === 'Enter') {
            event.preventDefault();
            const reference = (draft ?? value).trim();
            if (reference && onNavigate(reference)) {
              reset();
              onDone?.();
            } else {
              setInvalid(true);
            }
          }
        }}
      />
      {invalid ? (
        <p
          id={errorId}
          role="alert"
          className="absolute top-full left-0 z-10 mt-1 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-destructive text-xs shadow-sm"
        >
          {invalidMessage}
        </p>
      ) : null}
    </div>
  );
}
