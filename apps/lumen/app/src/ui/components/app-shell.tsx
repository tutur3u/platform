import { useQuery } from '@tanstack/react-query';
import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useHotkey } from '@tanstack/react-hotkeys';
import { Menu, Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@tuturuuu/ui/sheet';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { openBubble } from '../bubble';
import { useExperiments } from '../experiments';
import { useMindSync } from '../mind-api';
import { useOlderFile } from '../read-again-api';
import { CaptureBubble } from './capture-bubble';
import { useI18n } from '../i18n';
import { collectionsQuery, metaQuery } from '../queries';
import { chooseNew, useNew } from '../new-things';
import { CommandPalette } from './command-palette';
import { DefaultMadeLine } from './ai-scope';
import { MovedLine } from './moved-notice';
import { UpgradeLine } from './upgrade-line';
import { FirstReadLine } from './first-read-line';
import { GuideProvider } from './guide-provider';
import { KeyAccessNotice } from './key-access';
import { UpdateNotice } from './settings-updates';
import { useSettingsNavigation } from '../settings-navigation';
import { ErrorState, NewBoundary, SettingsBoundary } from './error-state';
import { LumenLogo } from './lumen-logo';
import { JobWatcher } from './model-job';
import { NewMenu } from './new-menu';
import { Sidebar } from './sidebar';
import { ChatSidebar, useCreateChat } from './chat-list';
import { ChatDialogs } from './chat-thread-actions';
import { ShellSidebar, switchSidebar } from './shell-sidebar';
import { rowInteractive } from './sidebar-parts';
import { WorkCircle } from './work-circle';
import { SampleStrip, SampleWindow } from './samples/sample-strip';
import { newChatKeys } from '../lib/new-chat';
import { startChat } from '../window-chat';
import { loadPages } from '../lib/load-pages';
import { rememberReturn } from '../lib/sidebar-layout';
import { usePageMotion } from '../lib/page-motion';

const NewHost = lazy(() => loadPages().then(({ NewHost }) => ({ default: NewHost })));
const SettingsView = lazy(() => loadPages().then(({ SettingsView }) => ({ default: SettingsView })));

export function AppShell() {
  const { t } = useI18n();
  const meta = useQuery(metaQuery);
  const collections = useQuery(collectionsQuery);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [peek, setPeek] = useState(false);
  const settings = useSettingsNavigation();
  // Settings is not part of the start. It is drawn from its first use on.
  const [settingsUsed, setSettingsUsed] = useState(false);
  if (settings.tab && !settingsUsed) setSettingsUsed(true);
  const navigate = useNavigate();
  const location = useRouterState({ select: ({ location }) => location });
  const inChat = location.pathname === '/chat';
  const thread = inChat ? (location.search as { thread?: string }).thread : undefined;
  useEffect(() => {
    // Chat's Back returns to the latest page outside Chat.
    if (!inChat) rememberReturn(location.href);
  }, [inChat, location.href]);

  const main = useRef<HTMLElement>(null);
  usePageMotion(main);
  const experiments = useExperiments();
  useMindSync();
  useOlderFile();
  useHotkey('Mod+Shift+L', () => experiments.has('chat') ? void navigate({ to: '/chat' }) : openBubble());
  const create = useCreateChat();
  // Over any other page it starts in the window, so what is open there stays in sight.
  useHotkey(newChatKeys().hotkey, () => {
    if (!inChat) startChat();
    else if (!create.isPending) create.mutate();
  });
  useHotkey('Mod+K', () => setPaletteOpen((open) => !open));
  const making = useNew();
  useHotkey('Mod+J', () => chooseNew(!making.choosing));
  // Kept from its first use on, so what closes can finish closing.
  const [newUsed, setNewUsed] = useState(false);
  if (making.thing && !newUsed) setNewUsed(true);
  useHotkey('Mod+B', () => {
    // Under full screen nobody would see it change.
    if (!document.querySelector('[data-sidebar-mode][inert], [inert] [data-sidebar-mode]')) switchSidebar();
  });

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
    setPeek(false);
  };
  const actions = {
    onSettings: () => { closeMenus(); settings.open('general'); },
    onOpenPalette: () => { closeMenus(); setPaletteOpen(true); },
  };
  const nav = (compact: boolean) =>
    inChat ? (
      <ChatSidebar
        thread={thread}
        compact={compact}
        onNavigate={closeMenus}
        onExpand={() => setPeek(true)}
        {...actions}
      />
    ) : (
      <Sidebar
        compact={compact}
        onNavigate={closeMenus}
        {...actions}
      />
    );

  return (
    <GuideProvider>
    <UpdateNotice />
    <KeyAccessNotice />
    <JobWatcher />
    <div className="flex h-full min-h-0 overflow-x-clip">
      <ShellSidebar render={nav} peek={peek} onPeekChange={setPeek} />
      <Sheet open={menuOpen} onOpenChange={(open) => open ? setMenuOpen(true) : closeMenus()}>
        <SheetContent
          side="left"
          className="w-72 p-0"
          onCloseAutoFocus={(event) => {
            if (!settings.tab && !paletteOpen && !making.choosing && menuButton.current) {
              event.preventDefault();
              menuButton.current.focus({ preventScroll: true });
            }
          }}
          onInteractOutside={(event) => { if ((event.target as Element | null)?.closest?.('[data-sonner-toaster]')) event.preventDefault(); }}
          onEscapeKeyDown={(event) => { if ((event.target as Element | null)?.closest?.('[data-own-escape]')) event.preventDefault(); }}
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
      <div data-shell-page="" className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b px-3 py-2 md:hidden">
          <Button ref={menuButton} variant="ghost" size="icon" aria-label={t('nav.menu')} onClick={() => setMenuOpen(true)}>
            <Menu />
          </Button>
          <LumenLogo /><span className="font-semibold">Lumen</span>
          <div className="ml-auto flex items-center">
            {!inChat && <span className="chat-spot mr-1 w-9" aria-hidden="true" />}
            <WorkCircle side="bottom" className={`flex size-9 items-center justify-center rounded-md ${rowInteractive}`} />
            <Button variant="ghost" size="icon" aria-label={t('new.title')} aria-haspopup="dialog" onClick={() => chooseNew()}><Plus /></Button>
          </div>
        </header>
        <SampleStrip />
        <main ref={main} data-shell="" className="min-h-0 flex-1 overflow-auto">
          <Outlet />
        </main>
        <FirstReadLine />
        <DefaultMadeLine />
        <MovedLine />
        <UpgradeLine onOpen={() => settings.open('about', 'updates')} />
      </div>
      {/* In reach over an open record too, and beside a page in full screen: that is what a question is often about. */}
      {!inChat && <div className="contents" data-chat-window="" data-stays=""><CaptureBubble /></div>}
      <ChatDialogs />
      <SampleWindow />
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        collections={collections.data}
        onSettings={settings.open}
      />
      <NewMenu />
      {newUsed && <NewBoundary><Suspense fallback={null}><NewHost /></Suspense></NewBoundary>}
      {settingsUsed && <SettingsBoundary><Suspense fallback={null}><SettingsView tab={settings.tab} part={settings.part} onTabChange={settings.open} onClose={settings.close} /></Suspense></SettingsBoundary>}
    </div>
    </GuideProvider>
  );
}
