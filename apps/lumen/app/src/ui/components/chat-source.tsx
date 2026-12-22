import { Loading } from './loading';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@tuturuuu/ui/sheet';
import { Link } from '@tanstack/react-router';
import { useRef } from 'react';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { plainValue } from '../lib/records';
import { collectionsQuery } from '../queries';
import { CollectionIcon } from './collection-icon';
import { recordQuery } from './conversation-record';
import { Markdown } from './markdown';

const touchScreen = () => window.matchMedia('(hover: none), (max-width: 639px)').matches;

/** A cited record in full: beside the thread, or from the bottom edge on a touch screen. */
export function ChatSource({ source, close }: { source?: AskSource; close: () => void }) {
  const { t, collectionName, fieldLabel, errorMessage } = useI18n();
  const collections = useQuery(collectionsQuery);
  const shown = useRef<{ source: AskSource; touch: boolean } | undefined>(undefined);
  const opener = useRef<HTMLElement | null>(null);
  // The last source stays in place while the sheet slides away.
  if (source && shown.current?.source !== source) shown.current = { source, touch: touchScreen() };
  const item = shown.current?.source;
  const touch = shown.current?.touch;
  const collection = collections.data?.find((entry) => entry.id === item?.collectionId);
  const record = useQuery({ ...recordQuery(item?.id ?? ''), enabled: Boolean(source) });
  return (
    <Sheet open={Boolean(source)} onOpenChange={(open) => !open && close()}>
      <SheetContent side={touch ? 'bottom' : 'right'}
        className={touch ? 'max-h-[80dvh] gap-0 rounded-t-2xl p-0' : 'flex w-full flex-col gap-0 p-0 sm:max-w-lg'}
        onOpenAutoFocus={() => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener.current?.focus({ preventScroll: true });
        }}>
        <SheetHeader className="max-h-[35dvh] overflow-y-auto border-b p-4 pr-12 [overflow-wrap:anywhere]">
          <SheetTitle>{item?.title || t('records.untitled')}</SheetTitle>
          <SheetDescription className="flex items-center gap-1.5">
            <CollectionIcon collection={collection} className="size-4 shrink-0" />
            {collection ? collectionName(collection) : t('chat.source')}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 [overflow-wrap:anywhere]">
          {record.error && <p role="alert" className="text-destructive">{errorMessage(record.error)}</p>}
          {record.isPending && <Loading />}
          {collection && record.data && (
            <dl className="space-y-3">
              {collection.fields.map((field) => {
                const value = plainValue(field, record.data!.data[field.key], [t('app.yes'), t('app.no')]);
                return value && <div key={field.key} className="space-y-1">
                  <dt className="text-muted-foreground text-xs font-semibold">{fieldLabel(collection, field)}</dt>
                  <dd>{field.type === 'longtext' ? <Markdown text={value} /> : value}</dd>
                </div>;
              })}
            </dl>
          )}
        </div>
        {item && (
          <div className="border-t p-3">
            <Button asChild variant="outline" size="sm">
              <Link to="/c/$collectionId" params={{ collectionId: item.collectionId }} search={{ record: item.id }}>
                <ArrowUpRight aria-hidden="true" />{t('chat.openRecord')}
              </Link>
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
