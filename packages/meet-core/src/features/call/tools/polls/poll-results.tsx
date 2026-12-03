'use client';

import { Check } from '@tuturuuu/icons';
import type { PollResults as Results } from '@tuturuuu/realtime/meet/room-polls';
import { Progress } from '@tuturuuu/ui/progress';
import { cn } from '@tuturuuu/utils/format';
import { useLocale, useTranslations } from 'next-intl';

/**
 * Live results: the response count as the headline, one bar per choice with
 * its count and share of respondents, the average for a rating, and the
 * written answers as cards that flow into columns on wide panes. A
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
      className="@container flex flex-col gap-4 rounded-xl bg-muted/50 p-3 @md:p-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <p className="flex items-baseline gap-1.5 text-muted-foreground">
          <span className="font-semibold text-3xl text-foreground tabular-nums leading-none">
            {new Intl.NumberFormat(locale).format(responseCount)}
          </span>{' '}
          {t('responses_unit', { count: responseCount })}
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
                  <span
                    className={cn(
                      'shrink-0 tabular-nums',
                      leading ? 'text-foreground' : 'text-muted-foreground'
                    )}
                  >
                    {t('tally', { count, share: percent.format(share) })}
                  </span>
                </div>
                <Progress
                  aria-label={label}
                  value={share * 100}
                  grow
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
        <div className="max-h-96 overflow-y-auto">
          <ul
            aria-label={t('answers')}
            className="columns-1 gap-2 @lg:columns-2 @3xl:columns-3"
          >
            {answers.map((answer, index) => (
              <li
                key={`${index}-${answer}`}
                className="mb-2 break-inside-avoid wrap-break-word whitespace-pre-wrap rounded-lg border bg-background px-3 py-2 motion-safe:animate-(--animate-fade-up)"
              >
                {answer}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
