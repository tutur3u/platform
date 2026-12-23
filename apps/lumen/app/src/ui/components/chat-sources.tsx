import { EyeOff, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { Fragment } from 'react';
import type { ChatLeftOut, ChatTurn } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { nameParts } from '../lib/short-name';
import { useShareWords } from '../lib/share-words';
import { useShowOnGraph } from '../lib/show-on-graph';
import { CollectionIcon } from './collection-icon';
import type { Citation } from './markdown';

/** Every record an answer cites, with the numbers used in its text. The words it relied on show on hover and focus. */
export function SourceList({ sources, citation, mapped, onOpen, onLeave }: {
  sources: AskSource[];
  citation: (index: number) => Citation | undefined;
  /** The map under the answer already leads to the graph. */
  mapped: boolean;
  onOpen: (source: AskSource) => void;
  onLeave: () => void;
}) {
  const { t } = useI18n();
  const showOnGraph = useShowOnGraph();
  return (
    <>
      <ol aria-label={t('chat.sources')}>
        {sources.map((source, index) => (
          <li key={source.id}><SourceChip source={source} number={index + 1} item={citation(index + 1)} onOpen={onOpen} /></li>
        ))}
      </ol>
      {!mapped && <Button type="button" size="sm" variant="ghost" className="justify-self-start font-normal text-xs" onClick={() => { onLeave(); void showOnGraph(sources); }}>
        <Waypoints aria-hidden="true" />{t('graph.showIn')}
      </Button>}
    </>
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

/** Names often differ only at their end, so a long one is shortened in the middle. */
function SourceName({ title }: { title: string }) {
  const [start, end] = nameParts(title);
  return end === undefined ? <span className="truncate">{title}</span>
    : <span className="flex min-w-0"><span className="truncate">{start}</span><span className="shrink-0 whitespace-pre">{end}</span></span>;
}

function SourceChip({ source, number, item, onOpen }: { source: AskSource; number: number; item?: Citation; onOpen: (source: AskSource) => void }) {
  const { t } = useI18n();
  return (
    <Tooltip delayDuration={180}>
      <TooltipTrigger type="button" className="chat-source" aria-label={item?.label} onClick={() => onOpen(source)}
        onFocus={(event) => {
          // Focus handed back after a pointer closed the source should not open the preview again.
          if (!event.currentTarget.matches(':focus-visible')) event.preventDefault();
        }}>
        <span className="chat-source-number">{number}</span>
        <CollectionIcon collection={item?.collection} />
        <SourceName title={source.title || t('records.untitled')} />
      </TooltipTrigger>
      {item?.preview && <TooltipContent side="right" className="chat-preview-surface" collisionPadding={12} sideOffset={6}>{item.preview}</TooltipContent>}
    </Tooltip>
  );
}
