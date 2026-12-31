import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { type FormEvent, type ReactNode, type SyntheticEvent, useId, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { wordsFor } from './amounts';

/**
 * Every entry on the Habits page is made in one of these. The keyboard starts in the field marked
 * `data-first` and goes back to where the dialog was opened from.
 */
export function HabitDialog({
  title,
  description,
  close,
  submit,
  action,
  extra,
  problem,
  cancel,
  busy,
  from,
  children,
}: {
  title: string;
  description: string;
  close: () => void;
  /** Without it the dialog only shows something. */
  submit?: (valid: boolean) => void;
  action?: string;
  extra?: ReactNode;
  problem?: string;
  cancel?: string;
  busy?: boolean;
  /** Where the keyboard goes afterwards, when this replaces another dialog. */
  from?: Element | null;
  children?: ReactNode;
}) {
  const t = wordsFor(useI18n().language);
  const id = useId();
  const typed = useRef(false);
  const [opener] = useState(() => from ?? document.activeElement);
  // What was pressed can be gone afterwards, such as "Discard timer". Its row is still there.
  const [around] = useState(() => opener?.closest('section,[role=dialog],header'));
  const hold = (event: SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const composing = (event: { isComposing?: boolean }) => !!event.isComposing;
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent
        showCloseButton={false}
        // What is typed or pressed while it saves would be lost when it closes.
        onKeyDownCapture={(event) => busy && event.key !== 'Tab' && hold(event)}
        onClickCapture={(event) => busy && hold(event)}
        onPasteCapture={(event) => busy && hold(event)}
        onDropCapture={(event) => busy && hold(event)}
        onInput={() => {
          typed.current = true;
        }}
        onInteractOutside={(event) => {
          if (busy || typed.current) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (busy || composing(event)) event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          const first = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-first]');
          if (!first) return;
          event.preventDefault();
          first.focus();
          if (first instanceof HTMLInputElement && first.type === 'text') first.select();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // An archived habit takes its whole row along.
          const place = around?.isConnected ? around.querySelector('button') : null;
          const back = opener?.isConnected
            ? opener
            : (place ?? document.querySelector('[data-habits-add]'));
          if (back instanceof HTMLElement) back.focus();
          // Its row can be in the closed part by now.
          if (back?.closest('[hidden]'))
            document.querySelector<HTMLElement>('[data-habits-completed]')?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="leading-snug wrap-anywhere">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          id={id}
          noValidate
          className="grid min-w-0 gap-4 text-sm"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            // A dialog opened from this one must not save both.
            event.stopPropagation();
            if (!busy) submit?.((event.currentTarget as HTMLFormElement).checkValidity());
          }}
        >
          {children}
        </form>
        <DialogFooter className="flex-wrap items-center">
          {extra && <div className="flex flex-wrap items-center gap-2 sm:mr-auto">{extra}</div>}
          <Button type="button" variant="outline" aria-disabled={busy || undefined} onClick={close}>
            {cancel ?? (submit ? t.dismiss : t.close)}
          </Button>
          {submit && (
            <Button type="submit" form={id} aria-disabled={busy || undefined}>
              {action ?? t.save}
            </Button>
          )}
        </DialogFooter>
        {problem && (
          <p role="alert" className="text-destructive text-sm">
            {problem}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One of a few answers. The arrow keys move between them. */
export function Choices<Value extends string | number>({
  legend,
  options,
  value,
  onPick,
  first,
  stacked,
  small,
}: {
  legend: string;
  options: readonly { value: Value; label: string; icon?: ReactNode }[];
  value: Value | undefined;
  onPick: (value: Value) => void;
  first?: boolean;
  stacked?: boolean;
  small?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option, index) => (
          <label
            key={option.value}
            data-focus-frame=""
            className={
              'flex min-h-9 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2 text-center font-medium ' +
              // A coloured picture stays easy to see on a quiet background.
              (stacked
                ? 'basis-20 flex-col has-checked:border-foreground has-checked:bg-muted has-checked:ring-1 has-checked:ring-foreground'
                : 'has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground ' +
                  (small ? 'basis-9' : 'basis-24'))
            }
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              checked={option.value === value}
              data-first={
                first && (option.value === value || (value === undefined && !index)) ? '' : undefined
              }
              onChange={() => onPick(option.value)}
            />
            {option.icon}
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Any number of a few answers. */
export function Picks({
  legend,
  hint,
  options,
  picked,
  onPick,
}: {
  legend: string;
  hint: string;
  options: readonly { value: number; label: string; name: string }[];
  picked: readonly number[];
  onPick: (picked: number[]) => void;
}) {
  const id = useId();
  return (
    <fieldset className="min-w-0" aria-describedby={id}>
      <legend className="mb-2 font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(({ value, label, name }) => (
          <label
            key={value}
            data-focus-frame=""
            className="flex min-h-9 min-w-0 flex-1 basis-10 cursor-pointer items-center justify-center rounded-xl border px-2 py-2 font-medium has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground"
          >
            <input
              type="checkbox"
              className="sr-only"
              aria-label={name}
              checked={picked.includes(value)}
              onChange={({ target }) =>
                onPick(target.checked ? [...picked, value] : picked.filter((it) => it !== value))
              }
            />
            {label}
          </label>
        ))}
      </div>
      <p id={id} className="mt-2 text-muted-foreground text-xs">
        {hint}
      </p>
    </fieldset>
  );
}
