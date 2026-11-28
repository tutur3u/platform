import { ExternalLink } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import type {
  DemoReadiness,
  ReadinessStatus,
} from '@/lib/edufest-2026/readiness-types';

export type ReadinessRowLabels = {
  status: Record<ReadinessStatus, string>;
  product: string;
  segment: string;
  verified: string;
  recheckDue: string | null;
  blocker: string;
  noBlocker: string;
  fallback: string;
  evidence: string;
  noEvidence: string;
};

const STATUS_VARIANT = {
  ready: 'success',
  at_risk: 'warning',
  pending_fix: 'error',
  new_feature: 'outline',
} as const satisfies Record<ReadinessStatus, string>;

export function ReadinessStatusBadge({
  status,
  label,
}: {
  status: ReadinessStatus;
  label: string;
}) {
  return (
    <Badge
      variant={STATUS_VARIANT[status]}
      className={
        status === 'new_feature'
          ? 'border-dynamic-purple/20 bg-dynamic-purple/10 text-dynamic-purple'
          : undefined
      }
    >
      {label}
    </Badge>
  );
}

export function ReadinessRow({
  item,
  locale,
  labels,
}: {
  item: DemoReadiness;
  locale: 'en' | 'vi';
  labels: ReadinessRowLabels;
}) {
  return (
    <li
      data-readiness-id={item.id}
      className="grid gap-3 border-border border-b px-4 py-4 last:border-b-0 md:grid-cols-[4.5rem_minmax(0,1.3fr)_8rem_9rem_minmax(0,1.7fr)] md:gap-4 md:px-5"
    >
      <span className="font-mono text-muted-foreground text-sm">
        {labels.segment}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-semibold">{item.feature[locale]}</span>
        <span className="text-muted-foreground text-sm">{labels.product}</span>
      </div>
      <div className="flex flex-col items-start gap-1">
        <ReadinessStatusBadge
          status={item.status}
          label={labels.status[item.status]}
        />
      </div>
      <div className="flex flex-col gap-1 text-sm">
        <span>{item.ownerLane}</span>
        <time
          dateTime={item.lastVerifiedAt}
          className="font-mono text-muted-foreground text-xs"
        >
          {labels.verified}
        </time>
        {labels.recheckDue ? (
          <span className="font-semibold text-dynamic-red text-xs">
            {labels.recheckDue}
          </span>
        ) : null}
      </div>
      <dl className="grid gap-1.5 text-sm">
        <div>
          <dt className="sr-only">{labels.blocker}</dt>
          <dd className={item.blocker ? '' : 'text-muted-foreground'}>
            {item.blocker ? item.blocker[locale] : labels.noBlocker}
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-muted-foreground text-xs">
            {labels.fallback}
          </dt>
          <dd>{item.fallback[locale]}</dd>
        </div>
        <div>
          <dt className="sr-only">{labels.evidence}</dt>
          <dd className="flex flex-wrap gap-x-3 gap-y-1">
            {item.evidence.length === 0 ? (
              <span className="text-muted-foreground text-xs">
                {labels.noEvidence}
              </span>
            ) : (
              item.evidence.map((link) => (
                <a
                  key={link.url}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-6 items-center gap-1 text-dynamic-blue text-xs underline-offset-2 hover:underline"
                >
                  {link.label}
                  <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              ))
            )}
          </dd>
        </div>
      </dl>
    </li>
  );
}
