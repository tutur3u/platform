import { Loading } from './loading';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Link } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { makeRoom, usePlace } from '../large-chat';
import { fileNameOf } from '../lib/record-file';
import { type OpenedAt, placeIn } from '../lib/source-place';
import { collectionsQuery } from '../queries';
import type { LinkedRecord } from '../types';
import { CollectionIcon } from './collection-icon';
import { markSpot } from '../lib/mark-spot';
import { recordQuery } from './conversation-record';
import { type CitedSource, useSpot } from './source-card';
import { FieldValue } from './field-value';
import { RecordFile } from './files/record-file';
import { FrameButtons, FrameDescription, FrameTitle, OVER_TITLE, RecordFrame } from './record-frame';
import { RecordView } from './record-view';

/** Every filled field of a record as it is now, for the window of a talk, which stays in sight while it listens. The file behind it comes first, opened where it was cited. */
export function RecordFields({ item, enabled = true }: { item: Pick<AskSource, 'id' | 'collectionId' | 'passage'>; enabled?: boolean }) {
  const { fieldLabel, errorMessage } = useI18n();
  const collection = useQuery(collectionsQuery).data?.find((entry) => entry.id === item.collectionId);
  const record = useQuery({ ...recordQuery(item.id), enabled });
  const file = collection && record.data && fileNameOf(collection, record.data);
  const place = useMemo(() => collection && record.data && placeIn(record.data, collection, { record: item.id, passage: item.passage }), [collection, record.data, item]);
  const words = collection?.fields.find((field) => field.key === 'text');
  return (
    <>
      {record.error && <p role="alert" className="text-destructive">{errorMessage(record.error)}</p>}
      {record.isPending && <Loading />}
      {file && words && (
        <div className="mb-4">
          <RecordFile key={item.id} place={place} record={item.id} name={file} text={String(record.data!.data.text ?? '')} writing={false}>
            <FieldValue collection={collection} field={words} value={record.data!.data.text} record={record.data} />
          </RecordFile>
        </div>
      )}
      {collection && record.data && (
        <dl className="space-y-3">
          {collection.fields.map((field) => {
            const value = record.data!.data[field.key];
            if (file && field === words) return null;
            return (field.type === 'boolean' || (value ?? '') !== '') && <div key={field.key} className="space-y-1">
              <dt className="text-muted-foreground text-xs font-semibold">{fieldLabel(collection, field)}</dt>
              <dd><FieldValue collection={collection} field={field} value={value} record={record.data} /></dd>
            </div>;
          })}
        </dl>
      )}
    </>
  );
}

/** A cited record in full, in front of the chat and as large as records open everywhere. */
export function ChatSource({ source, close }: { source?: CitedSource; close: () => void }) {
  const place = usePlace();
  const shown = useRef<CitedSource>(undefined);
  const left = useRef(false);
  const at = useRef(place);
  // The last source stays in place while the record slides away.
  if (source) shown.current = source;
  const item = shown.current;
  const leave = () => { left.current = true; close(); };
  // A link in the record led to another page, which must not stay covered.
  useEffect(() => {
    if (at.current === place) return;
    at.current = place;
    if (source) leave();
  }, [place]);
  useEffect(() => { if (source) left.current = false; }, [source]);
  return (
    <RecordFrame over open={Boolean(source)} onClose={close} onClosed={(opener) => {
      // The record on the page gets the focus, also when it was there already.
      const next = left.current ? document.querySelector<HTMLElement>('[data-record-frame]') : opener;
      next?.focus({ preventScroll: true });
    }}>
      {/* The chat stays open beside the record it leads to, small. */}
      {item && <Cited key={item.id} source={item} follow={() => { leave(); makeRoom(); }} />}
    </RecordFrame>
  );
}

function Cited({ source, follow }: { source: CitedSource; follow: () => void }) {
  const { t, collectionName, errorMessage } = useI18n();
  const [path, setPath] = useState<LinkedRecord[]>([source]);
  const node = path.at(-1)!;
  const collection = useQuery(collectionsQuery).data?.find((entry) => entry.id === node.collectionId);
  const record = useQuery({ ...recordQuery(node.id), retry: false });
  const open = (next: LinkedRecord) => {
    const index = path.findIndex((item) => item.id === next.id);
    setPath(index === -1 ? [...path, next] : path.slice(0, index + 1));
  };
  const back = path.length > 1 && <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={t('record.back', { name: path.at(-2)!.title || t('records.untitled') })}
    onClick={() => setPath(path.slice(0, -1))}><ArrowLeft aria-hidden="true" /></Button>;
  const spot = useSpot(source, node.id === source.id ? record.data : undefined, collection);
  // Only the cited record has a place to open at, not one that it leads to.
  const place: OpenedAt = { record: source.id, passage: source.passage, line: spot };
  // A file marks what was cited where it is drawn, and moves there itself.
  const inFile = Boolean(record.data && collection && fileNameOf(collection, record.data));
  const quote = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = quote.current?.closest<HTMLElement>('[data-record-scroll]');
    return root && spot && !inFile ? markSpot(root, spot) : undefined;
  }, [spot, inFile]);
  if (record.data && collection) return (
    <RecordView key={node.id} record={record.data} collection={collection} back={back} onOpen={open} opened={place}
      notes={spot && <div ref={quote} className="cited-spot"><p>{t('spot.title')}</p><blockquote>{spot}</blockquote></div>} footer={
      <Button asChild variant="outline" size="sm">
        <Link to="/c/$collectionId" params={{ collectionId: node.collectionId }} search={{ record: node.id }} state={{ place }} onClick={follow}>
          {t('chat.openRecord')}<ArrowUpRight aria-hidden="true" />
        </Link>
      </Button>} />
  );
  return <>
    <header className="shrink-0 space-y-2 border-b px-5 py-4">
      <div className="flex min-h-8 items-center gap-1">
        <div className={`mr-auto min-w-0 ${OVER_TITLE}`}><FrameDescription>
          {back}<CollectionIcon collection={collection} className="size-4 shrink-0" />
          <span className="truncate">{collection ? collectionName(collection) : t('chat.source')}</span>
        </FrameDescription></div>
        <FrameButtons />
      </div>
      <div className="mx-auto max-w-[48rem]"><FrameTitle>{node.title || t('records.untitled')}</FrameTitle></div>
    </header>
    <div data-record-scroll="" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5"><div className="mx-auto max-w-[48rem]">
      {record.isPending && <Loading />}
      {record.error && <p role="alert" className="text-muted-foreground text-sm">{errorMessage(record.error)}</p>}
    </div></div>
  </>;
}
