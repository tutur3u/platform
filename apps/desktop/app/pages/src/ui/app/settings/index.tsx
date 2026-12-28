import { useIsFetching, useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { ArrowLeft, Search, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import {
  type KeyboardEvent,
  Suspense,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useI18n } from '../../i18n';
import { slides } from '../../lib/sliding-mark';
import { AppSymbol } from '../../routes/apps/app-logo';
import { onGo } from '../../this-mac';
import { usePlace } from '../place';
import { BuiltPages } from './built-pages';
import {
  SETTINGS,
  type SettingsPlace,
  settingsAddress,
  settingsAt,
  settingsFound,
  settingsHere,
} from './list';
import { closeSettings, useAppFacts, useAppLock, useMacNews } from './mac-api';
import { preparePages } from './page-module';
import { useProfile } from './profile-query';
import { leadsToSearch } from './slash';

const Mark = ({ place }: { place: SettingsPlace }) =>
  place.group === 'apps' ? (
    <AppSymbol app={place.app} className="size-4 text-muted-foreground" />
  ) : (
    <place.icon aria-hidden="true" />
  );

function Close({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <DialogClose asChild>
      <Button
        variant="ghost"
        size="icon"
        className={className}
        aria-label={t('app.close')}
        title={t('app.close')}
      >
        <X aria-hidden="true" />
      </Button>
    </DialogClose>
  );
}

/** Settings of the whole app, over everything else in its window. It is the only thing in this document. */
export function SettingsDialog() {
  const { t } = useI18n();
  const { history } = useRouter();
  const [, first, second] = usePlace();
  const modules = useQuery({
    queryKey: ['settings-code'],
    queryFn: async () => {
      await preparePages(SETTINGS);
      return true;
    },
    staleTime: Infinity,
  });
  const facts = useAppFacts();
  const lock = useAppLock();
  useMacNews();
  useProfile();
  const [query, setQuery] = useState('');
  // A narrow window shows one of the two: the list, or the page picked from it.
  const [pane, setPane] = useState<'nav' | 'content'>('content');
  // The app menu can open About while the list fills a narrow window.
  useEffect(
    () =>
      onGo((place) => {
        if (place === '/settings/about') setPane('content');
      }),
    []
  );
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const searchId = useId();
  const has = {
    lumen: facts.data?.hasLumen === true,
    lock: lock.data != null,
    models: facts.data?.models === true,
    engine: facts.data?.hasEngine === true,
  };
  // Until both have answered, a page that was asked for may only seem to be missing.
  const isKnown = !facts.isPending && !lock.isPending;
  const { id, part } = settingsAddress(first, second);
  const place = isKnown ? settingsAt(has, id) : undefined;
  // The page from before stays until the next one can be drawn as a whole.
  const shown = useDeferredValue(place);
  // Account refreshes in the background must not hold the window open.
  const asking = useIsFetching({
    predicate: (query) =>
      query.state.status === 'pending' &&
      query.getObserversCount() > 0 &&
      !(
        query.queryKey[0] === 'settings-mac' && query.queryKey[1] === 'profile'
      ),
  });
  const isWaiting =
    modules.isPending || !isKnown || shown !== place || asking > 0;
  const groups = settingsFound(has, query, t);
  const title = place ? t(place.name) : '';
  useEffect(() => {
    document.title = title || t('place.settings');
  }, [t, title]);

  const wasNarrow = useRef(false);
  useLayoutEffect(() => {
    if (pane === 'nav') {
      document.getElementById(searchId)?.focus();
      wasNarrow.current = true;
    } else if (wasNarrow.current && shown === place) {
      document
        .getElementById(`${searchId}-title`)
        ?.focus({ preventScroll: true });
      wasNarrow.current = false;
    }
  }, [pane, searchId, shown, place]);
  const choose = (next: SettingsPlace) => {
    if (next !== place) history.push(`/settings/${next.id}`);
    setPane('content');
  };
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!query.trim()) return;
    const match = groups[0]?.places[0];
    if (match) choose(match);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeSettings();
      }}
    >
      <DialogContent
        className="settings-surface"
        data-settings-shell-pane={pane}
        data-over-app=""
        data-waiting={isWaiting ? '' : undefined}
        showCloseButton={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          // Nothing in here was chosen yet, so nothing is marked.
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onKeyDown={(event) => {
          const { key, altKey, ctrlKey, metaKey, target } = event;
          if (key !== '/' || altKey || ctrlKey || metaKey) return;
          if (!leadsToSearch(target as Element, event.currentTarget)) return;
          event.preventDefault();
          const search = document.getElementById(searchId);
          if (search?.getClientRects().length) search.focus();
          else setPane('nav');
        }}
        onEscapeKeyDown={(event) => {
          // A box or a list that is open in the page closes first.
          if (
            (event.target as Element | null)?.closest?.('[data-own-escape]')
          ) {
            event.preventDefault();
            return;
          }
          const search = document.getElementById(searchId);
          if (!query || !search || search.getClientRects().length === 0) return;
          event.preventDefault();
          setQuery('');
          search.focus();
        }}
      >
        <DialogTitle className="sr-only">{t('place.settings')}</DialogTitle>
        <aside className="settings-shell-nav" data-settings-pane="nav">
          <div
            className="settings-shell-nav-header"
            data-settings-pane="nav-header"
          >
            <div className="settings-shell-search">
              <Search
                aria-hidden="true"
                className="settings-shell-search-icon"
              />
              <label htmlFor={searchId} className="sr-only">
                {t('settings.search')}
              </label>
              <Input
                id={searchId}
                type="search"
                value={query}
                placeholder={t('settings.search')}
                autoComplete="off"
                aria-keyshortcuts="/"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onSearchKey}
              />
              {!query && (
                <kbd aria-hidden="true" className="settings-shell-search-key">
                  /
                </kbd>
              )}
            </div>
            {/* A narrow window has only the list here, without the bar. */}
            <Close className="settings-shell-nav-close" />
          </div>
          <nav
            aria-label={t('place.settings')}
            className="settings-shell-groups"
            ref={slides}
          >
            {isKnown &&
              groups.map((group) => (
                <div
                  key={group.id}
                  role="group"
                  aria-labelledby={`${searchId}-${group.id}`}
                  className="settings-shell-group"
                >
                  <p
                    id={`${searchId}-${group.id}`}
                    className="settings-shell-group-label"
                  >
                    {t(group.name)}
                  </p>
                  <ul>
                    {group.places.map((entry) => (
                      <li key={entry.id}>
                        <button
                          type="button"
                          className="settings-shell-item"
                          data-slot="sidebar-menu-button"
                          data-active={entry === place}
                          aria-current={entry === place ? 'page' : undefined}
                          onClick={() => choose(entry)}
                        >
                          <Mark place={entry} />
                          <span className="min-w-0">{t(entry.name)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            {isKnown && groups.length === 0 && (
              <p className="settings-shell-empty" role="status">
                {t('settings.searchEmpty')}
              </p>
            )}
          </nav>
        </aside>
        <section
          className="settings-shell-main"
          aria-label={title || t('place.settings')}
        >
          <header className="settings-shell-header" data-settings-pane="header">
            <Button
              variant="ghost"
              size="icon"
              className="settings-shell-list"
              aria-label={t('settings.allSettings')}
              title={t('settings.allSettings')}
              onClick={() => setPane('nav')}
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
            <span className="settings-shell-crumbs truncate font-semibold text-sm">
              {title}
            </span>
            <div ref={setBar} className="settings-shell-tools" />
            <Close />
          </header>
          <Suspense fallback={null}>
            <BuiltPages
              here={settingsHere(has)}
              shown={shown}
              part={shown?.id === id ? part : undefined}
              titleId={`${searchId}-title`}
              bar={bar}
            />
          </Suspense>
        </section>
      </DialogContent>
    </Dialog>
  );
}
