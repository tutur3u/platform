/**
 * EduFest 2026 staff readiness board. A server component with no client
 * state: filters are links. Render it only after resolveEdufestStaffAccess()
 * allowed the viewer; it never fetches on its own.
 */
import { cn } from '@tuturuuu/utils/format';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import {
  countByStatus,
  type DemoReadiness,
  isStale,
  latestCheck,
  READINESS_STATUSES,
  type ReadinessStatus,
  sortReadiness,
} from '@/lib/edufest-2026/readiness-types';
import { ReadinessRow, ReadinessStatusBadge } from './readiness-row';

export const PUBLIC_WORKSHOP_URL =
  'https://tuturuuu.com/roadmap/workshops/edufest-2026';
export const WORKSHOP_PREP_URL =
  'https://tuturuuu.com/workshops/edufest-2026/prep';

export type ReadinessFilter = ReadinessStatus | 'stale' | 'all';

export function parseReadinessFilter(value: unknown): ReadinessFilter {
  return value === 'stale' ||
    READINESS_STATUSES.includes(value as ReadinessStatus)
    ? (value as ReadinessFilter)
    : 'all';
}

function formatIct(iso: string, locale: 'en' | 'vi') {
  return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

export async function ReadinessBoard({
  items,
  now,
  locale,
  filter,
  basePath,
}: {
  items: readonly DemoReadiness[];
  now: number;
  locale: 'en' | 'vi';
  filter: ReadinessFilter;
  basePath: string;
}) {
  const t = await getTranslations('edufest-readiness');
  const counts = countByStatus(items);
  const latest = latestCheck(items);
  const shown = sortReadiness(items).filter((item) =>
    filter === 'all'
      ? true
      : filter === 'stale'
        ? isStale(item, now)
        : item.status === filter
  );
  const statusLabels = Object.fromEntries(
    READINESS_STATUSES.map((status) => [status, t(`status.${status}`)])
  ) as Record<ReadinessStatus, string>;
  const filters: { id: ReadinessFilter; label: string }[] = [
    { id: 'all', label: t('filter_all') },
    ...READINESS_STATUSES.map((status) => ({
      id: status,
      label: statusLabels[status],
    })),
    { id: 'stale', label: t('filter_stale') },
  ];

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <h1 className="font-bold text-2xl tracking-tight">{t('title')}</h1>
          <p className="text-muted-foreground text-sm">{t('description')}</p>
          {latest ? (
            <p className="text-muted-foreground text-xs">
              {t('updated', { date: formatIct(latest, locale) })}
            </p>
          ) : null}
        </div>
        <nav className="flex flex-wrap gap-2">
          <a
            href={WORKSHOP_PREP_URL}
            className="inline-flex min-h-10 items-center rounded-full bg-secondary px-4 font-semibold text-sm"
          >
            {t('prep')}
          </a>
          <a
            href={PUBLIC_WORKSHOP_URL}
            className="inline-flex min-h-10 items-center rounded-full bg-primary px-4 font-semibold text-primary-foreground text-sm"
          >
            {t('public_page')}
          </a>
        </nav>
      </header>

      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {READINESS_STATUSES.map((status) => (
          <li
            key={status}
            className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
          >
            <ReadinessStatusBadge
              status={status}
              label={statusLabels[status]}
            />
            <span className="font-mono font-semibold text-2xl tabular-nums">
              {counts[status]}
            </span>
          </li>
        ))}
      </ul>

      <nav aria-label={t('filter_label')} className="flex flex-wrap gap-2">
        {filters.map((option) => (
          <Link
            key={option.id}
            href={
              option.id === 'all' ? basePath : `${basePath}?status=${option.id}`
            }
            aria-current={filter === option.id ? 'page' : undefined}
            className={cn(
              'inline-flex min-h-9 items-center rounded-full px-4 font-semibold text-sm',
              filter === option.id
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-secondary-foreground hover:bg-accent'
            )}
          >
            {option.label}
          </Link>
        ))}
      </nav>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="hidden gap-4 border-border border-b px-5 py-3 font-mono text-muted-foreground text-xs uppercase tracking-wide md:grid md:grid-cols-[4.5rem_minmax(0,1.3fr)_8rem_9rem_minmax(0,1.7fr)]">
          <span>{t('columns.step')}</span>
          <span>{t('columns.feature')}</span>
          <span>{t('columns.status')}</span>
          <span>
            {t('columns.owner')} · {t('columns.verified')}
          </span>
          <span>{t('columns.details')}</span>
        </div>
        {shown.length === 0 ? (
          <p className="px-5 py-8 text-center text-muted-foreground text-sm">
            {t('empty')}
          </p>
        ) : (
          <ul>
            {shown.map((item) => (
              <ReadinessRow
                key={item.id}
                item={item}
                locale={locale}
                labels={{
                  status: statusLabels,
                  product: t(`products.${item.product}`),
                  segment: item.segment
                    ? item.segment.toUpperCase()
                    : t('side_demo'),
                  verified: formatIct(item.lastVerifiedAt, locale),
                  recheckDue: isStale(item, now) ? t('recheck_due') : null,
                  blocker: t('blocker'),
                  noBlocker: t('no_blocker'),
                  fallback: t('fallback'),
                  evidence: t('evidence'),
                  noEvidence: t('no_evidence'),
                }}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
