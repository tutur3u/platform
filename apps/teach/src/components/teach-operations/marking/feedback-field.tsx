'use client';

import { Button } from '@tuturuuu/ui/button';
import { Textarea } from '@tuturuuu/ui/textarea';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useDebouncedCallback } from 'use-debounce';
import { RetryButton } from './mark-input';
import { useDraft } from './use-draft';

const PHRASES = ['progress', 'listening', 'speaking', 'vocabulary'] as const;

export function FeedbackField({
  disabled = false,
  id,
  label,
  limit,
  onSave,
  phrasesOnFocus = false,
  rows = 1,
  value,
}: {
  disabled?: boolean;
  id?: string;
  label: string;
  limit: number;
  onSave: (value: string | null) => Promise<unknown>;
  /** Shows the quick phrases only while the field is being used. */
  phrasesOnFocus?: boolean;
  rows?: number;
  value: string | null;
}) {
  const t = useTranslations('teachMarking');
  const { commit, conflict, reapply, failed, setDraft, text } = useDraft({
    onSave,
    parse: (next) => ({ value: next.trim() || null }),
    saved: value,
    text: value ?? '',
  });
  const commitSoon = useDebouncedCallback(commit, 800);

  const change = (next: string) => {
    setDraft(next);
    commitSoon(next);
  };

  return (
    <div className="group space-y-2">
      <Textarea
        aria-invalid={failed}
        aria-label={label}
        className="field-sizing-content min-h-9 resize-none"
        disabled={disabled}
        id={id}
        maxLength={limit}
        onBlur={() => {
          commitSoon.cancel();
          void commit();
        }}
        onChange={(event) => change(event.target.value)}
        placeholder={disabled ? undefined : t('add_feedback')}
        rows={rows}
        value={text}
      />
      {!disabled && (
        <div
          className={cn(
            'flex flex-wrap gap-1.5',
            phrasesOnFocus && 'hidden group-focus-within:flex'
          )}
        >
          {PHRASES.map((phrase) => {
            const next = `${text.trim()} ${t(`phrases.${phrase}`)}`.trim();
            return (
              <Button
                disabled={next.length > limit}
                key={phrase}
                onClick={() => change(next)}
                // Keeps the text field focused, so the phrases stay in place.
                onMouseDown={(event) => event.preventDefault()}
                size="compact"
                variant="outline"
              >
                {t(`phrases.${phrase}`)}
              </Button>
            );
          })}
        </div>
      )}
      {conflict && (
        <span
          className="flex flex-col gap-1 whitespace-pre-wrap text-sm"
          role="alert"
        >
          {t('other_version')} {value || '—'}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void reapply()}
          >
            {t('apply_changes')}
          </Button>
        </span>
      )}
      {!conflict && failed && (
        <p
          className="flex items-center gap-1 text-destructive text-xs"
          role="alert"
        >
          {t('not_saved')}
          <RetryButton onClick={() => void commit()} />
        </p>
      )}
    </div>
  );
}
