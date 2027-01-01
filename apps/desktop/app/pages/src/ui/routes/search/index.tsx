import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@tuturuuu/ui/command';
import { type KeyboardEvent, useEffect, useMemo, useState } from 'react';
import { type OpenId, isAppId } from '../../../../../src/shared/apps/list';
import { appName } from '../../../../../src/shared/apps/words';
import { MOST_IN_BOX } from '../../../../../src/shared/search/found';
import { useI18n } from '../../i18n';
import { onChange } from '../../this-mac';
import { AppSymbol } from '../apps/app-logo';
import { closeBox, hereQuery, openRow, pinsQuery } from './box-api';
import { chosenRow, type Row, sectionsFor, whenOf } from './model';

/** While somebody still types, nothing is asked. */
const WAIT_MS = 150;
const KEYS_THAT_MOVE = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
const NO_PINS: never[] = [];

/** The text once nobody has typed for a moment. An empty one counts at once. */
function useSettled(typed: string): string {
  const [settled, setSettled] = useState('');
  useEffect(() => {
    const timer = setTimeout(setSettled, typed === '' ? 0 : WAIT_MS, typed);
    return () => clearTimeout(timer);
  }, [typed]);
  return typed === '' ? '' : settled;
}

const Mark = ({ app }: { app: OpenId }) => (
  <AppSymbol
    app={isAppId(app) ? app : 'platform'}
    className="size-4 text-muted-foreground"
  />
);

function RowText({ row }: { row: Row }) {
  const { t, language } = useI18n();
  if (!row.found)
    return (
      <span className="min-w-0 flex-1 truncate">
        {appName(row.app, language)}
      </span>
    );
  const { name, line: text, partOf, isDone } = row.found;
  const line = [partOf && t('box.partOf', { name: partOf }), text]
    .filter(Boolean)
    .join(' · ');
  const when = isDone ? t('box.done') : whenOf(row.found, language, new Date());
  const hint = row.onlyApp
    ? t('box.opensApp', { app: appName(row.app, language) })
    : when;
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate" dir="auto">
          {name || t('box.untitled')}
        </span>
        {line && (
          <span
            className="block truncate text-muted-foreground text-xs"
            dir="auto"
          >
            {line}
          </span>
        )}
      </span>
      {hint && (
        <span className="max-w-40 shrink-0 truncate text-muted-foreground text-xs">
          {hint}
        </span>
      )}
    </>
  );
}

/** The box over the whole app. It is the only thing in this document. */
export function SearchBox() {
  const { t, language } = useI18n();
  const client = useQueryClient();
  const [text, setText] = useState('');
  const [value, setValue] = useState('');
  // The keys or the mouse have chosen a row, so results that come later leave it alone.
  const [wasMoved, setMoved] = useState(false);
  // Enter was pressed before the results for these words were there.
  const [isEntered, setEntered] = useState(false);
  const [isRefused, setRefused] = useState(false);
  const typed = text.trim();
  const settled = useSettled(typed);
  const here = useQuery(hereQuery(settled));
  const pins = useQuery(pinsQuery).data ?? NO_PINS;
  const isWaiting =
    typed !== '' &&
    (typed !== settled || here.isPending || here.isPlaceholderData);
  const found = here.isError ? undefined : here.data;
  const sections = useMemo(
    () => sectionsFor(typed, found ?? [], pins, language),
    [typed, found, pins, language]
  );
  const rows = sections.flatMap((section) => section.rows);
  const chosen = chosenRow(rows, value, wasMoved);

  useEffect(() => {
    document.title = t('box.title');
  }, [t]);
  useEffect(
    () => onChange(() => void client.invalidateQueries({ queryKey: ['box'] })),
    [client]
  );
  const open = async (row: Row | undefined) => {
    if (!row) return;
    setRefused(false);
    if (await openRow(row)) return;
    setRefused(true);
    void here.refetch();
  };
  useEffect(() => {
    if (!isEntered || isWaiting) return;
    setEntered(false);
    void open(rows.find(({ id }) => id === chosen));
  });

  const onKeyDown = (event: KeyboardEvent) => {
    // Enter that only finishes a Vietnamese word opens nothing.
    if (event.nativeEvent.isComposing) return;
    if (KEYS_THAT_MOVE.includes(event.key)) setMoved(true);
    if (event.key !== 'Enter' || !isWaiting) return;
    event.preventDefault();
    setEntered(true);
  };
  const isEmpty =
    typed !== '' && !isWaiting && !here.isError && rows.length === 0;

  return (
    <CommandDialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) closeBox();
      }}
      title={t('box.title')}
      description={t('box.what')}
      showCloseButton={false}
      contentClassName="top-[12dvh] w-[calc(100%-2rem)] max-w-xl translate-y-0 sm:max-w-xl"
      commandProps={{
        shouldFilter: false,
        value: chosen,
        onValueChange: setValue,
        label: t('box.title'),
        onKeyDown,
        // The same as with the keys: the row under the mouse stays chosen.
        onPointerMove: () => setMoved(true),
        vimBindings: false,
      }}
    >
      <CommandInput
        autoFocus
        placeholder={t('box.placeholder')}
        value={text}
        maxLength={200}
        onValueChange={(next) => {
          setText(next);
          setMoved(false);
          setEntered(false);
          setRefused(false);
        }}
      />
      {/* As high from the start as it ever gets, so that nothing jumps. */}
      <CommandList
        className="h-[min(28rem,65dvh)] max-h-none"
        aria-busy={isWaiting}
      >
        {isRefused && (
          <p role="alert" className="px-4 py-3 text-sm">
            {t('box.notOpened')}
          </p>
        )}
        {sections.map(({ app, rows: mine }) => (
          <CommandGroup
            key={app ?? 'apps'}
            heading={app ? appName(app, language) : t('box.apps')}
          >
            {mine.map((row) => (
              <CommandItem
                key={row.id}
                value={row.id}
                onSelect={() => void open(row)}
              >
                <Mark app={row.app} />
                <RowText row={row} />
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        {typed !== '' && here.isError && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm"
          >
            <span className="text-muted-foreground">{t('box.failed')}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void here.refetch()}
            >
              {t('box.again')}
            </Button>
          </div>
        )}
        <p role="status" className="px-4 text-muted-foreground text-sm">
          {isEmpty && <span className="block py-3">{t('box.none')}</span>}
          {typed !== '' && found?.length === MOST_IN_BOX && (
            <span className="block py-2 text-xs">
              {t('box.most', { count: MOST_IN_BOX })}
            </span>
          )}
        </p>
        {typed !== '' && (
          <p className="px-4 pt-1 pb-3 text-muted-foreground text-xs">
            {t('box.noLumen')}
          </p>
        )}
      </CommandList>
    </CommandDialog>
  );
}
