import { Loading } from './loading';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowUpRight, ChevronRight, Link2, Sparkles } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import type { RelationshipFrame } from '../../data/relationship-history';
import { api } from '../api';
import { useI18n } from '../i18n';
import { Input } from '@tuturuuu/ui/input';
import type { GraphContent, GraphNode } from '../lib/graph-layout';
import { directLabel } from '../lib/graph-relationships';
import { useIncomingLabel } from '../learning-api';
import { useKept } from '../lib/same-place';
import type { Collection, LinkedRecord, RecordData } from '../types';
import { DateText } from './date-text';
import { FieldValue } from './field-value';
import { CollectionIcon } from './collection-icon';
import { recordQuery } from './conversation-record';
import { FrameButtons, FrameDescription, FrameTitle, OVER_TITLE, RecordFrame } from './record-frame';
import { RecordView } from './record-view';

interface PastRecord {
  collection: Pick<Collection, 'name' | 'kind' | 'fields' | 'id'>;
  data: RecordData;
  synthetic: boolean;
}

/** One record of the graph over it or beside it, or as it was at an earlier time. */
export function GraphContext({ initial, layout, collections, frame, close, returnFocus, onAccept, onFocus }: {
  initial: GraphNode;
  onAccept: (a: GraphNode, b: GraphNode, label: string) => void;
  /** Closes the details and fades everything but this record and what it links to. */
  onFocus?: (node: GraphNode) => void;
  layout: GraphContent;
  collections: Collection[];
  frame?: RelationshipFrame;
  close: () => void;
  returnFocus: () => void;
}) {
  const { t, errorMessage, collectionName, fieldLabel } = useI18n();
  const incomingLabel = useIncomingLabel();
  const navigate = useNavigate();
  const [path, setPath] = useState<LinkedRecord[]>([initial]);
  const node = path.at(-1)!;
  useKept('graph', frame ? undefined : node.id);
  const collection = collections.find((entry) => entry.id === node.collectionId);
  const current = useQuery({ ...recordQuery(node.id), enabled: !frame, retry: false });
  const at = frame?.baseline?.ids.includes(node.id) ? frame.baseline.at : frame?.at;
  const past = useQuery({
    queryKey: ['graph-record', node.id, at],
    queryFn: () => api<PastRecord>(`/api/records/${encodeURIComponent(node.id)}/history/at?at=${at}`),
    enabled: Boolean(frame), retry: false,
  });
  const record = frame ? past : current;
  const schema = frame ? past.data?.collection : collection;
  const change = (next: LinkedRecord[]) => setPath(next);
  const saved = layout.edges.flatMap(({ source, target, field }) => {
    if (source.id !== node.id && target.id !== node.id) return [];
    const other = source.id === node.id ? target : source;
    const state = frame?.edges.find((edge) => edge.source === source.id && edge.target === target.id && edge.field === field)?.state;
    const direct = directLabel(field);
    const owner = collections.find((value) => value.id === source.collectionId);
    const definition = owner?.fields.find((item) => item.key === field);
    const label = direct !== null ? (source.id === node.id ? direct : incomingLabel(direct).replace(/^← /, '')) || t('graph.directEdgeUnlabelled')
      : owner && definition && !frame ? fieldLabel(owner, definition) : field;
    return [{ other, label, outgoing: source.id === node.id, state }];
  });
  const suggested = layout.suggested.flatMap(({ source, target, words, label: proposed }) =>
    source.id === node.id || target.id === node.id
      ? [{ other: source.id === node.id ? target : source, label: t('graph.suggestedEdge', { words: words.join(', ') }), proposed }]
      : []);
  const choose = (other: LinkedRecord) => {
    const index = path.findIndex((item) => item.id === other.id);
    change(index === -1 ? [...path, other] : path.slice(0, index + 1));
  };
  const listed = layout.nodes.find((item) => item.id === node.id);
  const back = path.length > 1 && <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={t('record.back', { name: path.at(-2)!.title || t('records.untitled') })}
    onClick={() => change(path.slice(0, -1))}><ArrowLeft /></Button>;
  const links = (items: (typeof saved[number] | typeof suggested[number])[]) => items.map((item, index) => {
    const { other, label } = item;
    const Icon = 'outgoing' in item ? Link2 : Sparkles;
    return (
      <div key={index} className="-mx-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => choose(other)}
          className="flex min-w-48 flex-1 items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-muted">
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-sm">{other.title || t('records.untitled')}</span>
            <span className="block break-words text-muted-foreground text-xs">
              {'state' in item && item.state === 'removed' && t('history.removedLink')}
              {'state' in item && item.state === 'added' && t('history.addedLink')}
              {'outgoing' in item && (item.outgoing ? ' → ' : ' ← ')}{label}
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
        {!frame && !('outgoing' in item) && listed && (
          <Accept proposed={item.proposed} name={other.title} onAccept={(label) => onAccept(listed, other, label)} />
        )}
      </div>
    );
  });
  const focus = onFocus && listed && <Button variant="ghost" size="sm" title={t('graph.focusStep')} onClick={() => onFocus(listed)}>{t('graph.focus')}</Button>;
  return (
    <RecordFrame dock onClose={close} onClosed={returnFocus}>
      {!frame && current.data && collection ? (
        <RecordView key={node.id} record={current.data} collection={collection} back={back} onOpen={choose}
          suggestions={suggested.length > 0 && <div>{links(suggested)}</div>}
          footer={<>{focus}<Button variant="outline" size="sm" onClick={() => void navigate({
            to: '/c/$collectionId', params: { collectionId: node.collectionId }, search: { record: node.id },
          })}>{t('graph.openData')}<ArrowUpRight /></Button></>} />
      ) : <>
        <header className="shrink-0 space-y-2 border-b px-5 py-4">
          <div className="flex min-h-8 items-center gap-1">
            <div className={`mr-auto min-w-0 ${OVER_TITLE}`}><FrameDescription>
              {back}<CollectionIcon collection={schema} className="size-4 shrink-0" />
              <span className="truncate">{frame ? schema?.name ?? t('graph.details') : collection ? collectionName(collection) : t('graph.details')}</span>
              {record.data?.synthetic && <Badge variant="secondary">{t('data.synthetic')}</Badge>}
            </FrameDescription></div>
            <FrameButtons />
          </div>
          <div className="mx-auto max-w-[48rem]"><FrameTitle>{node.title || t('records.untitled')}</FrameTitle></div>
          {frame && <p className="mx-auto max-w-[48rem] text-muted-foreground text-xs">{t('data.asOf')} <DateText value={at!} clock="minutes" /></p>}
        </header>
        <div key={node.id} data-record-scroll="" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5"><div className="mx-auto max-w-[48rem]">
          {record.isPending && <Loading />}
          {record.error && <p role="alert" className="text-muted-foreground text-sm">{errorMessage(record.error)}</p>}
          <dl className="space-y-3 text-sm empty:hidden [&:not(:empty)]:mb-5">
            {schema?.fields.slice(1).map((field) => {
              if (field.type === 'relation' || !record.data) return null;
              const value = record.data.data[field.key];
              return field.type === 'boolean' || (value ?? '') !== '' ? (
                <div key={field.key} className={`[overflow-wrap:anywhere] ${field.type === 'longtext' ? 'space-y-1.5' : 'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3'}`}>
                  <dt className="text-muted-foreground">{!frame && collection ? fieldLabel(collection, field) : field.label}</dt>
                  <dd className={field.type === 'longtext' ? 'min-w-0' : 'min-w-0 whitespace-pre-wrap'}><FieldValue collection={collection} field={field} value={value} /></dd>
                </div>
              ) : null;
            })}
          </dl>
          <h3 className="mb-2 font-semibold text-sm">{saved.length + suggested.length ? t('graph.connections') : t('graph.noConnections')}</h3>
          {links([...saved, ...suggested])}
        </div></div>
        {focus && <footer className="flex shrink-0 justify-end gap-2 border-t px-5 py-3">{focus}</footer>}
      </>}
    </RecordFrame>
  );
}

/** Saves a suggestion after a look at the name the link will get. */
function Accept({ proposed, name, onAccept }: { proposed: string; name: string; onAccept: (label: string) => void }) {
  const { t } = useI18n();
  const [label, setLabel] = useState(proposed);
  return (
    <form className="flex shrink-0 items-center gap-1" onSubmit={(event) => { event.preventDefault(); onAccept(label.trim()); }}>
      <Input value={label} maxLength={60} className="h-8 w-28" placeholder={t('review.labelHint')} aria-label={t('relationships.label')} onChange={(event) => setLabel(event.target.value)} />
      <Button type="submit" size="sm" variant="outline" aria-label={`${t('relationships.save')} · ${name}`}>{t('relationships.save')}</Button>
    </form>
  );
}
