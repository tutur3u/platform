import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { AccountUser } from '../../auth/auth-service';
import { AccountSettingsApi } from '../../data/account-settings-api';
import {
  type ServerAccess,
  workspaceAccess,
} from '../../data/workspace-access';
import { AppListScreen } from '../../features/apps/AppListScreen';
import { getMessages, type Locale } from '../../l10n';
import { AccountSettingsController } from '../../state/account-settings-controller';
import type { AppearanceStore } from '../../state/appearance-store';
import { dateSettingsChanged } from '../../state/calendar-controller';
import type { TasksController } from '../../state/tasks-controller';
import { useTheme } from '../../ui';
import { AccountPages } from '../account/AccountPages';
import { sendKept } from '../account/sendKept';
import { useDrafts } from './DraftsContext';
import { TasksProvider } from '../tasks/TasksContext';
import { BackSwipe } from './BackSwipe';
import { backSteps, setShellStep } from './backSteps';
import type { ConnectedFeature } from './features';
import { NoWorkspacePage } from './NoWorkspacePage';
import { SessionRefused } from './SessionRefused';
import { SignInHoldContext } from './signInHold';
import { SideBar } from './SideBar';
import { APPS, TabBar } from './TabBar';
import { TopBar } from './TopBar';
import { useReload } from './useReload';
import { WorkspacesPage } from './WorkspacesPage';

export interface ShellProps {
  readonly user: AccountUser;
  readonly controller: TasksController;
  readonly server: ServerAccess;
  readonly appearance: AppearanceStore;
  readonly features: readonly ConnectedFeature[];
  readonly version: { readonly name: string; readonly build: string };
  readonly locale: Locale;
  readonly onSessionEnded: () => void;
  /** Opens the sign-in, also while unsaved text is open. */
  readonly onSignInAgain: () => void;
  readonly onSignOut: () => void;
}

