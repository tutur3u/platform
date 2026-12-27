import { Input } from '@tuturuuu/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { Textarea } from '@tuturuuu/ui/textarea';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useId, useState } from 'react';
import { useI18n } from '../../i18n';
import { formText } from './text-limit';
import { linesOf, plain, typedIn } from './words';

export function Labelled({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: (id: string, hint?: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <label htmlFor={id} className="font-medium text-sm">
        {label}
      </label>
      {children(id, hint && `${id}-hint`)}
      {hint && (
        <p id={`${id}-hint`} className="text-muted-foreground text-xs">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Says why a text was not taken. */
export function useTooLong() {
  const { t } = useI18n();
  return () => toast.error(t('forms.tooLong'), { id: 'forms-too-long' });
}

/**
 * A text of the form. One that was formatted on the web is shown plain, and
 * says what a change would do. With `exact` the web app takes every sign as it
 * is, as in a pattern, and so does this.
 */
export function WordsField({
  label,
  value,
  max,
  long,
  exact,
  placeholder,
  className,
  onChange,
}: {
  label: string;
  value: string;
  max: number;
  long?: boolean;
  exact?: boolean;
  placeholder?: string;
  className?: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const tooLong = useTooLong();
  const typed = exact ? value : typedIn(value);
  const shown =
    typed ??
    (long
      ? linesOf(value)
          .map(
            (line) =>
              (line.kind === 'heading'
                ? '# '
                : line.kind === 'item'
                  ? '- '
                  : '') + line.text
          )
          .join('\n')
      : plain(value));
  const edit = (next: string) => {
    const words = formText(next, max, exact);
    // With a tag it takes more room than its letters.
    if (words !== null) onChange(words);
    else tooLong();
  };
  return (
    <Labelled
      label={label}
      className={className}
      hint={typed === null ? t('forms.formatted') : undefined}
    >
      {(id, hint) =>
        long ? (
          <Textarea
            id={id}
            data-saves-itself=""
            aria-describedby={hint}
            rows={1}
            placeholder={placeholder}
            className="field-sizing-content min-h-9 resize-none"
            value={shown}
            onChange={(event) => edit(event.target.value)}
          />
        ) : (
          <Input
            id={id}
            data-saves-itself=""
            aria-describedby={hint}
            placeholder={placeholder}
            autoComplete="off"
            value={shown}
            onChange={(event) => edit(event.target.value)}
          />
        )
      }
    </Labelled>
  );
}

/** A number, or nothing. Half a number such as "-" waits until it is one. */
export function NumberField({
  label,
  value,
  min,
  max,
  whole,
  onChange,
}: {
  label: string;
  value?: number | null;
  min?: number;
  max?: number;
  whole?: boolean;
  onChange: (value: number | null) => void;
}) {
  const [typed, setTyped] = useState(value == null ? '' : String(value));
  return (
    <Labelled label={label}>
      {(id) => (
        <Input
          id={id}
          data-saves-itself=""
          inputMode="decimal"
          autoComplete="off"
          value={typed}
          onBlur={() => setTyped(value == null ? '' : String(value))}
          onChange={(event) => {
            const text = event.target.value;
            setTyped(text);
            if (!text.trim()) return onChange(null);
            const number = Number(text.replace(',', '.'));
            if (
              Number.isFinite(number) &&
              (!whole || Number.isInteger(number)) &&
              number >= (min ?? -Infinity) &&
              number <= (max ?? Infinity)
            )
              onChange(number);
          }}
        />
      )}
    </Labelled>
  );
}

export function Choice<Value extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value?: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <Labelled label={label} className={className}>
      {(id) => (
        <Select
          value={value ?? ''}
          onValueChange={(next) => onChange(next as Value)}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue placeholder={t('forms.choose')} />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Labelled>
  );
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className="font-medium text-sm">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-muted-foreground text-xs">
            {hint}
          </p>
        )}
      </div>
      <Switch
        id={id}
        aria-describedby={hint && `${id}-hint`}
        checked={checked}
        onCheckedChange={onChange}
      />
    </div>
  );
}
