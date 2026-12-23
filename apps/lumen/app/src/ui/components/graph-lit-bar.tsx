import { Crosshair, Eye, PanelRightOpen, Sparkles, Undo2, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useRef } from 'react';
import type { GraphAsk } from '../graph-ask';
import { useI18n } from '../i18n';
import { CollectionMark } from './collection-mark';
import { tip } from './graph-row';

/** What an answer lit up on the map, what of it is not drawn, and the way back. */
export function GraphLitBar({ ask, lit, order, widened, waiting, onGo, onShow, onOpen, onBack, onClose }: {
  ask: GraphAsk;
  /** The ids that are drawn. */
  lit: ReadonlySet<string>;
  order: string[];
  /** Nothing hides a record any more, so what is still missing cannot be drawn. */
  widened: boolean;
  /** The records are being read. */
  waiting: boolean;
  /** Goes to the records, which were lit up without moving the map. */
  onGo?: () => void;
  onShow: () => void;
  onOpen?: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const bar = useRef<HTMLDivElement>(null);
  // The button that asked for this went away with the chat.
  useEffect(() => { if (ask.alone) bar.current?.focus({ preventScroll: true }); }, [ask]);
  const total = ask.sources.length;
  const missing = total - lit.size;
  const [only] = ask.sources;
  const name = only?.title || t('records.untitled');
  const words = ask.one ? (missing ? t('graph.litNotOne', { name }) : name)
    : !lit.size ? t('graph.litNone', { n: total })
      : missing ? t('graph.litSome', { n: lit.size, total }) : total === 1 ? t('graph.litOne') : t('graph.lit', { n: total });
  const more = missing > 0 && !waiting;
  return (
    <div ref={bar} tabIndex={-1} role="group" aria-label={t('graph.litGroup')} data-slot="floating-bar" data-graph-lit={lit.size}
      className="flex min-w-0 flex-wrap items-center gap-(--bar-gap) rounded-(--radius-bar) bg-background p-(--bar-padding) text-sm shadow-elevation-2 outline-none ring-1 ring-border">
      <span role="status" className="flex min-w-0 items-center gap-1.5 px-1.5" title={ask.one ? name : undefined}>
        {ask.one && only ? <CollectionMark order={order} id={only.collectionId} /> : <Sparkles aria-hidden="true" className="size-4 shrink-0 text-primary" />}
        <span className={ask.one && !missing ? 'max-w-56 truncate font-medium' : ''}>{words}{more && widened && ` · ${t(missing === 1 ? 'graph.litGoneOne' : 'graph.litGone', { n: missing })}`}</span>
      </span>
      {more && !widened && <Button type="button" size="sm" className="h-8 gap-1.5" onClick={onShow}><Eye aria-hidden="true" />{t(missing === 1 ? 'graph.litShowOne' : 'graph.litShow', { n: missing })}</Button>}
      {onGo && lit.size > 0 && <Button type="button" size="sm" variant="secondary" className="h-8 gap-1.5" onClick={onGo}><Crosshair aria-hidden="true" />{t('graph.litGo')}</Button>}
      {onOpen && <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label={t('graph.openDetails')} {...tip(t('graph.openDetails'))} onClick={onOpen}><PanelRightOpen aria-hidden="true" /></Button>}
      <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5" onClick={onBack}><Undo2 aria-hidden="true" />{t('graph.back')}</Button>
      <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label={t('graph.litEnd')} {...tip(t('graph.litEnd'))} onClick={onClose}><X aria-hidden="true" /></Button>
    </div>
  );
}
