import { Check, Plus, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, useId, useRef, useState } from 'react';
import { cleanIndustry, INDUSTRIES, POPULATE_LIMITS } from '../../lib/populate/plan';
import { usePopulateText } from './use-populate-text';

/**
 * A single choice among a few options, as a radio group: arrow keys move the choice,
 * Tab leaves the group, and only the chosen option is in the tab order.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (event: KeyboardEvent, index: number) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + options.length) % options.length;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div className="space-y-2">
      <p id={id} className="font-medium text-sm">{label}</p>
      <div role="radiogroup" aria-labelledby={id} className="inline-flex max-w-full flex-wrap gap-1 rounded-lg bg-muted p-1">
        {options.map((option, index) => {
          const checked = option.value === value;
          return (
            <button
              key={option.value}
              ref={(element) => { refs.current[index] = element; }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              onClick={() => onChange(option.value)}
              onKeyDown={(event) => move(event, index)}
              className={cn(
                'rounded-md px-3 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                checked ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A toggle chip, announced as a pressed or unpressed button. */
export function Chip({ pressed, onToggle, children, title }: { pressed: boolean; onToggle: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      title={title}
      onClick={onToggle}
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-full border px-3 py-1 text-sm transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        pressed ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground'
      )}
    >
      {pressed && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
      <span className="truncate">{children}</span>
    </button>
  );
}

export function IndustryPicker({
  industries,
  custom,
  onChange,
}: {
  industries: string[];
  custom: string[];
  onChange: (next: { industries: string[]; custom: string[] }) => void;
}) {
  const { p, industry } = usePopulateText();
  const [typed, setTyped] = useState('');
  const id = useId();
  const toggle = (value: string) => onChange({
    custom,
    industries: industries.includes(value) ? industries.filter((item) => item !== value) : [...industries, value],
  });
  const add = () => {
    const value = cleanIndustry(typed);
    if (!value || custom.length >= POPULATE_LIMITS.custom) return;
    if (!custom.some((item) => item.toLowerCase() === value.toLowerCase())) onChange({ industries, custom: [...custom, value] });
    setTyped('');
  };
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-medium text-sm">{p('populate.industries')}</legend>
      <div className="flex flex-wrap gap-1.5">
        {INDUSTRIES.map((value) => (
          <Chip key={value} pressed={industries.includes(value)} onToggle={() => toggle(value)}>{industry(value)}</Chip>
        ))}
        {custom.map((value) => (
          <span key={value} className="inline-flex max-w-56 items-center gap-1 rounded-full border border-primary bg-primary/10 py-1 pr-1 pl-3 text-sm">
            <span className="truncate">{value}</span>
            <button
              type="button"
              className="rounded-full p-0.5 hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={p('populate.customRemove', { name: value })}
              title={p('populate.customRemove', { name: value })}
              onClick={() => onChange({ industries, custom: custom.filter((item) => item !== value) })}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex max-w-md gap-2">
        <label htmlFor={id} className="sr-only">{p('populate.custom')}</label>
        <Input
          id={id}
          className="flex-1"
          value={typed}
          maxLength={POPULATE_LIMITS.customLength}
          placeholder={p('populate.customPlaceholder')}
          disabled={custom.length >= POPULATE_LIMITS.custom}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="outline" onClick={add} disabled={!cleanIndustry(typed) || custom.length >= POPULATE_LIMITS.custom}>
          <Plus aria-hidden="true" />
          {p('populate.customAdd')}
        </Button>
      </div>
    </fieldset>
  );
}
