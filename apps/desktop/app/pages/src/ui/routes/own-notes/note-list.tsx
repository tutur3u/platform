import { useVirtualizer } from '@tanstack/react-virtual';
import { type KeyboardEvent, useEffect, useRef } from 'react';
import { useI18n } from '../../i18n';
import { type Shown, whenOf } from './rows';

const HEIGHT = 60;

/** Only the rows in view are on the page. The arrows go from one to the next, and Delete removes the one with the focus. */
export function NoteList({
  rows,
  current,
  hint,
  onOpen,
  onRemove,
}: {
  rows: Shown[];
  current?: string;
  hint?: string;
  onOpen: (id: string) => void;
  onRemove?: ((id: string) => void) | undefined;
}) {
  const { t, language } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  /** The row that gets the focus as soon as it is on the page. */
  const wanted = useRef<number>(undefined);
  /** The row that is being removed. The focus moves on once it is gone. */
  const leaving = useRef<{ id: string; index: number }>(undefined);
  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => box.current,
    estimateSize: () => HEIGHT,
    overscan: 12,
    getItemKey: (index) => rows[index]!.id,
  });
  const take = () => {
    const row =
      wanted.current === undefined
        ? null
        : box.current?.querySelector<HTMLElement>(
            `[data-row='${wanted.current}']`
          );
    if (!row) return;
    wanted.current = undefined;
    row.focus();
  };
  useEffect(() => {
    const { current: gone } = leaving;
    if (gone && !rows.some(({ id }) => id === gone.id)) {
      leaving.current = undefined;
      // Only if the focus went with it, and nobody has put it elsewhere.
      if (rows.length > 0 && document.activeElement === document.body)
        wanted.current = Math.min(gone.index, rows.length - 1);
    }
    take();
  });
  const go = (event: KeyboardEvent, index: number) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const last = rows.length - 1;
    const next = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      if (next < 0 || next > last) return;
      wanted.current = next;
      list.scrollToIndex(next);
      take();
    } else if (onRemove && (event.key === 'Delete' || event.key === 'Backspace')) {
      event.preventDefault();
      if (event.repeat) return;
      const { id } = rows[index]!;
      leaving.current = { id, index };
      onRemove(id);
    }
  };
  return (
    <div
      ref={box}
      data-keeps-scroll=""
      className="min-h-0 flex-1 overflow-y-auto px-1 pb-24 md:px-3"
    >
      <ul
        aria-label={t('ownNotes.title')}
        className="relative"
        style={{ height: list.getTotalSize() }}
      >
        {list.getVirtualItems().map(({ key, index, start }) => {
          const { id, name, line, changed_at, elsewhere, archived } =
            rows[index]!;
          const isOpen = current === id;
          const title = name || t('ownNotes.untitled');
          return (
            <li
              key={key}
              aria-setsize={rows.length}
              aria-posinset={index + 1}
              className="absolute inset-x-0 top-0 pb-1"
              style={{ height: HEIGHT, transform: `translateY(${start}px)` }}
            >
              <button
                type="button"
                data-row={index}
                aria-current={isOpen || undefined}
                onClick={() => onOpen(id)}
                onKeyDown={(event) => go(event, index)}
                className={`flex h-full w-full flex-col justify-center rounded-lg px-3 text-left ${isOpen ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'}`}
              >
                <span className="flex w-full items-baseline gap-2">
                  <span
                    className="min-w-0 flex-1 truncate font-medium text-sm"
                    title={title}
                  >
                    {title}
                  </span>
                  <span className="shrink-0 text-muted-foreground text-xs">
                    {elsewhere
                      ? t(archived ? 'ownNotes.archive' : 'ownNotes.inbox')
                      : whenOf(changed_at, language)}
                  </span>
                </span>
                {line && (
                  <span
                    className="block w-full truncate text-muted-foreground text-xs"
                    title={line}
                  >
                    {line}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {hint && <p className="p-3 text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}
