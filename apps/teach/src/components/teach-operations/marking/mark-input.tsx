'use client';

import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useLocale, useTranslations } from 'next-intl';
import { type KeyboardEvent, useId } from 'react';
import { formatMark, parseMark } from './mark-format';
import { useDraft } from './use-draft';

/** Enter goes down the column and Shift+Enter up, as in a spreadsheet. */
function moveInColumn(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
  event.preventDefault();
  const input = event.currentTarget;
  const column = Array.from(
    input
      .closest('[data-mark-list]')
      ?.querySelectorAll<HTMLInputElement>('input[data-mark-column]') ?? []
  ).filter((other) => other.dataset.markColumn === input.dataset.markColumn);
  const next = column[column.indexOf(input) + (event.shiftKey ? -1 : 1)];
  if (!next) {
    input.blur();
    return;
  }
  next.focus();
  next.select();
}

export function MarkInput({
  className,
  column,
  disabled = false,
  label,
  max,
  onSave,
  value,
}: {
  className?: string;
  column: string;
  disabled?: boolean;
  label: string;
  max: number | null;
  onSave: (value: number | null) => Promise<unknown>;
  value: number | null;
}) {
  const t = useTranslations('teachMarking');
  const locale = useLocale();
  const messageId = useId();
  const { commit, failed, setDraft, text } = useDraft({
    onSave,
    parse: (next) => {
      const parsed = parseMark(next, max);
      return parsed.error === null ? { value: parsed.value } : null;
    },
    saved: value,
    text: formatMark(value, locale),
  });
  const { error } = parseMark(text, max);
  const message = error
    ? t(`mark_error.${error}`, { max: formatMark(max, locale) })
    : failed
      ? t('not_saved')
      : null;

  return (
    <span className="inline-flex flex-col gap-1">
      <Input
        aria-describedby={message ? messageId : undefined}
        aria-invalid={message !== null}
        aria-label={label}
        autoComplete="off"
        className={cn('h-9 w-16 text-right tabular-nums', className)}
        data-mark-column={column}
        disabled={disabled}
        inputMode="decimal"
        onBlur={() => void commit()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={moveInColumn}
        value={text}
      />
      {message && (
        <span
          className="contain-inline-size flex items-center gap-1 whitespace-nowrap text-destructive text-xs"
          id={messageId}
          role="alert"
        >
          {message}
          {failed && !error && <RetryButton onClick={() => void commit()} />}
        </span>
      )}
    </span>
  );
}

export function RetryButton({ onClick }: { onClick: () => void }) {
  const common = useTranslations('common');
  return (
    <Button
      className="h-auto p-0 text-xs"
      onClick={onClick}
      size="sm"
      variant="link"
    >
      {common('retry')}
    </Button>
  );
}
