import { useHotkey } from '@tanstack/react-hotkeys';
import { Search } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { type KeyboardEvent, useId, useRef, useState } from 'react';
import { groupsOf } from '../../../../../src/shared/apps/groups';
import {
  APP_IDS,
  isPartId,
  NEEDS,
  type Needs,
  type OpenId,
  TRIED_OFFLINE,
} from '../../../../../src/shared/apps/list';
import { isAvailable } from '../../../../../src/shared/apps/native-availability';
import { findTiles } from '../../../../../src/shared/apps/search';
import { TEAM_HERE } from '../../../../../src/shared/team/screens';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import { AppTile } from './app-tile';
import { useAppActions, useApps, useAppsWait } from './apps-api';
import { tileFor } from './arrow-keys';
import { TeamTools } from './team-tools';

/** One tile: an app in one of its groups. */
interface Entry {
  app: OpenId;
  group: Needs;
}
const keyOf = ({ app, group }: Entry) => `${group} ${app}`;

const grid =
  'grid grid-cols-[repeat(auto-fill,minmax(min(100%,14.25rem),1fr))] gap-x-3 gap-y-1';

/** Every app, found by looking, by typing or with the arrow keys. It is part of the app, so it opens without internet. */
export function AppsPage({ typed: first = '' }: { typed?: string }) {
  const { t, language } = useI18n();
  const state = useApps();
  const isOld = useAppsWait();
  const { open, openHere, pin, signIn } = useAppActions();
  const [typed, setTyped] = useState(first);
  const [reached, setReached] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  useHotkey('Mod+F', () => search.current?.select());

  if (!state || state.signedIn === null) return <Page data-waiting="" />;
  const { signedIn, here, pins, own, kept, offline } = state;
  /** The account is chosen: one list, because everything opens there. */
  const isOneList = signedIn && !here;
  const searching = typed.trim() !== '';
  const entries = (app: OpenId): Entry[] => {
    if (!isAvailable(app)) return [];
    return groupsOf(app, { signedIn, here, own, offline })
      .filter((group) => group === 'mac' || !offline)
      .map((group) => ({ app, group }));
  };
  const all = APP_IDS.flatMap(entries);
  const groups = NEEDS.map((needs) => ({
    needs,
    tiles: all.filter(({ group }) => group === needs),
  })).filter(({ tiles }) => tiles.length);
  // Two apps with one name are found each by its own words.
  const found = findTiles(typed, language).flatMap(({ app, isHere }) => {
    const mine = entries(app);
    if (isHere) return mine.filter(({ group }) => group === 'mac');
    const online = mine.filter(({ group }) => group !== 'mac');
    return online.length ? online : mine;
  });
  const shown = searching
    ? found.filter(
        (entry, index) =>
          found.findIndex((other) => keyOf(other) === keyOf(entry)) === index
      )
    : isOneList
      ? all
      : groups.flatMap(({ tiles }) => tiles);
  const stop = shown.find((entry) => keyOf(entry) === reached) ?? shown[0];

  const tried = all.every(
    ({ app, group }) =>
      group !== 'mac' || (!isPartId(app) && TRIED_OFFLINE.includes(app))
  );
  const heading: Record<Needs, string> = {
    mac: t(own.length ? 'apps.here' : tried ? 'apps.mac' : 'apps.try'),
    web: t('apps.web'),
    account: t(signedIn ? 'apps.yours' : 'apps.account'),
  };
  const hint: Partial<Record<Needs, string>> = {
    mac: own.length
      ? t(signedIn ? 'apps.hereHint' : 'apps.hereHintOut')
      : undefined,
    web: t('apps.webHint'),
    account: !signedIn
      ? t('apps.accountHint')
      : own.length
        ? t('apps.yoursHint')
        : undefined,
  };
  const start = ({ app, group }: Entry) =>
    group === 'mac' && !isPartId(app) && own.includes(app)
      ? openHere(app)
      : open(app);
  const tile = (entry: Entry) => {
    const { app, group } = entry;
    const canPin = !isPartId(app);
    const isKept = !isPartId(app) && group !== 'mac' && kept.includes(app);
    return (
      <AppTile
        key={keyOf(entry)}
        app={app}
        isHere={group === 'mac'}
        pinned={!isPartId(app) && pins.includes(app)}
        reachable={entry === stop}
        onOpen={() => start(entry)}
        onOpenHere={isKept ? () => openHere(app) : undefined}
        onPin={canPin ? () => pin(app, !pins.includes(app)) : undefined}
        onReach={() => setReached(keyOf(entry))}
      />
    );
  };

  const buttons = () => [
    ...(list.current?.querySelectorAll<HTMLElement>('[data-app-tile]') ?? []),
  ];
  const inList = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    const stops = buttons();
    const current = (event.target as HTMLElement)
      .closest('li')
      ?.querySelector<HTMLElement>('[data-app-tile]');
    if (!current) return;
    const from = stops.indexOf(current);
    if (from < 0) return;
    const to = tileFor(
      event.key,
      stops.map((each) => each.getBoundingClientRect()),
      from
    );
    if (to !== null) stops[to]?.focus();
    // From the first row, up leads back to the search.
    else if (event.key === 'ArrowUp') search.current?.focus();
    else return;
    event.preventDefault();
  };
  const inSearch = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') buttons()[0]?.focus();
    else if (event.key === 'Enter' && searching && shown[0]) start(shown[0]);
    else if (event.key === 'Escape' && typed) setTyped('');
    else return;
    event.preventDefault();
  };

  return (
    <Page className="space-y-5 pb-16" data-waiting={isOld ? '' : undefined}>
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <PageTitle>{t('apps.title')}</PageTitle>
        <div className="relative w-full sm:w-70">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={search}
            type="search"
            value={typed}
            placeholder={t('apps.search')}
            aria-label={t('apps.search')}
            aria-keyshortcuts="Meta+F Control+F"
            className="h-10 pl-9"
            autoFocus
            data-own-escape={typed ? '' : undefined}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={inSearch}
          />
        </div>
        <p role="status" className="sr-only">
          {searching
            ? t(shown.length === 1 ? 'apps.foundOne' : 'apps.found', {
                n: shown.length,
              })
            : ''}
        </p>
      </header>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys go from button to button; each works without them. */}
      <div ref={list} className="space-y-7" onKeyDown={inList}>
        {searching || isOneList
          ? shown.length > 0 && (
              <ul className={grid} aria-label={t('apps.title')}>
                {shown.map(tile)}
              </ul>
            )
          : groups.map(({ needs, tiles }) => (
              <section
                key={needs}
                aria-labelledby={`${id}-${needs}`}
                className="space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 id={`${id}-${needs}`} className="font-bold text-base">
                      {heading[needs]}
                    </h2>
                    {hint[needs] && (
                      <p className="text-muted-foreground text-sm">
                        {hint[needs]}
                      </p>
                    )}
                  </div>
                  {needs === 'account' && !signedIn && (
                    <Button
                      variant="outline"
                      className="h-11 px-5.5"
                      onClick={() => signIn(null)}
                    >
                      {t('apps.signIn')}
                    </Button>
                  )}
                </div>
                <ul className={grid}>{tiles.map(tile)}</ul>
              </section>
            ))}
      </div>
      {TEAM_HERE && !searching && signedIn && <TeamTools />}
      {searching && shown.length === 0 && (
        <div className="flex flex-col items-start gap-3">
          <div>
            <p className="font-medium">
              {t('apps.none', { typed: typed.trim() })}
            </p>
            <p className="text-muted-foreground text-sm">
              {t('apps.noneHint')}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setTyped('');
              search.current?.focus();
            }}
          >
            {t('apps.clear')}
          </Button>
        </div>
      )}
      {offline && !searching && (
        <p className="text-muted-foreground text-sm">{t('apps.offline')}</p>
      )}
    </Page>
  );
}
