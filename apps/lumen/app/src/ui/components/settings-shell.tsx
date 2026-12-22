import { ArrowLeft, Archive, BarChart3, Boxes, ChevronRight, Cpu, Download, Info, MessagesSquare, Mic, Wallet, Palette, Search, Sparkles, X } from '@tuturuuu/icons/lucide';
import { Link } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { matchesSearch } from '../lib/settings-search';
import { SETTINGS_GROUPS, settingsGroup, type SettingsTab } from '../settings-navigation';

const TAB_ICONS = {
  general: Palette, retrieval: Search, budget: Wallet, models: Sparkles, conversation: MessagesSquare, voice: Mic, local: Cpu, datasets: Boxes, data: Archive, updates: Download, about: Info,
};

export function SettingsShell({ tab, onTabChange, onClose, children }: {
  tab?: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  // Phones show one pane at a time: the list, or the page picked from it.
  const [pane, setPane] = useState<'nav' | 'content'>('content');
  const searchId = useId();
  const usageLink = useRef<HTMLAnchorElement>(null);
  const focusPage = useRef<SettingsTab | undefined>(undefined);
  useLayoutEffect(() => {
    if (!tab) {
      focusPage.current = undefined;
      setQuery('');
      setPane('content');
    } else if (pane === 'nav') {
      document.getElementById(searchId)?.focus();
    } else if (focusPage.current === tab) {
      focusPage.current = undefined;
      document.getElementById(`${searchId}-title`)?.focus({ preventScroll: true });
    }
  }, [pane, searchId, tab]);

  const groups = useMemo(() => SETTINGS_GROUPS.map((group) => ({
    id: group.id,
    label: t(`settings.group.${group.id}`),
    tabs: group.tabs.filter((item) =>
      !query || matchesSearch(query, t(`settings.tab.${item}`), t(`settings.group.${group.id}`), t(`settings.keywords.${item}`))),
  })).filter((group) => group.tabs.length > 0), [query, t]);
  const showUsage = Boolean(query) && matchesSearch(query, t('settings.usageInInsights'), t('settings.keywords.usage'));
  const firstMatch = groups[0]?.tabs[0];

  const choose = (next: SettingsTab) => {
    if (pane === 'nav') focusPage.current = next;
    onTabChange(next);
    setPane('content');
  };
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (firstMatch) choose(firstMatch);
    else if (showUsage) usageLink.current?.click();
  };
  const group = tab ? settingsGroup(tab) : undefined;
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
                placeholder={t('settings.searchPlaceholder')}
                autoComplete="off"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onSearchKey}
              />
            </div>
          </div>
          <nav aria-label={t('settings.title')} className="settings-shell-groups">
            {groups.map((item) => (
              <div key={item.id} role="group" aria-labelledby={`${searchId}-${item.id}`} className="settings-shell-group">
                <p id={`${searchId}-${item.id}`} className="settings-shell-group-label">{item.label}</p>
                <ul>
                  {item.tabs.map((entry) => {
                    const Icon = TAB_ICONS[entry];
                    const current = tab === entry;
                    return (
                      <li key={entry}>
                        <button
                          type="button"
                          className="settings-shell-item"
                          data-slot="sidebar-menu-button"
                          data-active={current}
                          aria-current={current ? 'page' : undefined}
                          onClick={() => choose(entry)}
                        >
                          <Icon aria-hidden="true" />
                          <span className="truncate">{t(`settings.tab.${entry}`)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {showUsage && (
              <Link ref={usageLink} replace to="/insights" search={{ tab: 'usage' }} className="settings-shell-item" data-slot="sidebar-menu-button">
                <BarChart3 aria-hidden="true" />
                <span className="truncate">{t('settings.usageInInsights')}</span>
              </Link>
            )}
            {groups.length === 0 && !showUsage && <p className="settings-shell-empty" role="status">{t('settings.searchEmpty')}</p>}
          </nav>
        </aside>
        <section className="settings-shell-main" aria-labelledby={tab ? `${searchId}-title` : undefined}>
          <header className="settings-shell-header" data-settings-pane="header">
            <Button variant="ghost" size="icon" className="settings-shell-list" aria-label={t('settings.allSettings')} title={t('settings.allSettings')} onClick={showList}>
              <ArrowLeft aria-hidden="true" />
            </Button>
            <nav aria-label={t('settings.location')} className="settings-shell-crumbs">
              <ol>
                <li><button type="button" className="settings-shell-crumb-link" onClick={showList}>{t('settings.title')}</button></li>
                {group && <li aria-hidden="true"><ChevronRight /></li>}
                {group && <li className="settings-shell-crumb-group">{t(`settings.group.${group}`)}</li>}
                {group && <li aria-hidden="true" className="settings-shell-crumb-group"><ChevronRight /></li>}
                {tab && <li aria-current="page" className="settings-shell-crumb-page">{t(`settings.tab.${tab}`)}</li>}
              </ol>
            </nav>
            <DialogClose asChild>
              <Button variant="ghost" size="icon" aria-label={t('app.close')} title={t('app.close')}>
                <X aria-hidden="true" />
              </Button>
            </DialogClose>
          </header>
          {tab && (
            <div key={tab} className="settings-shell-scroll">
              <div className="settings-shell-page">
                <h2 tabIndex={-1} id={`${searchId}-title`} className="settings-shell-title">{t(`settings.tab.${tab}`)}</h2>
                {children}
              </div>
            </div>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
