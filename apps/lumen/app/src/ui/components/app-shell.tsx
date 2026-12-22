import { useQuery } from '@tanstack/react-query';
import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useHotkey } from '@tanstack/react-hotkeys';
import { Menu } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@tuturuuu/ui/sheet';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { collectionsQuery, metaQuery } from '../queries';
import { CommandPalette } from './command-palette';
import { DocumentationLink } from './documentation-link';
import { GuideProvider } from './guide-provider';
import { UpdateNotice } from './settings-updates';
import { SettingsView } from './settings-view';
import { useSettingsNavigation } from '../settings-navigation';
import { ErrorState } from './error-state';
import { LumenLogo } from './lumen-logo';
import { Sidebar } from './sidebar';
import { ChatSidebar } from './chat-list';
import { ShellSidebar } from './shell-sidebar';
import { rememberReturn, setSidebarLayout, useSidebarLayout } from '../lib/sidebar-layout';

export function AppShell() {
  const { t } = useI18n();
  const meta = useQuery(metaQuery);
  const collections = useQuery(collectionsQuery);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [peek, setPeek] = useState(false);
  const [threadSearch, setThreadSearch] = useState(false);
  const settings = useSettingsNavigation();
  const navigate = useNavigate();
  const location = useRouterState({ select: ({ location }) => location });
  const inChat = location.pathname === '/chat';
  const thread = inChat ? (location.search as { thread?: string }).thread : undefined;
  const closePeek = useCallback((open: boolean) => {
    setPeek(open);
    if (!open) setThreadSearch(false);
  }, []);
  useEffect(() => {
    // Chat's Back returns to the latest page outside Chat.
    if (!inChat) rememberReturn(location.href);
  }, [inChat, location.href]);

  useHotkey('Mod+Shift+L', () => void navigate({ to: '/chat' }));
  useHotkey('Mod+K', () => setPaletteOpen((open) => !open));
  const { mode: sidebarMode } = useSidebarLayout();
  useHotkey('Mod+B', () => setSidebarLayout({ mode: sidebarMode === 'expanded' ? 'collapsed' : 'expanded' }));

  const error = meta.error ?? collections.error;
  if (error) {
    return <ErrorState error={error} onRetry={() => void Promise.all([meta.refetch(), collections.refetch()])} />;
  }
  if (!meta.data || !collections.data) {
    return (
      <div className="flex h-full" role="status" aria-label={t('app.loading')}>
        <div className="hidden w-64 shrink-0 flex-col gap-2 border-r p-4 md:flex">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="mt-4 h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
        <div className="flex flex-1 flex-col gap-3 p-6">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-9 w-full max-w-md" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  const closeMenus = () => {
    setMenuOpen(false);
    if (peek || menuOpen) closePeek(false);
  };
  const nav = (compact: boolean) =>
    inChat ? (
      <ChatSidebar
        thread={thread}
        compact={compact}
        searchOpen={threadSearch}
        onSearchOpenChange={setThreadSearch}
        onNavigate={closeMenus}
        onExpandSearch={() => {
          setThreadSearch(true);
          setPeek(true);
        }}
      />
    ) : (
      <Sidebar
        compact={compact}
        onNavigate={closeMenus}
        onSettings={() => {
          closeMenus();
          settings.open('general');
        }}
        onOpenPalette={() => {
          closeMenus();
          setPaletteOpen(true);
        }}
      />
    );

  return (
    <GuideProvider>
    <UpdateNotice />
    <div className="flex h-full min-h-0">
      <ShellSidebar render={nav} peek={peek} onPeekChange={closePeek} />
      <Sheet open={menuOpen} onOpenChange={(open) => open ? setMenuOpen(true) : closeMenus()}>
        <SheetContent
          side="left"
          className="w-72 p-0"
          onCloseAutoFocus={(event) => {
            if (!settings.tab && !paletteOpen && menuButton.current) {
              event.preventDefault();
              menuButton.current.focus({ preventScroll: true });
            }
          }}
          onOpenAutoFocus={(event) => {
            const title = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[data-sidebar-title]');
            if (title) {
              event.preventDefault();
              title.focus({ preventScroll: true });
            }
          }}
        >
          <SheetTitle data-sidebar-title="" tabIndex={-1} className="sr-only">{t(inChat ? 'chat.threads' : 'nav.collections')}</SheetTitle>
          {menuOpen && nav(false)}
        </SheetContent>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b px-3 py-2 md:hidden">
          <Button ref={menuButton} variant="ghost" size="icon" aria-label={t('nav.menu')} onClick={() => setMenuOpen(true)}>
            <Menu />
          </Button>
          <LumenLogo /><span className="font-semibold">Lumen</span><DocumentationLink iconOnly className="ml-auto" />
        </header>
        <main className="min-h-0 flex-1 overflow-auto">
          <Outlet />
        </main>
      </div>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        collections={collections.data}
        onSettings={() => settings.open('general')}
      />
      <SettingsView tab={settings.tab} onTabChange={settings.open} onClose={settings.close} />
    </div>
    </GuideProvider>
  );
}
