import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { type ReactNode, useId } from 'react';

export interface Choice<Value extends string> {
  value: Value;
  title: string;
  hint: string;
  /** Shown at the end of the row, outside the label. */
  end?: ReactNode;
}

/** One choice out of a few, each explained, as rows of a settings card. */
export function ChoiceRows<Value extends string>({ label, value, choices, disabled, onChange }: {
  label: string; value: Value; choices: readonly Choice<Value>[]; disabled?: boolean; onChange: (value: Value) => void;
}) {
  const id = useId();
  return (
    <RadioGroup aria-label={label} value={value} disabled={disabled} onValueChange={(next) => onChange(next as Value)} className="gap-0 divide-y">
      {choices.map((choice) => (
        <div key={choice.value} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-3 md:px-5">
          <label htmlFor={`${id}-${choice.value}`} className="flex min-w-0 grow basis-64 cursor-pointer items-start gap-3">
            <RadioGroupItem id={`${id}-${choice.value}`} value={choice.value} aria-labelledby={`${id}-${choice.value}-title`} aria-describedby={`${id}-${choice.value}-hint`} className="mt-0.5" />
            <span className="min-w-0 space-y-0.5 text-sm">
              <span id={`${id}-${choice.value}-title`} className="block font-medium">{choice.title}</span>
              <span id={`${id}-${choice.value}-hint`} className="block text-muted-foreground">{choice.hint}</span>
            </span>
          </label>
          {choice.end && <div className="flex items-center gap-1 pl-7 sm:pl-0">{choice.end}</div>}
        </div>
      ))}
    </RadioGroup>
  );
}
