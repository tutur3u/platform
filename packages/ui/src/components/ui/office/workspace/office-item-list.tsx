'use client';

import { FileSpreadsheet, Plus, Presentation } from '@tuturuuu/icons';
import type { OfficeItemSummary } from '@tuturuuu/internal-api/office';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { Button } from '../../button';
import { Empty } from '../../empty';
import type { OfficeEditorKind } from '../lib/office-content';

const ICONS = { slides: Presentation, sheet: FileSpreadsheet } as const;

export interface OfficeItemListProps {
  readonly kind: OfficeEditorKind;
  readonly items: readonly OfficeItemSummary[];
  /** Cursor of the page being shown; absent on the first page. */
  readonly cursor: string | undefined;
  readonly nextHref: string | null;
  /** The new-item route, or null when the viewer cannot create. */
  readonly createHref: string | null;
  /** Items open at `<itemHrefBase>/<id>`. */
  readonly itemHrefBase: string;
}

/** Readable items of one kind, newest pages reached through `nextHref`. */
export function OfficeItemList({
  kind,
  items,
  cursor,
  nextHref,
  createHref,
  itemHrefBase,
}: OfficeItemListProps) {
  const tSlides = useTranslations('office-workspace.slides');
  const tSheet = useTranslations('office-workspace.sheet');
  const copy =
    kind === 'slides'
      ? {
          title: tSlides('title'),
          new: tSlides('new'),
          emptyTitle: tSlides('empty_title'),
          emptyDescription: tSlides('empty_description'),
          nextPage: tSlides('next_page'),
        }
      : {
          title: tSheet('title'),
          new: tSheet('new'),
          emptyTitle: tSheet('empty_title'),
          emptyDescription: tSheet('empty_description'),
          nextPage: tSheet('next_page'),
        };
  const format = useFormatter();
  const Icon = ICONS[kind];
  const newButton = createHref ? (
    <Button asChild>
      <Link href={createHref}>
        <Plus aria-hidden />
        {copy.new}
      </Link>
    </Button>
  ) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-semibold text-2xl">{copy.title}</h1>
        {items.length > 0 || cursor ? newButton : null}
      </div>
      {items.length === 0 ? (
        <Empty
          icon={Icon}
          title={copy.emptyTitle}
          description={copy.emptyDescription}
          action={cursor ? undefined : (newButton ?? undefined)}
          dashed
        />
      ) : (
        <ul className="divide-y rounded-lg border">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                href={`${itemHrefBase}/${encodeURIComponent(item.id)}`}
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
      {nextHref ? (
        <Button asChild variant="outline" className="self-center">
          <Link href={nextHref}>{copy.nextPage}</Link>
        </Button>
      ) : null}
    </div>
  );
}
