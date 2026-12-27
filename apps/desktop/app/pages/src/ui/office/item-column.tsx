import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { type LucideIcon, Plus, Search } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useEffect, useRef, useState } from 'react';
import type { ColumnProps } from '../app/pages';
import { usePlace } from '../app/place';
import { Loading } from '../components/loading';
import { useI18n } from '../i18n';
import { onChange } from '../this-mac';
import { type ItemApp, itemsKey, itemsQuery } from './calls';
import { GoLink } from './go-link';
import { oneAtATime } from './signal';

const HEIGHT = 56;

/** The items of one app beside its page, the one changed last on top. */
export function ItemColumn({
  of,
  icon: Icon,
  compact,
  onOpened,
}: ColumnProps & {
  of: Pick<ItemApp<never>, 'app' | 'kind' | 'list'>;
  icon: LucideIcon;
}) {
  const { t } = useI18n();
  const { app, kind } = of;
  const client = useQueryClient();
  const [, open] = usePlace();
  const [typed, setTyped] = useState('');
  const search = typed.trim();
  const {
    data: rows,
    isError,
    refetch,
  } = useQuery({
    ...itemsQuery(of, search),
    placeholderData: keepPreviousData,
  });
  // After an unlock as well, when the first reading may have been cut off.
  useEffect(() => {
    const queryKey = itemsKey(kind);
    const joined = { cancelRefetch: false };
    return onChange(
      oneAtATime(async () => {
        // A reading that began before the signal may not know the change yet.
        if (client.isFetching({ queryKey }))
          await client.refetchQueries({ queryKey }, joined);
        await client.invalidateQueries({ queryKey }, joined);
      })
    );
  }, [client, kind]);
  const box = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: rows?.length ?? 0,
    getScrollElement: () => box.current,
    estimateSize: () => HEIGHT,
    overscan: 12,
    getItemKey: (index) => rows?.[index]?.id ?? index,
  });
  const fresh = (
    <Button
      asChild
      size={compact ? 'icon' : 'sm'}
      variant="outline"
      className={compact ? undefined : 'w-full justify-start'}
    >
      <GoLink
        to={`/${app}/new`}
        onOpened={onOpened}
        aria-label={t(`${app}.new`)}
        title={compact ? t(`${app}.new`) : undefined}
      >
        <Plus aria-hidden="true" />
        {!compact && t(`${app}.new`)}
      </GoLink>
    </Button>
  );
  if (compact) return <div className="flex flex-col items-center">{fresh}</div>;
  return (
    <nav
      aria-label={t(`${app}.title`)}
      className="flex min-h-0 flex-1 flex-col gap-2"
    >
      <div className="space-y-2">
        {fresh}
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground"
          />
          <Input
            type="search"
            className="pl-9"
            maxLength={200}
            aria-label={t(`${app}.search`)}
            placeholder={t('app.find')}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
      </div>
      {isError && (
        <div role="alert" className="space-y-2 p-4 text-sm">
          <p>{t('office.why.failed')}</p>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            {t('app.retry')}
          </Button>
        </div>
      )}
      {!rows ? (
        !isError && <Loading className="p-4" />
      ) : rows.length === 0 ? (
        <p role="status" className="p-4 text-muted-foreground text-sm">
          {t(search ? 'office.noMatch' : `${app}.none`)}
        </p>
      ) : (
        <div
          ref={box}
          data-keeps-scroll=""
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <ul className="relative" style={{ height: list.getTotalSize() }}>
            {list.getVirtualItems().map(({ key, index, start }) => {
              const { id, title, line } = rows[index]!;
              const isOpen = id === open;
              return (
                <li
                  key={key}
                  aria-setsize={rows.length}
                  aria-posinset={index + 1}
                  className="absolute inset-x-0 top-0"
                  style={{
                    height: HEIGHT,
                    transform: `translateY(${start}px)`,
                  }}
                >
                  <GoLink
                    to={`/${app}/${id}`}
                    aria-current={isOpen ? 'page' : undefined}
                    onOpened={onOpened}
                    className={`flex h-full items-center gap-3 rounded-lg px-3 ${isOpen ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'}`}
                  >
                    <Icon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-sm">
                        {title.trim() || t('office.untitled')}
                      </span>
                      {line && (
                        <span className="block truncate text-muted-foreground text-xs">
                          {line}
                        </span>
                      )}
                    </span>
                  </GoLink>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </nav>
  );
}
