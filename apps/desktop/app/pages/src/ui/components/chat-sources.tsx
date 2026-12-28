import { EyeOff, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Fragment } from 'react';
import type { ChatLeftOut, ChatTurn } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { useShareWords } from '../lib/share-words';
import { useShowOnGraph } from '../lib/show-on-graph';
import type { Citation } from './markdown';
import { type CitedSource, SourceCard } from './source-card';

/** The records an answer cites, with the numbers used in its text. The words it relied on show on hover and focus. */
export function SourceList({ sources, from, citation, mapped, onOpen, onLeave }: {
  sources: CitedSource[];
  /** So many already stand as cards below the answer. */
  from: number;
  citation: (index: number) => Citation | undefined;
  /** The map under the answer already leads to the graph. */
  mapped: boolean;
  onOpen: (source: CitedSource) => void;
  onLeave: () => void;
}) {
  const { t } = useI18n();
  const showOnGraph = useShowOnGraph();
  return (
    <>
      {sources.length > from && <ol aria-label={t('chat.sources')}>
        {sources.map((source, index) => index >= from && (
          <li key={source.id}><SourceCard source={source} number={index + 1} item={citation(index + 1)} onOpen={onOpen} /></li>
        ))}
      </ol>}
      {!mapped && <Button type="button" size="sm" variant="ghost" className="justify-self-start font-normal text-xs" onClick={() => { onLeave(); void showOnGraph(sources); }}>
        <Waypoints aria-hidden="true" />{t('graph.showIn')}
      </Button>}
    </>
  );
}

/** The first sources of an answer as cards right below it. The rest are in the list that its row opens. */
export function SourceCards({ sources, citation, onOpen }: { sources: CitedSource[]; citation: (index: number) => Citation | undefined; onOpen: (source: CitedSource) => void }) {
  const { t } = useI18n();
  if (!sources.length) return null;
  return (
    <ul className="source-cards" aria-label={t('chat.sources')}>
      {sources.map((source, index) => <li key={source.id}><SourceCard whole source={source} number={index + 1} item={citation(index + 1)} onOpen={onOpen} /></li>)}
    </ul>
  );
}

/** Whose records the question kept out of the request, and the closest of them, as Lumen counted them. No model writes this. */
export function LeftOut({ value, onOpen }: { value: ChatLeftOut; onOpen: (source: AskSource) => void }) {
  const { t } = useI18n();
  const names = (list: ChatLeftOut['records']) => list.map((record, index) => (
    <Fragment key={record.id}>
      {index > 0 && ', '}
      <button type="button" onClick={() => onOpen({ ...record, linked: false })}>{record.title || t('records.untitled')}</button>
    </Fragment>
  ));
  return (
    <p className="chat-left-out" title={t('chat.leftOutHint')}>
      <EyeOff aria-hidden="true" />
      <span>{t('chat.leftOut')} {names(value.organizations)}.{value.records.length > 0 && <> {t('chat.leftOutClosest')} {names(value.records)}.</>}</span>
    </p>
  );
}

/** Sources that hold only the beginning of a long file, and how much of it that is. */
export function CutFiles({ files, onOpen }: { files: NonNullable<ChatTurn['cut']>; onOpen: (source: AskSource) => void }) {
  const { t } = useI18n();
  const words = useShareWords();
  return (
    <p className="chat-left-out">
      <EyeOff aria-hidden="true" />
      <span>{t('chat.cutFiles')} {files.map(({ share, ...record }, index) => (
        <Fragment key={record.id}>
          {index > 0 && ', '}
          <button type="button" onClick={() => onOpen({ ...record, linked: false })}>{record.title || t('records.untitled')}</button> ({words(share)})
        </Fragment>
      ))}.</span>
    </p>
  );
}

/** How many of the records that were read miss some of their facts in the request. */
export function FactsLeftOut({ count }: { count: number }) {
  const { t, language } = useI18n();
  return (
    <p className="chat-left-out" title={t('chat.leftOutFactsHint')}>
      <EyeOff aria-hidden="true" />
      <span>{count === 1 ? t('chat.leftOutFact') : t('chat.leftOutFacts', { n: new Intl.NumberFormat(language).format(count) })}</span>
    </p>
  );
}
