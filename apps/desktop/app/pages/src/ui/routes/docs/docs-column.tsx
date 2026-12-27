import { useRouter } from '@tanstack/react-router';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ChevronDown,
  ChevronRight,
  Ellipsis,
  FileText,
  Plus,
  Search,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useRef, useState } from 'react';
import type { ColumnProps } from '../../app/pages';
import { usePlace } from '../../app/place';
import { Loading } from '../../components/loading';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/single-line-menu';
import { useI18n } from '../../i18n';
import type { ItemApp } from '../../office/calls';
import { GoLink } from '../../office/go-link';
import type { DocText } from './text';
import { useDocsPages } from './use-docs-pages';

const HEIGHT = 56;
/** So a page far below still has room for its name. */
const DEEPEST_STEP = 6;

/** The documents beside the page. Each can have pages inside, as in a wiki. */
export function DocsList({
  of,
  compact,
  onOpened,
}: ColumnProps & { of: ItemApp<DocText> }) {
  const { t } = useI18n();
  const { history } = useRouter();
  const [, open] = usePlace();
  const [typed, setTyped] = useState('');
  const search = typed.trim();
  const { rows, isError, refetch, setFold, addPage, moveUp } = useDocsPages(
    of,
    typed,
    open
  );
  const box = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: rows?.length ?? 0,
    getScrollElement: () => box.current,
    estimateSize: () => HEIGHT,
    overscan: 12,
    getItemKey: (index) => rows?.[index]?.id ?? index,
  });
  async function addInsideOf(parent: string) {
    const id = await addPage(parent);
    if (!id) return;
    setTyped('');
    history.push(`/${of.app}/${id}`);
    onOpened();
  }
  const fresh = (
    <Button
      asChild
      size={compact ? 'icon' : 'sm'}
      variant="outline"
      className={compact ? undefined : 'w-full justify-start'}
    >
      <GoLink
        to={`/${of.app}/new`}
        onOpened={onOpened}
        aria-label={t('docs.new')}
        title={compact ? t('docs.new') : undefined}
      >
        <Plus aria-hidden="true" />
        {!compact && t('docs.new')}
      </GoLink>
    </Button>
  );
  if (compact) return <div className="flex flex-col items-center">{fresh}</div>;
  return (
    <nav
      aria-label={t('docs.title')}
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
            aria-label={t('docs.search')}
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
          {t(search ? 'office.noMatch' : 'docs.none')}
        </p>
      ) : (
        <div
          ref={box}
          data-keeps-scroll=""
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <ul className="relative" style={{ height: list.getTotalSize() }}>
            {list.getVirtualItems().map(({ key, index, start }) => {
              const row = rows[index]!;
              const { id, line, level, hasInside, isUnfolded } = row;
              const title = row.title.trim() || t('office.untitled');
              const isOpen = id === open;
              const Fold = isUnfolded ? ChevronDown : ChevronRight;
              return (
                <li
                  key={key}
                  aria-setsize={rows.length}
                  aria-posinset={index + 1}
                  className={`absolute inset-x-0 top-0 flex items-center rounded-lg ${isOpen ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'}`}
                  style={{
                    height: HEIGHT,
                    transform: `translateY(${start}px)`,
                    paddingInlineStart: `${Math.min(level, DEEPEST_STEP) * 0.75}rem`,
                  }}
                >
                  {hasInside ? (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7 shrink-0"
                      aria-expanded={isUnfolded}
                      aria-label={t('docs.inside', { title })}
                      onClick={() => setFold(id, isUnfolded)}
                    >
                      <Fold aria-hidden="true" className="size-4" />
                    </Button>
                  ) : (
                    <FileText
                      aria-hidden="true"
                      className="mx-1.5 size-4 shrink-0 text-muted-foreground"
                    />
                  )}
                  <GoLink
                    to={`/${of.app}/${id}`}
                    aria-current={isOpen ? 'page' : undefined}
                    onOpened={onOpened}
                    className="flex h-full min-w-0 flex-1 flex-col justify-center px-1"
                  >
                    <span className="block truncate font-medium text-sm">
                      {title}
                    </span>
                    {line && (
                      <span className="block truncate text-muted-foreground text-xs">
                        {line}
                      </span>
                    )}
                  </GoLink>
                  {!search && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-7 shrink-0"
                          aria-label={t('docs.more', { title })}
                        >
                          <Ellipsis aria-hidden="true" className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => void addInsideOf(id)}>
                          {t('docs.newInside')}
                        </DropdownMenuItem>
                        {row.parent !== null && (
                          <DropdownMenuItem onSelect={() => void moveUp(row)}>
                            {t('docs.toTop')}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </nav>
  );
}
