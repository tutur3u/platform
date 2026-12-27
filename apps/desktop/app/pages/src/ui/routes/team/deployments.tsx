import { RefreshCw } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { type ReactNode, useEffect, useId, useState } from 'react';
import {
  type Deployment,
  DEPLOYMENT_PLACES,
  DEPLOYMENT_STATUSES,
  type DeploymentStatus,
  type Deployments,
  type DeploymentsAsk,
} from '../../../../../src/shared/team/deployments';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import type { TeamScreenProps } from './screens';
import { type TeamView, useTeam } from './use-team';

const FIRST: DeploymentsAsk = { go: 'first', status: null, place: null };
const ALL = 'all';

const LOOK: Record<
  DeploymentStatus,
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  queued: 'outline',
  building: 'outline',
  staged: 'secondary',
  ready: 'secondary',
  error: 'destructive',
  rolled_back: 'outline',
  canceled: 'outline',
  superseded: 'outline',
  unknown: 'outline',
};

/** How long it took, such as "2 min 5 sec". */
export function tookText(ms: number, language: string): string {
  const all = Math.max(0, Math.round(ms / 1_000));
  const parts = [
    [Math.floor(all / 3_600), 'hour'],
    [Math.floor(all / 60) % 60, 'minute'],
    [all % 60, 'second'],
  ] as const;
  const shown = parts.filter(([count]) => count > 0).slice(0, 2);
  return (shown.length ? shown : ([[0, 'second']] as const))
    .map(([count, unit]) =>
      new Intl.NumberFormat(language, {
        style: 'unit',
        unit,
        unitDisplay: 'short',
      }).format(count)
    )
    .join(' ');
}

function Choice<One extends string>({
  label,
  options,
  chosen,
  name,
  onChoose,
}: {
  label: string;
  options: readonly One[];
  chosen: One | null;
  name: (one: One) => string;
  onChoose: (one: One | null) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="flex items-center gap-2 text-sm">
      <span id={id} className="text-muted-foreground">
        {label}
      </span>
      <Select
        value={chosen ?? ALL}
        onValueChange={(next) =>
          onChoose(options.find((one) => one === next) ?? null)
        }
      >
        <SelectTrigger aria-labelledby={id} className="w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('deployments.all')}</SelectItem>
          {options.map((one) => (
            <SelectItem key={one} value={one}>
              {name(one)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Row({ row }: { row: Deployment }) {
  const { t, language } = useI18n();
  return (
    <tr className="border-t align-top">
      <th scope="row" className="px-3 py-2 text-left font-medium">
        <span className="block break-words">{row.app}</span>
        <span className="block font-normal text-muted-foreground text-xs">
          {t(`deployments.${row.place}`)}
        </span>
      </th>
      <td className="px-3 py-2">
        <span className="flex flex-wrap gap-1">
          <Badge variant={LOOK[row.status]}>
            {t(`deployments.${row.status}`)}
          </Badge>
          {row.current && <Badge>{t('deployments.live')}</Badge>}
        </span>
      </td>
      <td className="min-w-48 max-w-lg px-3 py-2">
        {/* Words of other people: they are only ever shown as text. */}
        <span className="block break-words" dir="auto">
          {row.isHidden ? (
            <em className="text-muted-foreground">{t('deployments.hidden')}</em>
          ) : (
            (row.title ?? '–')
          )}
        </span>
        {row.author && (
          <span className="block break-words text-muted-foreground text-xs">
            {row.author}
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
        <time dateTime={new Date(row.createdAt).toISOString()}>
          {showDate(row.createdAt, language, 'minutes')}
        </time>
      </td>
      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
        {row.durationMs === null ? '–' : tookText(row.durationMs, language)}
      </td>
    </tr>
  );
}

/** Draws what it gets. It asks for nothing itself. */
export function DeploymentsView({
  view,
  asked,
  onAsk,
}: {
  view: TeamView<Deployments>;
  asked: DeploymentsAsk;
  onAsk: (next: DeploymentsAsk) => void;
}) {
  const { t } = useI18n();
  const list = view.state === 'shown' ? view.value : null;
  const isLoading = view.state === 'loading';
  const says: ReactNode = isLoading
    ? t('team.loading')
    : !list
      ? t('team.laterHint')
      : list.matched === 0
        ? t('deployments.none')
        : list.matched === 1
          ? t('deployments.foundOne')
          : t('deployments.found', { n: list.matched });
  const columns = ['app', 'status', 'change', 'when', 'took'] as const;
  return (
    <Page className="space-y-4 pb-16">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <PageTitle>{t('team.deployments')}</PageTitle>
          <p className="text-muted-foreground text-sm">{t('team.lead')}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={isLoading}
          onClick={() => onAsk({ ...asked, go: 'first' })}
        >
          <RefreshCw aria-hidden="true" />
          {t(view.state === 'later' ? 'team.again' : 'team.refresh')}
        </Button>
      </header>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <Choice
          label={t('deployments.status')}
          options={DEPLOYMENT_STATUSES}
          chosen={asked.status}
          name={(one) => t(`deployments.${one}`)}
          onChoose={(status) => onAsk({ ...asked, go: 'first', status })}
        />
        <Choice
          label={t('deployments.place')}
          options={DEPLOYMENT_PLACES}
          chosen={asked.place}
          name={(one) => t(`deployments.${one}`)}
          onChoose={(place) => onAsk({ ...asked, go: 'first', place })}
        />
      </div>
      <p role="status" className="text-sm">
        {says}
      </p>
      {list?.isIncomplete && (
        <p className="text-muted-foreground text-sm">
          {t('deployments.incomplete')}
        </p>
      )}
      {list && list.rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                {columns.map((one) => (
                  <th key={one} scope="col" className="px-3 py-2 font-medium">
                    {t(`deployments.${one}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row, index) => (
                <Row
                  // The rows have no name of their own here, and never move.
                  key={`${index} ${row.createdAt}`}
                  row={row}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list && (list.hasNext || list.hasBack) && (
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!list.hasBack}
            onClick={() => onAsk({ ...asked, go: 'back' })}
          >
            {t('deployments.back')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!list.hasNext}
            onClick={() => onAsk({ ...asked, go: 'next' })}
          >
            {t('deployments.next')}
          </Button>
        </div>
      )}
    </Page>
  );
}

/** Deployments, only for looking. */
export function DeploymentsScreen({ onNo }: TeamScreenProps) {
  const { view, ask } = useTeam<Deployments, DeploymentsAsk>(
    'deployments',
    FIRST
  );
  const [asked, setAsked] = useState(FIRST);
  const isNo = view.state === 'no';
  useEffect(() => {
    if (isNo) onNo();
  }, [isNo, onNo]);
  if (isNo) return null;
  return (
    <DeploymentsView
      view={view}
      asked={asked}
      onAsk={(next) => {
        setAsked(next);
        ask(next);
      }}
    />
  );
}
