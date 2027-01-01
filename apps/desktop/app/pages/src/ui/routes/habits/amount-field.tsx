import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useId } from 'react';
import type { Habit } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { amount, wordsFor } from './amounts';

/** What stands in the fields. Time has two of them: hours and minutes. */
export type Typed = readonly [main: string, minutes: string];

export function typedFrom(kind: Habit['kind'], value: number): Typed {
  return kind === 'time' ? [String(Math.floor(value / 60)), String(value % 60)] : [String(value), ''];
}

/** NaN for anything but a whole number. An empty field next to a filled one counts as nothing. */
export function readTyped(kind: Habit['kind'], [main, minutes]: Typed): number {
  const read = (text: string) => (/^\d{1,6}$/.test(text.trim()) ? Number(text) : Number.NaN);
  if (kind !== 'time') return read(main);
  if (!main.trim() && !minutes.trim()) return Number.NaN;
  return read(main.trim() || '0') * 60 + read(minutes.trim() || '0');
}

/** Litres as people write them: 2.5, or 2,5 in Vietnamese. */
export function litresFrom(ml: number, language: string): Typed {
  return [String(ml / 1000).replace('.', language === 'vi' ? ',' : '.'), ''];
}

/** Whole millilitres. NaN for anything but litres with up to three decimals. */
export function readLitres([text]: Typed): number {
  return /^\d{1,3}([.,]\d{1,3})?$/.test(text.trim())
    ? Math.round(Number(text.trim().replace(',', '.')) * 1000)
    : Number.NaN;
}

export function AmountField({
  habit,
  label,
  typed,
  onType,
  presets = [],
  first,
  invalid,
  litres,
  hint,
}: {
  habit: Pick<Habit, 'id' | 'kind'>;
  label: string;
  typed: Typed;
  onType: (typed: Typed) => void;
  presets?: readonly number[];
  first?: boolean;
  invalid?: boolean;
  /** Typed in litres instead of ml. */
  litres?: boolean;
  hint?: string;
}) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const time = habit.kind === 'time';
  const value = litres ? readLitres(typed) : readTyped(habit.kind, typed);
  const hintId = useId();
  const field = (index: 0 | 1, unit: string, max: number) => (
    <label className="flex min-w-0 flex-1 items-center gap-2">
      <Input
        type="text"
        inputMode={litres ? 'decimal' : 'numeric'}
        autoComplete="off"
        className="tabular-nums"
        maxLength={max}
        placeholder="0"
        aria-label={unit ? `${label}, ${unit}` : label}
        aria-describedby={hint ? hintId : undefined}
        aria-invalid={invalid || undefined}
        data-first={first && !index ? '' : undefined}
        value={typed[index]}
        onChange={({ target }) =>
          onType(index ? [typed[0], target.value] : [target.value, typed[1]])
        }
      />
      {unit && <span aria-hidden="true">{unit}</span>}
    </label>
  );
  return (
    <div role="group" aria-label={label} className="grid gap-2">
      <span className="font-medium">{label}</span>
      <div className="flex max-w-xs gap-3">
        {time ? (
          <>
            {field(0, t.hours, 2)}
            {field(1, t.minutes, 4)}
          </>
        ) : (
          field(0, litres ? 'L' : habit.id === 'water' ? 'ml' : '', litres ? 7 : 6)
        )}
      </div>
      {hint && (
        <p id={hintId} className="text-muted-foreground text-xs">
          {hint}
        </p>
      )}
      {presets.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {presets.map((preset) => (
            <Button
              key={preset}
              type="button"
              size="sm"
              variant={value === preset ? 'secondary' : 'outline'}
              aria-pressed={value === preset}
              onClick={() => onType(litres ? litresFrom(preset, language) : typedFrom(habit.kind, preset))}
            >
              {amount(habit, preset, language)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
