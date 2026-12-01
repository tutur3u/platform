'use client';

import { Sparkles } from '@tuturuuu/icons';
import {
  LONG_ANSWER_MAX,
  SHORT_ANSWER_MAX,
} from '@tuturuuu/realtime/meet/room-polls';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';

/** The character limit for a free-text answer format, or none. */
export function answerLimit(type: string) {
  return type === 'short_answer'
    ? SHORT_ANSWER_MAX
    : type === 'long_answer'
      ? LONG_ANSWER_MAX
      : undefined;
}

/**
 * A short or long answer with its remaining characters, and the notice that
 * Mira reads every answer to help the host.
 */
export function PollAnswerField({
  id,
  type,
  value,
  onChange,
}: {
  id: string;
  type: 'short_answer' | 'long_answer';
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('meet.call.polls');
  const limit = answerLimit(type) ?? 0;
  return (
    <div className="grid gap-1.5" data-testid="meet-quiz-response">
      <div className="flex items-baseline justify-between gap-3">
        <Label htmlFor={id}>{t('your_answer')}</Label>
        <span className="text-muted-foreground text-xs tabular-nums">
          {t('chars_left', { count: limit - value.length })}
        </span>
      </div>
      <Textarea
        id={id}
        value={value}
        rows={type === 'long_answer' ? 6 : 2}
        maxLength={limit}
        placeholder={t(
          type === 'long_answer'
            ? 'placeholder_long_answer'
            : 'placeholder_short_answer'
        )}
        aria-describedby={`${id}-notice`}
        onChange={(event) => onChange(event.target.value)}
      />
      <p
        id={`${id}-notice`}
        className="flex items-center gap-1.5 text-muted-foreground text-xs"
      >
        <Sparkles aria-hidden className="size-3.5 shrink-0" />
        {t('analysis_notice')}
      </p>
    </div>
  );
}
