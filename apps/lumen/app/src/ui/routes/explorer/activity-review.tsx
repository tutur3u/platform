import { useQueryClient } from '@tanstack/react-query';
import { BookOpen, Copy, Inbox, Link2, SearchCheck, Settings2 } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { plainText } from '../../../domain/plain-text';
import type { ImproveSummary, MindStatus } from '../../../mind/types';
import { dollars } from '../../components/budget-settings';
import { CostStopped } from '../../components/cost-stopped';
import { ModelPlace } from '../../components/model-here';
import { RecordLink } from '../../components/record-link';
import { useGraphReview } from '../../graph-review';
import { useI18n } from '../../i18n';
import { WAITING, waitingTotal } from '../../improve-api';
import { dateLocale } from '../../lib/dates';
import { useModelName } from '../../model-choice-api';
import { useSettingsNavigation } from '../../settings-navigation';
import { SectionHead } from './section-head';
import { WayTo } from './way-to';

/** Suggestions to answer here. The others are in Graph, where they can be renamed and compared. */
const HERE = 5;
const ICONS = { inputs: Inbox, connect: Link2, duplicate: Copy, verify: SearchCheck, facts: BookOpen } satisfies Record<keyof ImproveSummary['waiting'], typeof Link2>;

/** What waits for an answer. Without anything, one line says so. */
export function Review({ summary }: { summary: ImproveSummary }) {
  const { t, language } = useI18n();
  if (!waitingTotal(summary)) return <p className="text-muted-foreground text-sm">{t('improve.none', { kinds: new Intl.ListFormat(dateLocale(language), { type: 'disjunction' }).format(WAITING.map((kind) => t(`improve.no.${kind}`))) })}</p>;
  return (
    <section aria-labelledby="activity-review" className="space-y-3">
      <SectionHead id="activity-review" title={t('improve.waiting')} />
      <Waiting summary={summary} />
    </section>
  );
}

/** How it works now, in one row. The switches and what they mean are in Settings, so there is only one set of them. */
export function Now({ status: { settings, ai } }: { status: MindStatus }) {
  const { t, language } = useI18n();
  const pages = useSettingsNavigation();
  const { links, other } = ai.models;
  const nameOf = useModelName(links, other);
  const models = [links, other].filter((model, index, all) => model && (!index || model.provider !== all[0]?.provider || model.model !== all[0]?.model)).filter((model) => !!model);
  const spent = dollars(ai.spent, language);
  return (
    <section tabIndex={-1} aria-label={t('improve.how')} className="divide-y rounded-xl border bg-card text-sm">
      <div className="flex items-center gap-3 py-1.5 pr-1.5 pl-4">
        <ul className="flex min-w-0 flex-1 flex-wrap gap-x-5 gap-y-1 wrap-anywhere">
          <li className="font-medium">{t(settings.running ? `improve.level.${settings.autonomy}` : 'auto.phase.paused')}</li>
          {!settings.ai || !models.length ? <li>{t(settings.ai ? 'auto.now.needs_model' : 'improve.aiOff')}</li>
            : models.map((model) => <li key={model.provider + model.model} className="flex flex-wrap items-center gap-x-1.5">{nameOf(model)}<ModelPlace provider={model.provider} place={model.place} /></li>)}
          {settings.ai && <li className="text-muted-foreground tabular-nums">
            {settings.aiDailyUsd === null ? t('improve.usedNoLimit', { n: ai.usedToday, limit: ai.limit, spent }) : t('improve.used', { n: ai.usedToday, limit: ai.limit, spent, most: dollars(settings.aiDailyUsd, language) })}
            {ai.unpriced > 0 && ` · ${t('improve.unpriced', { n: ai.unpriced })}`}
          </li>}
        </ul>
        <Button size="sm" variant="outline" className="shrink-0" onClick={() => pages.open('autopilot')}><Settings2 aria-hidden="true" />{t('improve.change')}</Button>
      </div>
      <CostStopped className="py-2 pr-2 pl-4" />
    </section>
  );
}

/** The kinds of improvement that need an answer, how many of each there are, and the way to them. */
function Waiting({ summary: { waiting, facts, factRecords } }: { summary: ImproveSummary }) {
  const { t } = useI18n();
  return (
    <div className="divide-y rounded-xl border bg-card text-sm">
      {WAITING.filter((kind) => waiting[kind]).map((kind) => { const Mark = ICONS[kind]; return (
        <div key={kind} className="divide-y">
          <div className="flex min-h-12 items-center gap-2 px-4 py-2">
            <Mark aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <h3 className="min-w-0 font-medium">{t(`improve.${kind}`)}</h3>
            <span className="mr-auto text-muted-foreground tabular-nums">{waiting[kind]}</span>
            {kind !== 'facts' && <Button asChild size="sm" variant="outline" className="h-8">
              <WayTo kind={kind} label={`${t('improve.review')}: ${t(`improve.${kind}`)}`}>{t('improve.review')}</WayTo></Button>}
          </div>
          {kind === 'connect' && <Suggestions />}
          {kind === 'facts' && <ul className="space-y-1 px-4 py-3">
            {facts.map(({ record, count }) => <li key={record.id} className="flex min-w-0 items-center gap-2"><RecordLink record={record} /><span className="shrink-0 text-muted-foreground tabular-nums">{count}</span></li>)}
            {factRecords > facts.length && <li className="text-muted-foreground">{t('improve.moreRecords', { n: factRecords - facts.length })}</li>}
          </ul>}
        </div>
      ); })}
    </div>
  );
}

/** The first suggested connections, each answered with one click. */
function Suggestions() {
  const { t } = useI18n();
  const client = useQueryClient();
  const { report, act, busy } = useGraphReview('', true);
  const items = report.data?.items.filter((item) => item.kind === 'connect').slice(0, HERE) ?? [];
  const answer = (action: 'apply' | 'dismiss', key: string, button: HTMLElement) => {
    // The answered one goes away with its buttons, so the keyboard goes on at the start of the lists.
    const lists = button.closest<HTMLElement>('[tabindex="-1"]');
    act({ action, keys: [key] }, () => { lists?.focus(); void client.invalidateQueries({ queryKey: ['mind'] }); });
  };
  return (
    <ul className="divide-y">
      {items.map((item) => {
        const names = { a: item.left.title || t('records.untitled'), b: item.right.title || t('records.untitled') };
        return (
          <li key={item.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 pr-2 pl-4">
            <div className="min-w-0 flex-1 basis-60 space-y-0.5">
              <p className="flex min-w-0 flex-wrap items-center gap-x-2"><RecordLink record={item.left} /><span className="text-muted-foreground">{item.label || t('improve.with')}</span><RecordLink record={item.right} /></p>
              <p className="text-muted-foreground wrap-anywhere"><Badge variant={item.confidence === 'clear' ? 'secondary' : 'outline'} className="mr-1.5">{t(`find.${item.confidence}`)}</Badge>{plainText(item.reason)}</p>
            </div>
            <div className="flex gap-1">
              <Button size="sm" variant="outline" className="h-8" disabled={busy} aria-label={t('improve.linkFor', names)} onClick={({ currentTarget }) => answer('apply', item.key, currentTarget)}>{t('review.save')}</Button>
              <Button size="sm" variant="ghost" className="h-8" disabled={busy} aria-label={t('improve.skipFor', names)} onClick={({ currentTarget }) => answer('dismiss', item.key, currentTarget)}>{t('review.skip')}</Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
