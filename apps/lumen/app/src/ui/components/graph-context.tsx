import { Loading } from './loading';
import { Markdown } from './markdown';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowUpRight, ChevronRight, Link2, Sparkles } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import { useRef, useState } from 'react';
import type { RelationshipFrame } from '../../data/relationship-history';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { GraphLayout, PlacedNode } from '../lib/graph-layout';
import { directLabel } from '../lib/graph-relationships';
import { plainValue } from '../lib/records';
import type { Collection, RecordData } from '../types';
import { CollectionIcon } from './collection-icon';
import { recordQuery } from './conversation-record';

interface PastRecord {
  collection: Pick<Collection, 'name' | 'kind' | 'fields' | 'id'>;
  data: RecordData;
  synthetic: boolean;
}

export function GraphContext({ initial, layout, collections, frame, close, returnFocus, onAccept }: {
  initial: PlacedNode;
  onAccept: (a:PlacedNode,b:PlacedNode)=>void;
  layout: GraphLayout;
  collections: Collection[];
  frame?: RelationshipFrame;
  close: () => void;
  returnFocus: () => void;
}) {
  const { t, language, errorMessage, collectionName, fieldLabel } = useI18n();
  const navigate = useNavigate();
  const [path, setPath] = useState([initial]);
  const node = path.at(-1)!;
  const title = useRef<HTMLHeadingElement>(null);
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
  const change = (next: PlacedNode[]) => {
    setPath(next);
    requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
  };
  const saved = layout.edges.flatMap(({ source, target, field }) => {
    if (source.id !== node.id && target.id !== node.id) return [];
    const other = source.id === node.id ? target : source;
    const state = frame?.edges.find((edge) => edge.source === source.id && edge.target === target.id && edge.field === field)?.state;
    const direct = directLabel(field);
    const owner = collections.find((value) => value.id === source.collectionId);
    const definition = owner?.fields.find((item) => item.key === field);
    const label = direct !== null ? direct || t('graph.directEdgeUnlabelled')
      : owner && definition && !frame ? fieldLabel(owner, definition) : field;
    return [{ other, label, outgoing: source.id === node.id, state }];
  });
  const suggested = layout.suggested.flatMap(({ source, target, words }) =>
    source.id === node.id || target.id === node.id
      ? [{ other: source.id === node.id ? target : source, label: t('graph.suggestedEdge', { words: words.join(', ') }) }]
      : []);
  const choose = (other: PlacedNode) => {
    const index = path.findIndex((item) => item.id === other.id);
    change(index === -1 ? [...path, other] : path.slice(0, index + 1));
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="max-h-[85dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:max-w-lg"
        onOpenAutoFocus={(event) => { event.preventDefault(); title.current?.focus({ preventScroll: true }); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus(); }}>
        <header className="min-w-0 border-b px-5 py-4 pr-12">
          <DialogDescription className="flex items-center gap-2">
            {path.length > 1 && <Button variant="ghost" size="icon" className="size-7" aria-label={t('chat.back')}
              onClick={() => change(path.slice(0, -1))}><ArrowLeft /></Button>}
            <CollectionIcon collection={schema} className="size-4 shrink-0" />
            <span className="truncate">{frame ? schema?.name ?? t('graph.details') : collection ? collectionName(collection) : t('graph.details')}</span>
            {record.data?.synthetic && <Badge variant="secondary">{t('data.synthetic')}</Badge>}
          </DialogDescription>
          <DialogTitle ref={title} tabIndex={-1} className="mt-2 line-clamp-2 break-words text-xl outline-none" aria-live="polite">
            {node.title || t('records.untitled')}
          </DialogTitle>
          {frame && <p className="mt-1 text-muted-foreground text-xs">{t('data.asOf')} {new Date(at!).toLocaleString(language)}</p>}
        </header>
        <div key={node.id} className="min-h-0 overflow-y-auto overscroll-contain p-5">
          {record.isPending && <Loading />}
          {record.error && <p role="alert" className="text-muted-foreground text-sm">{errorMessage(record.error)}</p>}
          <dl className="grid gap-3 text-sm empty:hidden [&:not(:empty)]:mb-5">
            {schema?.fields.slice(1).map((field) => {
              if (field.type === 'relation' || !record.data) return null;
              const value = plainValue(field, record.data.data[field.key], [t('app.yes'), t('app.no')]);
              return value ? (
                <div key={field.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3 [overflow-wrap:anywhere]">
                  <dt className="text-muted-foreground">{!frame && collection ? fieldLabel(collection, field) : field.label}</dt>
                  <dd className="min-w-0 overflow-x-auto">{field.type === 'longtext' ? <Markdown text={value} /> : <span className="whitespace-pre-wrap">{value}</span>}</dd>
                </div>
              ) : null;
            })}
          </dl>
          <h3 className="mb-2 font-medium text-muted-foreground text-xs">{saved.length + suggested.length
            ? t('graph.connections') : t('graph.noConnections')}</h3>
          {[...saved, ...suggested].map((item, index) => {
            const { other, label } = item;
            const Icon = 'outgoing' in item ? Link2 : Sparkles;
            return (
              <div key={index} className="flex items-center gap-2">
              <button type="button" onClick={() => choose(other)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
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
              {!frame && !('outgoing' in item) && (
                <Button size="sm" variant="outline" aria-label={t('relationships.save') + ' · ' + other.title}
                  onClick={() => onAccept(node,other)}>{t('relationships.save')}</Button>
              )}
              </div>
            );
          })}
        </div>
        {!frame && current.data && <footer className="flex justify-end border-t px-5 py-3">
          <Button variant="outline" size="sm" onClick={() => void navigate({
            to: '/c/$collectionId', params: { collectionId: node.collectionId }, search: { record: node.id },
          })}>{t('graph.openData')}<ArrowUpRight /></Button>
        </footer>}
      </DialogContent>
    </Dialog>
  );
}
