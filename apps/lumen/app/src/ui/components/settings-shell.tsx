import { ArrowLeft, Archive, BookOpen, Bot, Boxes, Brain, ChartNoAxesCombined, ChevronRight, Globe, History, Info, Layers, MessagesSquare, Palette, Puzzle, Search, SlidersHorizontal, Sparkles, UserRound, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { slides } from '../lib/sliding-mark';
import { matchesSearch } from '../lib/settings-search';
import { JobMark } from './model-job';
import { type ModelPage, useModelPages } from './model-pages';
import { SETTINGS_GROUPS, settingsGroup, type SettingsTab } from '../settings-navigation';

export const TAB_ICONS = {
  general: SlidersHorizontal, appearance: Palette,
  profile: UserRound, conversation: MessagesSquare, memory: Brain,
  autopilot: Bot, models: Sparkles, retrieval: Search, web: Globe, skills: Puzzle,
  projects: Layers, datasets: Boxes, data: Archive, insights: ChartNoAxesCombined, logs: History,
  guide: BookOpen, about: Info,
} satisfies Record<SettingsTab, unknown>;

export function SettingsShell({ tab, part, onTabChange, onClose, children }: {
  tab?: SettingsTab;
  part?: string;
  onTabChange: (tab: SettingsTab, part?: string) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  // Phones show one pane at a time: the list, or the page picked from it.
  const [pane, setPane] = useState<'nav' | 'content'>('content');
  const searchId = useId();
  const pages = useModelPages();
  const source = tab === 'models' ? pages.find((item) => item.part === part) : undefined;
  const address = source ? `${tab}/${source.part}` : tab;
  const focusPage = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!tab) {
      focusPage.current = undefined;
      setQuery('');
      setPane('content');
    } else if (pane === 'nav') {
      document.getElementById(searchId)?.focus();
    } else if (focusPage.current === address) {
      focusPage.current = undefined;
      document.getElementById(`${searchId}-title`)?.focus({ preventScroll: true });
    }
  }, [address, pane, searchId, tab]);

  const groups = useMemo(() => SETTINGS_GROUPS.map((group) => ({
    id: group.id,
    label: t(`settings.group.${group.id}`),
    // A search also finds the pages inside Models.
    entries: group.tabs.flatMap((item): { tab: SettingsTab; source?: ModelPage }[] => [
      ...(!query || matchesSearch(query, t(`settings.tab.${item}`), t(`settings.group.${group.id}`), t(`settings.keywords.${item}`)) ? [{ tab: item }] : []),
      ...(query && item === 'models' ? pages.filter((entry) => matchesSearch(query, entry.label, entry.words)).map((entry) => ({ tab: item, source: entry })) : []),
    ]),
  })).filter((group) => group.entries.length > 0), [pages, query, t]);
  const firstMatch = groups[0]?.entries[0];

  const choose = (next: SettingsTab, nextPart?: string) => {
    if (pane === 'nav' || nextPart) focusPage.current = nextPart ? `${next}/${nextPart}` : next;
    onTabChange(next, nextPart);
    setPane('content');
  };
  const last = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    // Going into a source, or back, is a new page: its title takes the focus.
    const inside = last.current?.startsWith('models') && address?.startsWith('models') && last.current !== address;
    last.current = address;
    if (inside && pane === 'content') document.getElementById(`${searchId}-title`)?.focus({ preventScroll: true });
  }, [address, pane, searchId]);
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (firstMatch) choose(firstMatch.tab, firstMatch.source?.part);
  };
  const group = tab ? settingsGroup(tab) : undefined;
  const showOverview = () => { focusPage.current = 'models'; onTabChange('models'); };
  const title = source?.label ?? (tab && t(`settings.tab.${tab}`));
  const backLabel = source ? t('models.back') : t('settings.allSettings');
  const showList = () => {
    if (pane === 'nav') document.getElementById(searchId)?.focus();
    else setPane('nav');
  };

  return (
    <Dialog open={Boolean(tab)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        className="settings-surface"
        data-settings-shell-pane={pane}
        showCloseButton={false}
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          // A box or a list that is open in the page closes first.
          if ((event.target as Element | null)?.closest?.('[data-own-escape]')) { event.preventDefault(); return; }
          if (!query || document.getElementById(searchId)?.getClientRects().length === 0) return;
          event.preventDefault();
          setQuery('');
          document.getElementById(searchId)?.focus();
        }}
      >
        <DialogTitle className="sr-only">{t('settings.title')}</DialogTitle>
        <aside className="settings-shell-nav" data-settings-pane="nav">
          <div className="settings-shell-nav-header" data-settings-pane="nav-header">
            <DialogClose asChild>
              <Button variant="ghost" size="sm" className="settings-shell-back">
                <ArrowLeft aria-hidden="true" />{t('settings.backToApp')}
              </Button>
            </DialogClose>
            <div className="settings-shell-search">
              <Search aria-hidden="true" className="settings-shell-search-icon" />
              <label htmlFor={searchId} className="sr-only">{t('settings.search')}</label>
              <Input
                id={searchId}
                type="search"
                value={query}
                placeholder={t('app.find')}
                autoComplete="off"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onSearchKey}
              />
            </div>
          </div>
          <nav aria-label={t('settings.title')} className="settings-shell-groups" ref={slides}>
            {groups.map((item) => (
              <div key={item.id} role="group" aria-labelledby={`${searchId}-${item.id}`} className="settings-shell-group">
                <p id={`${searchId}-${item.id}`} className="settings-shell-group-label">{item.label}</p>
                <ul>
                  {item.entries.map(({ tab: entry, source: inner }) => {
                    const Icon = TAB_ICONS[entry];
                    const current = tab === entry && (inner ? inner === source : !query || !source);
                    return (
                      <li key={inner?.part ?? entry}>
                        <button
                          type="button"
                          className="settings-shell-item"
                          data-slot="sidebar-menu-button"
                          data-active={current}
                          aria-current={current ? 'page' : undefined}
                          onClick={() => choose(entry, inner?.part)}
                        >
                          {inner ? inner.mark() : <Icon aria-hidden="true" />}
                          <span className="truncate">{inner?.label ?? t(`settings.tab.${entry}`)}</span>
                          {!inner && entry === 'models' && <JobMark />}
                          {inner && <span className="ml-auto shrink-0 text-muted-foreground text-xs">{t(`settings.tab.${entry}`)}</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {groups.length === 0 && <p className="settings-shell-empty" role="status">{t('settings.searchEmpty')}</p>}
          </nav>
        </aside>
        <section className="settings-shell-main" aria-labelledby={tab ? `${searchId}-title` : undefined}>
          <header className="settings-shell-header" data-settings-pane="header">
            <Button variant="ghost" size="icon" className="settings-shell-list" data-inside={source ? '' : undefined} aria-label={backLabel} title={backLabel} onClick={source ? showOverview : showList}>
              <ArrowLeft aria-hidden="true" />
            </Button>
            <nav aria-label={t('settings.location')} className="settings-shell-crumbs">
              <ol>
                <li><button type="button" className="settings-shell-crumb-link" onClick={showList}>{t('settings.title')}</button></li>
                {group && <li aria-hidden="true"><ChevronRight /></li>}
                {group && <li className="settings-shell-crumb-group">{t(`settings.group.${group}`)}</li>}
                {group && <li aria-hidden="true" className="settings-shell-crumb-group"><ChevronRight /></li>}
                {source && <li><button type="button" className="settings-shell-crumb-link" onClick={showOverview}>{t('settings.tab.models')}</button></li>}
                {source && <li aria-hidden="true"><ChevronRight /></li>}
                {tab && <li aria-current="page" className="settings-shell-crumb-page">{title}</li>}
              </ol>
            </nav>
            <DialogClose asChild>
              <Button variant="ghost" size="icon" aria-label={t('app.close')} title={t('app.close')}>
                <X aria-hidden="true" />
              </Button>
            </DialogClose>
          </header>
          {tab && (
            <div key={address} className="settings-shell-scroll">
              <div data-page="" className="settings-shell-page">
                <h2 tabIndex={-1} id={`${searchId}-title`} className={tab === 'insights' ? 'sr-only' : 'settings-shell-title'}>{title}</h2>
                {children}
              </div>
            </div>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
