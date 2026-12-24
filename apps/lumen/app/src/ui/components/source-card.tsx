import { useQuery } from '@tanstack/react-query';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useMemo } from 'react';
import type { AskSource } from '../../generate/ask-context';
import { documentOf, passageText } from '../../retrieval/document';
import { useI18n } from '../i18n';
import { spotIn } from '../lib/cited-spot';
import { fileMark } from '../lib/file-mark';
import { fileNameOf } from '../lib/record-file';
import { nameParts } from '../lib/short-name';
import { collectionsQuery } from '../queries';
import type { Collection, StoredRecord } from '../types';
import { CollectionIcon } from './collection-icon';
import { recordQuery } from './conversation-record';
import type { Citation } from './markdown';
import './source-card.css';

/** A source as an answer opens it, with what the answer says from it. */
export type CitedSource = AskSource & { said?: string };

/** Where in the record that is, in its words of now. What the model was given goes first, as long as it still stands there. */
export function useSpot(source: CitedSource, record?: StoredRecord, collection?: Collection): string | undefined {
  return useMemo(() => {
    if (!source.said || !record || !collection) return undefined;
    const given = source.passage && passageText(record, collection, source.passage);
    return (given && spotIn(given, source.said)) || spotIn(documentOf(record, collection).text, source.said);
  }, [source.said, source.passage, record, collection]);
}

/** Names often differ only at their end, so a long one is shortened in the middle. */
function SourceName({ title }: { title: string }) {
  const [start, end] = nameParts(title);
  return end === undefined ? <span className="truncate">{title}</span>
    : <span className="flex min-w-0"><span className="truncate">{start}</span><span className="shrink-0 whitespace-pre">{end}</span></span>;
}

/** One cited record: what kind it is, its name, and the words in it that fit the answer. It opens at that place. */
export function SourceCard({ source, number, item, whole = false, onOpen }: { source: CitedSource; number: number; item?: Citation; /** Its name may take two lines. */ whole?: boolean; onOpen: (source: CitedSource) => void }) {
  const { t, collectionName } = useI18n();
  const collection = useQuery(collectionsQuery).data?.find(({ id }) => id === source.collectionId);
  const record = useQuery({ ...recordQuery(source.id), staleTime: 30_000, retry: false }).data;
  const spot = useSpot(source, record, collection);
  const file = collection && record && fileNameOf(collection, record);
  const { Icon, kind } = file ? fileMark(file) : {};
  return (
    <Tooltip delayDuration={350}>
      <TooltipTrigger type="button" className="source-card" aria-label={item?.label} onClick={() => onOpen(source)}
        onFocus={(event) => {
          // Focus handed back after a pointer closed the source should not open the preview again.
          if (!event.currentTarget.matches(':focus-visible')) event.preventDefault();
        }}>
        <span className="source-card-mark">{Icon ? <Icon aria-hidden="true" /> : <CollectionIcon collection={item?.collection ?? collection} />}</span>
        <span className="source-card-words">
          <span className="source-card-name">{whole ? source.title || t('records.untitled') : <SourceName title={source.title || t('records.untitled')} />}</span>
          <span className="source-card-room"><span className="source-card-spot"><span>{kind ?? (collection ? collectionName(collection) : t('chat.source'))}</span>{spot && <span className="truncate">{spot}</span>}</span></span>
        </span>
        <span className="chat-source-number">{number}</span>
      </TooltipTrigger>
      {item?.preview && <TooltipContent side="top" className="chat-preview-surface" collisionPadding={12} sideOffset={6}>{item.preview}</TooltipContent>}
    </Tooltip>
  );
}