/** Everything one signed-in account sees. Another account gets a new one. */
export function Shell({
  user,
  controller,
  server,
  appearance,
  features,
  version,
  locale,
  onSessionEnded,
  onSignInAgain,
  onSignOut,
}: ShellProps) {
  const theme = useTheme();
  const { refused } = useContext(SignInHoldContext);
  const m = getMessages(locale);
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const openPages = useSyncExternalStore(
    backSteps.subscribe,
    backSteps.getSnapshot
  );
  const daily = features.filter((feature) => feature.daily);
  const first = daily[0]?.id ?? APPS;
  const [tab, setTab] = useState(first);
  /** The feature opened from the apps list. */
  const [opened, setOpened] = useState<string | null>(null);
  /** The tab that opened it, when that was not the apps list. */
  const [openedFrom, setOpenedFrom] = useState<string | null>(null);
  const [page, setPage] = useState<'workspaces' | 'account' | null>(null);
  const [appQuery, setAppQuery] = useState('');

  useReload(controller.syncWorkspaces, { onlyOnReturn: true, loaded: true });

  const leaveOpened = useCallback(() => {
    setOpened(null);
    setOpenedFrom(null);
    if (openedFrom) setTab(openedFrom);
  }, [openedFrom]);
  const openFeature = (id: string) => {
    const feature = features.find((item) => item.id === id);
    if (!feature) return;
    if (feature.daily) return setTab(id);
    setOpened(id);
    setOpenedFrom(tab === APPS ? null : tab);
    setTab(APPS);
  };

  useEffect(
    () =>
      setShellStep(() => {
        if (page) setPage(null);
        else if (tab === APPS && opened) leaveOpened();
        else if (tab !== first) setTab(first);
        else return false;
        return true;
      }),
    [page, tab, opened, first, leaveOpened]
  );

  const { selected, selection } = state;
  const { id: userId } = user;
  const api = useMemo(
    () =>
      workspaceAccess(server, {
        userId,
        signal: controller.signalOf(selection),
        sessionEnded: onSessionEnded,
      }),
    [server, userId, controller, selection, onSessionEnded]
  );

  const drafts = useDrafts();
  const sendUnsaved = useCallback(
    async (signal: AbortSignal, onSending: () => void) => {
      const left = await sendKept(server, userId, signal, onSending);
      // Typed text has no request that could be sent.
      return left && drafts.has(userId)
        ? [...left, 'noteTextKept' as const]
        : left;
    },
    [server, userId, drafts]
  );
  const latestApi = useRef(api);
  latestApi.current = api;
  const settings = useMemo(() => {
    const access = workspaceAccess(server, {
      userId,
      signal: controller.accountSignal,
      sessionEnded: onSessionEnded,
    });
    return new AccountSettingsController({
      api: new AccountSettingsApi(access),
      signal: access.signal,
      onSessionEnded: access.sessionEnded,
      onDatesChanged: () => dateSettingsChanged(latestApi.current),
    });
  }, [server, userId, controller, onSessionEnded]);

  const current = features.find(
    ({ id }) => id === (tab === APPS ? opened : tab)
  );
  const leaveFeature = tab === APPS ? leaveOpened : undefined;
  const Feature = current?.component;
  const chrome = !page && openPages === 0;
  // A tablet, unless another app takes most of its screen.
  const { width } = useWindowDimensions();
  const isWide = width >= theme.mobile.tabletBreakpoint;
  const barItem = ({ id, name, icon }: ConnectedFeature) => ({
    id,
    label: m[name],
    icon,
  });
  const appsItem = {
    id: APPS,
    label: m.navApps,
    icon: 'grid-outline',
  } as const;
  const selectTab = (id: string) => {
    // A second tap on Apps leads back to the list.
    if (id === APPS && tab === APPS) setOpened(null);
    setOpenedFrom(null);
    setTab(id);
  };

  return (
    <TasksProvider value={useMemo(() => ({ controller }), [controller])}>
      <BackSwipe
        enabled={
          openPages > 0 || page !== null || (tab === APPS && opened !== null)
        }
      >
        <View
          style={[styles.shell, { backgroundColor: theme.colors.background }]}
        >
          {isWide ? (
            <SideBar
              workspace={selected}
              items={[...features.map(barItem), appsItem]}
              selected={current?.id ?? APPS}
              inert={!chrome}
              locale={locale}
              onSelect={(id) => {
                if (features.some((item) => item.id === id && !item.daily)) {
                  openFeature(id);
                } else {
                  if (id === APPS) setOpened(null);
                  selectTab(id);
                }
              }}
              onSwitchWorkspace={() => setPage('workspaces')}
              onOpenAccount={() => setPage('account')}
            />
          ) : null}
          <View style={styles.flex}>
            {chrome && !isWide ? (
              <TopBar
                workspace={selected}
                locale={locale}
                onSwitchWorkspace={() => setPage('workspaces')}
                onOpenAccount={() => setPage('account')}
              />
            ) : null}
            {refused ? (
              <SessionRefused
                atTop={!chrome || isWide}
                locale={locale}
                onSignIn={onSignInAgain}
              />
            ) : null}
            {/* Measures again, so that screens add no space for the bars. */}
            <SafeAreaProvider style={styles.flex}>
              <View style={page ? styles.hidden : styles.flex}>
                {!current || !Feature ? (
                  <AppListScreen
                    status="ready"
                    locale={locale}
                    apps={features.map(({ id, name, icon, category }) => ({
                      id,
                      name: m[name],
                      icon,
                      category: category ?? 'work',
                    }))}
                    searchQuery={appQuery}
                    onSearchQueryChange={setAppQuery}
                    onSelectApp={({ id }) => setOpened(id)}
                  />
                ) : selected ? (
                  <Feature
                    // Nothing of an earlier workspace stays on the screen.
                    key={`${current.id}:${selection}`}
                    workspace={selected}
                    api={api}
                    locale={locale}
                    onBack={leaveFeature}
                    onOpenFeature={openFeature}
                  />
                ) : (
                  <NoWorkspacePage
                    title={m[current.name]}
                    controller={controller}
                    state={state}
                    locale={locale}
                    onBack={leaveFeature}
                  />
                )}
              </View>
              {page === 'workspaces' ? (
                <WorkspacesPage
                  controller={controller}
                  state={state}
                  locale={locale}
                  onClose={() => setPage(null)}
                />
              ) : null}
              {page === 'account' ? (
                <AccountPages
                  settings={settings}
                  appearance={appearance}
                  user={user}
                  version={version}
                  locale={locale}
                  onBack={() => setPage(null)}
                  sendUnsaved={sendUnsaved}
                  onSignOut={onSignOut}
                />
              ) : null}
            </SafeAreaProvider>
            {chrome && !isWide ? (
              <TabBar
                items={[...daily.map(barItem), appsItem]}
                selected={tab}
                onSelect={selectTab}
              />
            ) : null}
          </View>
        </View>
      </BackSwipe>
    </TasksProvider>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, flexDirection: 'row' },
  flex: { flex: 1 },
  hidden: { display: 'none' },
});
