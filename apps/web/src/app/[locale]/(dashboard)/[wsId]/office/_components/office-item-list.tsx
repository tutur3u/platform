import { FileSpreadsheet, Plus, Presentation } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import {
  OFFICE_KIND_SEGMENT,
  type OfficeEditorKind,
} from '@tuturuuu/ui/office/lib/office-content';
import { listOfficeKindItems } from '../_lib/office-server';

const ICONS = { slides: Presentation, sheet: FileSpreadsheet } as const;

/** Readable items of one kind, newest pages reached through `cursor`. */
export async function OfficeItemList({
  wsId,
  kind,
  cursor,
}: {
  readonly wsId: string;
  readonly kind: OfficeEditorKind;
  readonly cursor: string | undefined;
}) {
  const [t, format, { items, nextCursor }] = await Promise.all([
    getTranslations(`office-workspace.${kind}`),
    getFormatter(),
    listOfficeKindItems(wsId, kind, cursor),
  ]);
  const base = `/${wsId}/office/${OFFICE_KIND_SEGMENT[kind]}`;
  const Icon = ICONS[kind];
  const newButton = (
    <Button asChild>
      <Link href={`${base}/new`}>
        <Plus aria-hidden />
        {t('new')}
      </Link>
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-semibold text-2xl">{t('title')}</h1>
        {items.length > 0 || cursor ? newButton : null}
      </div>
      {items.length === 0 ? (
        <Empty
          icon={Icon}
          title={t('empty_title')}
          description={t('empty_description')}
          action={cursor ? undefined : newButton}
          dashed
        />
      ) : (
        <ul className="divide-y rounded-lg border">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                href={`${base}/${encodeURIComponent(item.id)}`}
                className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
              >
                <Icon
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {item.title}
                </span>
                <time
                  dateTime={item.updated_at}
                  className="shrink-0 text-muted-foreground text-sm"
                >
                  {format.dateTime(new Date(item.updated_at), {
                    dateStyle: 'medium',
                  })}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {nextCursor ? (
        <Button asChild variant="outline" className="self-center">
          <Link href={`${base}?cursor=${encodeURIComponent(nextCursor)}`}>
            {t('next_page')}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
