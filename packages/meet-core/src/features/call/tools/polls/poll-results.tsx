'use client';

import { Check } from '@tuturuuu/icons';
import type { PollResults as Results } from '@tuturuuu/realtime/meet/room-polls';
import { Progress } from '@tuturuuu/ui/progress';
import { cn } from '@tuturuuu/utils/format';
import { useLocale, useTranslations } from 'next-intl';

/**
 * Live results: one bar per choice with its count and share of respondents,
 * the average for a rating, and the written answers for open text. A
 * multiple-choice share uses the respondent count, so shares can pass 100%.
 */
export function PollResults({
  results,
  mine,
}: {
  results: Results;
  /** Tally rows this person chose, marked as theirs. */
  mine?: ReadonlySet<number>;
}) {
  const t = useTranslations('meet.call.polls');
  const locale = useLocale();
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 0,
  });
  const { responseCount, tally, average, answers } = results;
  const top = Math.max(0, ...tally.map(({ count }) => count));
  return (
    <section
      aria-label={t('results')}
      className="flex flex-col gap-3 rounded-xl bg-muted/50 p-3"
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-medium text-foreground tabular-nums">
          {t('responses', { count: responseCount })}
        </p>
        {average !== undefined && (
          <p className="text-muted-foreground tabular-nums">
            {t('average', {
              value: new Intl.NumberFormat(locale, {
                maximumFractionDigits: 2,
              }).format(average),
            })}
          </p>
        )}
      </div>
      {tally.length > 0 && (
        <ul className="flex flex-col gap-3">
          {tally.map(({ label, count }, index) => {
            const share = responseCount ? count / responseCount : 0;
            const leading = count > 0 && count === top;
            return (
              <li key={`${index}-${label}`} className="flex flex-col gap-1.5">
                <div className="flex min-w-0 items-baseline justify-between gap-3">
                  <span
                    className={cn(
                      'flex min-w-0 items-center gap-1.5 wrap-break-word',
                      leading && 'font-medium text-foreground'
                    )}
                  >
                    {mine?.has(index) && (
                      <Check
                        aria-label={t('your_choice')}
                        className="size-3.5 shrink-0 text-primary"
                      />
                    )}
                    {label}
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {t('tally', { count, share: percent.format(share) })}
                  </span>
                </div>
                <Progress
                  aria-label={label}
                  value={share * 100}
                  // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                  className="h-2 bg-muted"
                  indicatorClassName={cn(
                    // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                    'rounded-full motion-safe:duration-300',
                    // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                    !leading && 'bg-primary/60'
                  )}
                />
              </li>
            );
          })}
        </ul>
      )}
      {!!answers?.length && (
        <ul className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
          {answers.map((answer, index) => (
            <li
              key={`${index}-${answer}`}
              className="wrap-break-word whitespace-pre-wrap rounded-lg bg-background px-3 py-2"
            >
              {answer}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
