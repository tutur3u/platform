import { ArrowLeft, ArrowRight, MessageSquare, Undo2, X } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useMemo, useState } from 'react';
import { plainText } from '../../domain/plain-text';
import { type Kind, KINDS, type Suggestion } from '../../review/types';
import { useOpenChat } from '../chat-api';
import type { Review } from '../graph-review';
import { useI18n } from '../i18n';
import { relationshipApi, useInvalidateLinks } from '../learning-api';
import { type End, firstRows, groupRows, type LinkRow } from '../lib/graph-links';
import { CollectionMark } from './collection-mark';
import { useFindConnections } from '../suggest-api';
import { FindConnections } from './find-connections';
import { Compare } from './graph-compare';
import { Loading } from './loading';
import { SuggestInput } from './suggest-input';

const [CONNECT, ...OTHERS] = KINDS;
export const REVIEW_KINDS = [CONNECT, 'saved', ...OTHERS] as const;
export type ReviewKind = Kind | 'saved';
const PAGE = 60;
/** The most decisions the service takes at once. */
const MOST = 50;
const LABEL_MAX = 60;

/** Every link and every suggestion as a list: read why it is there, name it, keep it or turn it down. */
export function GraphReview({ review, kind, onKind, saved, find, collection, names, order, onOpen }: {
  review: Review;
  kind: ReviewKind;
  onKind: (kind: ReviewKind) => void;
  saved: LinkRow[];
  find: string;
  collection: string;
  names: Map<string, string>;
  order: string[];
  onOpen: (id: string) => void;
}) {
  const { t, errorMessage } = useI18n();
  const { report, act, busy, undo } = review;
  const [by, setBy] = useState<'record' | 'type'>('record');
  const [selected, setSelected] = useState<string[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [shared, setShared] = useState('');
  const [size, setSize] = useState(PAGE);
  const [pair, setPair] = useState<string>();
  const [asking, setAsking] = useState(false);
  const chat = useOpenChat();
  const all = report.data?.items ?? [];
  const rows = useMemo(() => kind === 'saved' ? saved : (report.data?.items ?? []).filter((item) => item.kind === kind)
    .map((item): LinkRow => ({ key: item.key, left: item.left, right: item.right, type: item.label, suggestion: item })), [kind, report.data, saved]);
  const needle = find.trim().toLowerCase();
  const finder = useFindConnections(collection ? [collection] : []);
  const reader = finder.status.data;
  const read = reader && reader.all - reader.records;
  // Before a model has read anything, a zero is not a result.
  const unread = !read;
  // With nothing to list, what a run would do, does or did takes the whole page.
  const alone = kind !== 'saved' && !rows.length && !report.isPending && !report.isError;
  const shown = useMemo(() => needle ? rows.filter(({ left, right, type, suggestion }) =>
    `${left.title}\n${right.title}\n${suggestion?.reason ?? ''}\n${type}`.toLowerCase().includes(needle)) : rows, [rows, needle]);
  const groups = useMemo(() => groupRows(shown, by), [shown, by]);
  const page = firstRows(groups, size);
  const listed = new Map(shown.flatMap((row) => row.suggestion ? [[row.key, row.suggestion] as const] : []));
  const chosen = selected.filter((key) => listed.has(key));
  const sure = [...listed.values()].filter(isSure).slice(0, MOST).map((item) => item.key);
  const known = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { direct } of saved) if (direct?.label) counts.set(direct.label, (counts.get(direct.label) ?? 0) + 1);
    const common = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([label]) => label);
    return [...new Set([...common, t('net.mentions'), t('review.label.part'), t('review.label.about'), t('review.label.works'), t('review.label.supports')])];
  }, [saved, t]);

  const labelOf = (key: string) => labels[key] ?? listed.get(key)?.label ?? '';
  const clear = () => { setSelected([]); setShared(''); };
  const run = (action: 'apply' | 'dismiss', keys: string[]) =>
    act({ action, keys, ...(action === 'apply' && { labels: keys.map((key) => labelOf(key).trim().slice(0, LABEL_MAX)) }) }, clear);
  const toggle = (keys: string[], on: boolean) =>
    setSelected(on ? [...new Set([...chosen, ...keys])].slice(0, MOST) : chosen.filter((key) => !keys.includes(key)));
  const ask = async (item: Suggestion) => {
    setAsking(true);
    try {
      await chat({ kind: 'records', ids: [item.left.id, item.right.id] }, undefined, t('review.askPair', { label: item.label ? `“${item.label}”` : '' }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setAsking(false);
    }
  };

  if (pair) return <Compare key={pair} id={pair} review={review} collection={collection} back={() => setPair(undefined)} />;
  return (
    <section className="flex min-h-80 flex-1 flex-col rounded-lg border bg-card" aria-label={t('review.reviewHeader')} data-graph-review={kind}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b p-3">
        <div role="group" aria-label={t('review.reviewHeader')} className="flex flex-wrap gap-1">
          {REVIEW_KINDS.map((item) => (
            <Button key={item} size="sm" className="h-8" aria-pressed={kind === item} variant={kind === item ? 'secondary' : 'ghost'}
              onClick={() => { clear(); setSize(PAGE); onKind(item); }}>
              {t(item === 'connect' ? 'review.suggested' : `review.${item}`)}
              {(item === 'saved' || !unread || all.some((entry) => entry.kind === item)) &&
                <span className="text-muted-foreground tabular-nums">{item === 'saved' ? saved.length : all.filter((entry) => entry.kind === item).length}</span>}
            </Button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div role="group" aria-label={t('review.group')} data-segments="outline" className="flex">
            {(['record', 'type'] as const).map((item) => <Button key={item} size="sm" className="h-7" variant={by === item ? 'secondary' : 'ghost'}
              aria-pressed={by === item} onClick={() => setBy(item)}>{t(`review.by.${item}`)}</Button>)}
          </div>
        </div>
      </div>
      {kind !== 'saved' && <FindConnections finder={finder} alone={alone} />}
      {!alone && <div className="min-h-0 flex-1 overflow-y-auto">
        {kind !== 'saved' && report.isError ? <div role="alert" className="flex items-center gap-3 p-4">{errorMessage(report.error)}<Button size="sm" variant="outline" onClick={() => void report.refetch()}>{t('app.retry')}</Button></div>
          : kind !== 'saved' && report.isPending ? <Loading srLabel={t('review.pending')} className="p-4" />
            : !page.length ? <p className="py-14 text-center text-muted-foreground text-sm">{t(kind === 'saved' ? 'review.noLinks' : 'review.none')}</p>
              : page.map((group) => {
                const keys = group.rows.flatMap((row) => row.suggestion ? [row.key] : []);
                const picked = keys.filter((key) => chosen.includes(key)).length;
                return (
                  <section key={group.key} className="border-b last:border-b-0">
                    <header className="sticky top-0 z-[1] flex items-center gap-3 border-b bg-muted px-3 py-2 text-sm">
                      {keys.length > 0 && <Checkbox checked={picked === keys.length || (picked > 0 && 'indeterminate')} disabled={busy}
                        aria-label={t('review.pickGroup', { name: group.record?.title || group.type || t('records.untitled') })}
                        onCheckedChange={(on) => toggle(keys, on === true)} />}
                      <h2 className="min-w-0 font-semibold">{group.record ? <RecordName end={group.record} names={names} order={order} onOpen={onOpen} /> : group.type || t('review.unnamed')}</h2>
                      <span className="ml-auto text-muted-foreground text-xs tabular-nums">{group.total}</span>
                    </header>
                    <ul>
                      {group.rows.map((row) => <Row key={row.key} row={row} under={group.record?.id} names={names} order={order} onOpen={onOpen}
                        checked={chosen.includes(row.key)} full={chosen.length >= MOST} busy={busy} onCheck={(on) => toggle([row.key], on)}>
                        {row.suggestion && <>
                          {kind === 'connect' && <SuggestInput options={known} value={labelOf(row.key)} maxLength={LABEL_MAX} className="h-8 w-44" placeholder={t('review.labelHint')}
                            aria-label={t('review.labelFor', { a: row.left.title, b: row.right.title })}
                            onValueChange={(label) => setLabels({ ...labels, [row.key]: label })} />}
                          {kind === 'connect' && <Button size="sm" variant="outline" className="h-8" disabled={busy} onClick={() => run('apply', [row.key])}>{t('review.save')}</Button>}
                          {kind === 'duplicate' && <Button size="sm" variant="outline" className="h-8" onClick={() => setPair(row.key)}>{t('review.compare')}</Button>}
                          <Button size="sm" variant="ghost" className="h-8" disabled={busy} onClick={() => run('dismiss', [row.key])}>{t('review.skip')}</Button>
                          <Button size="icon" variant="ghost" className="size-8" disabled={asking} aria-label={t('review.ask')} title={t('review.ask')} onClick={() => void ask(row.suggestion!)}><MessageSquare aria-hidden="true" /></Button>
                        </>}
                        {row.direct && <SavedLabel key={row.direct.label} direct={row.direct} row={row} options={known} />}
                      </Row>)}
                    </ul>
                  </section>
                );
              })}
        {size < shown.length && <Button className="m-3" variant="outline" onClick={() => setSize(size + PAGE)}>{t('review.more')} ({shown.length - size})</Button>}
      </div>}
      {(undo || (kind !== 'saved' && (!alone || !unread))) && (
        <footer className="flex flex-wrap items-center gap-2 border-t p-3 pr-20">
          {kind !== 'saved' && shown.length > 0 && <Button size="sm" variant="ghost" disabled={busy}
            onClick={() => chosen.length ? clear() : toggle(page.flatMap((group) => group.rows.map((row) => row.key)), true)}>{t(chosen.length ? 'review.clear' : 'review.choose')}</Button>}
          {undo && <Button size="sm" variant="ghost" disabled={busy} onClick={undo.run}><Undo2 aria-hidden="true" />{t('review.undoLast', { n: undo.n })}</Button>}
          {kind !== 'saved' && <span className="text-muted-foreground text-xs">{reader && t('review.scanned', { n: read ?? 0, all: reader.all })} {report.data?.truncated && t('review.partial')}</span>}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {chosen.length > 0 && kind === 'connect' && <SuggestInput options={known} value={shared} maxLength={LABEL_MAX} className="h-8 w-56" placeholder={t('review.labelAll', { n: chosen.length })}
              aria-label={t('review.labelAll', { n: chosen.length })}
              onValueChange={(label) => {
                setShared(label);
                setLabels({ ...labels, ...Object.fromEntries(chosen.map((key) => [key, label])) });
              }} />}
            {chosen.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => run('dismiss', chosen)}>{t('review.hide', { n: chosen.length })}</Button>}
            {kind === 'connect' && chosen.length > 0 && <Button size="sm" disabled={busy} onClick={() => run('apply', chosen)}>{t('review.apply', { n: chosen.length })}</Button>}
            {kind === 'connect' && !chosen.length && sure.length > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => setSelected(sure)}>{t('review.pickSure', { n: sure.length })}</Button>}
          </div>
        </footer>
      )}
    </section>
  );
}

const isSure = (item: Suggestion) => item.confidence === 'clear';

function RecordName({ end, names, order, onOpen }: { end: End; names: Map<string, string>; order: string[]; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  return (
    <button type="button" title={end.title} onClick={() => onOpen(end.id)} className="flex min-w-0 max-w-full items-center gap-1.5 rounded text-left hover:underline focus-visible:ring-2 focus-visible:ring-ring">
      <CollectionMark order={order} id={end.collectionId} className="size-3.5" />
      <span className="min-w-0 truncate font-medium">{end.title || t('records.untitled')}</span>
      <span className="hidden shrink-0 font-normal text-muted-foreground text-xs sm:inline">{names.get(end.collectionId)}</span>
    </button>
  );
}

function Row({ row, under, names, order, onOpen, checked, full, busy, onCheck, children }: {
  row: LinkRow; under?: string; names: Map<string, string>; order: string[]; onOpen: (id: string) => void;
  checked: boolean; full: boolean; busy: boolean; onCheck: (on: boolean) => void; children: ReactNode;
}) {
  const { t } = useI18n();
  const { left, right, suggestion } = row;
  const other = under ? (under === left.id ? right : left) : undefined;
  const Arrow = other === left ? ArrowLeft : ArrowRight;
  return (
    <li className="flex items-start gap-3 border-b px-3 py-2 text-sm last:border-b-0 lg:items-center">
      {suggestion && <Checkbox className="mt-1 lg:mt-0" checked={checked} disabled={busy || (full && !checked)}
        aria-label={[left.title, right.title].filter(Boolean).join(' · ') || t('records.untitled')} onCheckedChange={(on) => onCheck(on === true)} />}
      <div className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-2 lg:flex-row lg:items-center">
        <div className="flex min-w-0 items-center gap-2 lg:w-[38%] lg:shrink-0">
          {other ? <><Arrow aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" /><RecordName end={other} names={names} order={order} onOpen={onOpen} /></>
            : <><RecordName end={left} names={names} order={order} onOpen={onOpen} /><ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" /><RecordName end={right} names={names} order={order} onOpen={onOpen} /></>}
        </div>
        <p className="min-w-0 flex-1 text-muted-foreground text-xs">
          {suggestion && <Badge variant={isSure(suggestion) ? 'secondary' : 'outline'} className="mr-2">{t(`find.${suggestion.confidence}`)}</Badge>}
          {suggestion && suggestion.kind !== 'connect' && suggestion.label && <span className="mr-2 break-words text-foreground">{suggestion.label}</span>}
          {suggestion ? plainText(suggestion.reason) : row.type}
        </p>
        <div className="flex flex-wrap items-center gap-1 lg:shrink-0">{children}</div>
      </div>
    </li>
  );
}

/** The name of a saved link, renamed in place, and its removal. */
function SavedLabel({ direct, row, options }: { direct: { id: string; label: string }; row: LinkRow; options: readonly string[] }) {
  const { t, errorMessage } = useI18n();
  const invalidate = useInvalidateLinks();
  const [label, setLabel] = useState(direct.label);
  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
      await invalidate();
      return true;
    } catch (error) {
      toast.error(errorMessage(error));
      return false;
    }
  };
  const rename = async () => {
    if (label.trim() !== direct.label && !await attempt(() => relationshipApi.relabel(direct.id, label.trim()))) setLabel(direct.label);
  };
  const name = row.right.title || t('records.untitled');
  return <>
    <SuggestInput options={options} value={label} maxLength={LABEL_MAX} className="h-8 w-44" placeholder={t('review.labelHint')} aria-label={t('review.labelFor', { a: row.left.title, b: name })}
      onValueChange={setLabel} onBlur={() => void rename()} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
    <Button size="icon" variant="ghost" className="size-8" aria-label={t('relationships.remove', { name })} title={t('relationships.remove', { name })}
      onClick={async () => {
        if (await attempt(() => relationshipApi.remove(direct.id))) toast.success(t('relationships.removed', { name }), {
          action: { label: t('relationships.undo'), onClick: () => void attempt(() => relationshipApi.restore(direct.id)) },
        });
      }}><X aria-hidden="true" /></Button>
  </>;
}
