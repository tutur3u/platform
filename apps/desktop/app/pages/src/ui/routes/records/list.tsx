import { Button } from '@tuturuuu/ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DateText } from '../../components/date-text';
import { useI18n } from '../../i18n';
import type { StoredRecord } from '../../types';
import { type Catalogue, matches, type Summary, type Tell } from './calls';
import { RecordDetail } from './detail';
import { found } from './rows';
import { words } from './words';

const PAGE = 50;

/** Remounted on a different search. A late answer cannot replace newer rows. */
export function RecordList({
  q,
  catalogue: { collections, records },
  fail,
  onEdit,
  onSend,
}: {
  q: string;
  catalogue: Catalogue;
  fail: () => void;
  onEdit?: (item: StoredRecord) => void;
  onSend?: () => Tell;
}) {
  const { language, collectionName, t } = useI18n();
  const text = words[language];
  const byId = useMemo(
    () => new Map(collections.map((item) => [item.id, item])),
    [collections]
  );
  const [hits, setHits] = useState<Summary[]>();
  // Without a search the list is always what was read last.
  const rows = q ? hits : records;
  const [opened, open] = useState<Summary>();
  const [first, setFirst] = useState(0);
  const box = useRef<HTMLUListElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!q) return;
    let here = true;
    const timer = setTimeout(() => {
      void matches(q).then(
        (answer) => {
          if (here) setHits(found(records, answer));
        },
        () => {
          if (here) fail();
        }
      );
    }, 200);
    return () => {
      here = false;
      clearTimeout(timer);
    };
  }, [q, records, fail]);

  if (!rows) return <p role="status">{text.loading}</p>;
  if (!rows.length)
    return (
      <div className="my-auto space-y-2 p-6 text-center text-sm">
        <p role="status">{q ? text.none : text.empty}</p>
        {!q && (
          <a className="inline-block text-info underline" href="#/chat">
            {t('chat.app.new')}
          </a>
        )}
      </div>
    );
  // A row fewer may end the last part of the list.
  const start = first < rows.length ? first : 0;
  const end = Math.min(start + PAGE, rows.length);
  const move = (next: number) => {
    setFirst(next);
    if (box.current) box.current.scrollTop = 0;
    box.current?.focus();
  };
  return (
    <>
      <ul
        tabIndex={-1}
        ref={box}
        aria-label={text.title}
        className="min-h-0 flex-1 divide-y overflow-auto rounded-lg border bg-card"
      >
        {rows.slice(start, end).map((row) => {
          const group = byId.get(row.collectionId);
          return (
            <li key={row.id}>
              <button
                type="button"
                aria-haspopup="dialog"
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={(event) => {
                  trigger.current = event.currentTarget;
                  open(row);
                }}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-sm">
                    {row.title || text.unnamed}
                  </span>
                  <span className="block truncate text-muted-foreground text-xs">
                    {group ? collectionName(group) : text.collection}
                  </span>
                </span>
                <DateText
                  value={row.updatedAt}
                  relative={false}
                  className="hidden shrink-0 text-muted-foreground text-xs sm:block"
                />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between gap-1">
        <span role="status" className="text-muted-foreground text-xs">
          {start + 1}–{end} / {rows.length}
        </span>
        {rows.length > PAGE && (
          <div className="flex gap-1">
            <Button
              variant="outline"
              size="sm"
              disabled={!start}
              onClick={() => move(start - PAGE)}
            >
              {text.previous}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={end === rows.length}
              onClick={() => move(end)}
            >
              {text.next}
            </Button>
          </div>
        )}
      </div>
      {opened && (
        <RecordDetail
          row={opened}
          collection={byId.get(opened.collectionId)}
          records={records}
          fail={fail}
          close={() => open(undefined)}
          returnFocus={() => trigger.current?.focus()}
          onEdit={
            onEdit &&
            ((item) => {
              open(undefined);
              onEdit(item);
            })
          }
          onSend={onSend}
        />
      )}
    </>
  );
}
