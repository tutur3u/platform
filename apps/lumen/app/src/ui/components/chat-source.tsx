import { Loading } from './loading';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@tuturuuu/ui/sheet';
import { Link } from '@tanstack/react-router';
import { useRef } from 'react';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { makeRoom } from '../large-chat';
import { collectionsQuery } from '../queries';
import { CollectionIcon } from './collection-icon';
import { recordQuery } from './conversation-record';
import { FieldValue } from './field-value';

const touchScreen = () => window.matchMedia('(hover: none), (max-width: 639px)').matches;

/** Every filled field of a record as it is now. */
export function RecordFields({ item, enabled = true }: { item: Pick<AskSource, 'id' | 'collectionId'>; enabled?: boolean }) {
  const { fieldLabel, errorMessage } = useI18n();
  const collection = useQuery(collectionsQuery).data?.find((entry) => entry.id === item.collectionId);
  const record = useQuery({ ...recordQuery(item.id), enabled });
  return (
    <>
      {record.error && <p role="alert" className="text-destructive">{errorMessage(record.error)}</p>}
      {record.isPending && <Loading />}
      {collection && record.data && (
        <dl className="space-y-3">
          {collection.fields.map((field) => {
            const value = record.data!.data[field.key];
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

/** A cited record in full: beside the thread, or from the bottom edge on a touch screen. */
export function ChatSource({ source, close }: { source?: AskSource; close: () => void }) {
  const { t, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery);
  const shown = useRef<{ source: AskSource; touch: boolean } | undefined>(undefined);
  const opener = useRef<HTMLElement | null>(null);
  // The chat stays open beside the record, small and without the sheet. The record gets the focus, also when it was there already.
  const follow = () => { opener.current = null; close(); makeRoom(); };
  // The last source stays in place while the sheet slides away.
  if (source && shown.current?.source !== source) shown.current = { source, touch: touchScreen() };
  const item = shown.current?.source;
  const touch = shown.current?.touch;
  const collection = collections.data?.find((entry) => entry.id === item?.collectionId);
  return (
    <Sheet open={Boolean(source)} onOpenChange={(open) => !open && close()}>
      <SheetContent side={touch ? 'bottom' : 'right'}
        className={touch ? 'max-h-[80dvh] gap-0 rounded-t-2xl p-0' : 'flex w-full flex-col gap-0 p-0 sm:max-w-lg'}
        onOpenAutoFocus={() => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          (opener.current ?? document.querySelector<HTMLElement>('[data-record-frame]'))?.focus({ preventScroll: true });
        }}>
        <SheetHeader className="max-h-[35dvh] overflow-y-auto border-b p-4 pr-12 [overflow-wrap:anywhere]">
          <SheetTitle>{item?.title || t('records.untitled')}</SheetTitle>
          <SheetDescription className="flex items-center gap-1.5">
            <CollectionIcon collection={collection} className="size-4 shrink-0" />
            {collection ? collectionName(collection) : t('chat.source')}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 [overflow-wrap:anywhere]">
          {item && <RecordFields item={item} enabled={Boolean(source)} />}
        </div>
        {item && (
          <div className="border-t p-3">
            <Button asChild variant="outline" size="sm">
              <Link to="/c/$collectionId" params={{ collectionId: item.collectionId }} search={{ record: item.id }} onClick={follow}>
                <ArrowUpRight aria-hidden="true" />{t('chat.openRecord')}
              </Link>
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
