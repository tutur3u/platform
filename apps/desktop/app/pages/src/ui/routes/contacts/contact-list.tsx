import { useVirtualizer } from '@tanstack/react-virtual';
import { UserRound } from '@tuturuuu/icons/lucide';
import { useRef } from 'react';
import { useI18n } from '../../i18n';
import { MOST, MOST_FOUND } from './calls';
import { initials, type Row } from './draft';

const HEIGHT = 56;

/** Only the rows in view are on the page, so a long address book scrolls as well as a short one. */
export function ContactList({
  rows,
  current,
  searching,
  onOpen,
}: {
  rows: Row[];
  current?: string;
  searching: boolean;
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => box.current,
    estimateSize: () => HEIGHT,
    overscan: 12,
    getItemKey: (index) => rows[index]!.id,
  });
  return (
    <div
      ref={box}
      data-keeps-scroll=""
      className="min-h-0 flex-1 overflow-y-auto px-1 pb-24 md:px-3"
    >
      <ul className="relative" style={{ height: list.getTotalSize() }}>
        {list.getVirtualItems().map(({ key, index, start }) => {
          const { id, name, line } = rows[index]!;
          const letters = initials(name);
          return (
            <li
              key={key}
              aria-setsize={rows.length}
              aria-posinset={index + 1}
              className="absolute inset-x-0 top-0"
              style={{ height: HEIGHT, transform: `translateY(${start}px)` }}
            >
              <button
                type="button"
                data-contact={id}
                aria-current={current === id || undefined}
                onClick={() => onOpen(id)}
                className={`flex h-full w-full items-center gap-3 rounded-lg px-3 text-left ${current === id ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'}`}
              >
                <span
                  aria-hidden="true"
                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted font-medium text-muted-foreground text-xs"
                >
                  {letters || <UserRound className="size-4" />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-medium text-sm">
                    {name}
                  </span>
                  {line && (
                    <span className="block truncate text-muted-foreground text-xs">
                      {line}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {rows.length >= (searching ? MOST_FOUND : MOST) && (
        <p role="status" className="p-3 text-muted-foreground text-xs">
          {t(searching ? 'contacts.mostFound' : 'contacts.most')}
        </p>
      )}
    </div>
  );
}
