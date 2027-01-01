import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { AccountUser } from '../../auth/auth-service';
import { AccountSettingsApi } from '../../data/account-settings-api';
import { CanaryInvitationApi } from '../../data/canary-invitation-api';
import {
  keptWork,
  type ServerAccess,
  workspaceAccess,
} from '../../data/workspace-access';
import { AppListScreen } from '../../features/apps/AppListScreen';
import { getMessages, type Locale } from '../../l10n';
import { AccountSettingsController } from '../../state/account-settings-controller';
import type { AppearanceStore } from '../../state/appearance-store';
import { dateSettingsChanged } from '../../state/calendar-controller';
import { CanaryController } from '../../state/canary-controller';
import type { TasksController } from '../../state/tasks-controller';
import { useTheme } from '../../ui';
import { AccountPages } from '../account/AccountPages';
import { CanaryPage } from '../account/CanaryPage';
import { TasksProvider } from '../tasks/TasksContext';
import { BackSwipe } from './BackSwipe';
import { backSteps, setShellStep } from './backSteps';
import type { ConnectedFeature } from './features';
import { NoWorkspacePage } from './NoWorkspacePage';
import { SessionRefused } from './SessionRefused';
import { SignInHoldContext } from './signInHold';
import { TabBar } from './TabBar';
import { TopBar } from './TopBar';
import { useReload } from './useReload';
import { WorkspacesPage } from './WorkspacesPage';

const APPS = 'apps';

export interface ShellProps {
  readonly user: AccountUser;
  readonly controller: TasksController;
  readonly server: ServerAccess;
  readonly appearance: AppearanceStore;
  readonly features: readonly ConnectedFeature[];
  readonly keptData: boolean;
  readonly version: { readonly name: string; readonly build: string };
  readonly locale: Locale;
  readonly onSessionEnded: () => void;
  /** Opens the sign-in, also while unsaved text is open. */
  readonly onSignInAgain: () => void;
  readonly onSignOut: () => void;
  /** A link asked for the invitation to desktop Canary. */
  readonly canaryAsked: boolean;
  readonly onCanaryOpened: () => void;
}

/** Everything one signed-in account sees. Another account gets a new one. */
export function Shell({
  user,
  controller,
  server,
  appearance,
  features,
  keptData,
  version,
  locale,
  onSessionEnded,
  onSignInAgain,
  onSignOut,
  canaryAsked,
  onCanaryOpened,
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
  /**
   * Over any other page, which keeps what was typed there. `id` is the invitation
   * that the person was told about, and every visit reads the server anew.
   */
  const [canaryVisit, setCanaryVisit] = useState<{
    readonly id: string | null;
    readonly visit: number;
  } | null>(null);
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

  const unsaved = useCallback((id: string) => keptWork(server, id), [server]);
  const latestApi = useRef(api);
  latestApi.current = api;
  const { settings, canary } = useMemo(() => {
    const access = workspaceAccess(server, {
      userId,
      signal: controller.accountSignal,
      sessionEnded: onSessionEnded,
    });
    const account = {
      signal: access.signal,
      onSessionEnded: access.sessionEnded,
    };
    return {
      settings: new AccountSettingsController({
        ...account,
        api: new AccountSettingsApi(access),
        onDatesChanged: () => dateSettingsChanged(latestApi.current),
      }),
      canary: new CanaryController({
        ...account,
        api: new CanaryInvitationApi(access, userId),
      }),
    };
  }, [server, userId, controller, onSessionEnded]);
  const { status: canaryStatus } = useSyncExternalStore(
    canary.subscribe,
    canary.getSnapshot
  );
  const openCanary = useCallback(
    (id: string | null) => {
      canary.expire();
      setCanaryVisit((last) => ({ id, visit: (last?.visit ?? 0) + 1 }));
    },
    [canary]
  );
  useReload(canary.load, {
    onlyOnReturn: true,
    paused: canaryVisit !== null,
  });
  useEffect(() => {
    if (!canaryAsked) return;
    // A link carries no ID, so the page shows whichever invitation is open.
    openCanary(null);
    onCanaryOpened();
  }, [canaryAsked, onCanaryOpened, openCanary]);
  const isInvited = canaryStatus?.invitation?.state === 'invited';
  const canaryText = isInvited
    ? m.canaryInvited
    : canaryStatus?.access
      ? m.canaryHasAccess
      : canaryStatus?.invitation
        ? canaryStatus.invitation.state === 'active'
          ? m.canaryAccepted
          : m.canaryUnknown
        : null;

  const current = features.find(
    ({ id }) => id === (tab === APPS ? opened : tab)
  );
  const leaveFeature = tab === APPS ? leaveOpened : undefined;
  const Feature = current?.component;
  const chrome = !page && openPages === 0;

  return (
    <TasksProvider
      value={useMemo(() => ({ controller, keptData }), [controller, keptData])}
    >
      <BackSwipe
        enabled={
          openPages > 0 || page !== null || (tab === APPS && opened !== null)
        }
      >
        <View
          style={[styles.flex, { backgroundColor: theme.colors.background }]}
        >
          {chrome ? (
            <TopBar
              workspace={selected}
              locale={locale}
              onSwitchWorkspace={() => setPage('workspaces')}
              onOpenAccount={() => setPage('account')}
              news={isInvited ? m.canaryInvited : null}
            />
          ) : null}
          {refused ? (
            <SessionRefused
              atTop={!chrome}
              locale={locale}
              onSignIn={onSignInAgain}
            />
          ) : null}
          {/* Measures again, so that screens add no space for the bars. */}
          <SafeAreaProvider style={styles.flex}>
            <View style={page || canaryVisit ? styles.hidden : styles.flex}>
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
              <View style={canaryVisit ? styles.hidden : styles.flex}>
                <WorkspacesPage
                  controller={controller}
                  state={state}
                  locale={locale}
                  onClose={() => setPage(null)}
                />
              </View>
            ) : null}
            {page === 'account' ? (
              <View style={canaryVisit ? styles.hidden : styles.flex}>
                <AccountPages
                  settings={settings}
                  appearance={appearance}
                  user={user}
                  keptData={keptData}
                  version={version}
                  locale={locale}
                  onBack={() => setPage(null)}
                  unsaved={unsaved}
                  onSignOut={onSignOut}
                  canary={canaryText}
                  onOpenCanary={() =>
                    openCanary(canaryStatus?.invitation?.id ?? null)
                  }
                />
              </View>
            ) : null}
            {canaryVisit ? (
              <CanaryPage
                key={canaryVisit.visit}
                canary={canary}
                invitationId={canaryVisit.id}
                email={user.email}
                webBase={server.apiBase}
                locale={locale}
                onClose={() => setCanaryVisit(null)}
              />
            ) : null}
          </SafeAreaProvider>
          {chrome ? (
            <TabBar
              items={[
                ...daily.map(({ id, name, icon }) => ({
                  id,
                  label: m[name],
                  icon,
                })),
                { id: APPS, label: m.navApps, icon: 'grid-outline' },
              ]}
              selected={tab}
              onSelect={(id) => {
                // A second tap on Apps leads back to the list.
                if (id === APPS && tab === APPS) setOpened(null);
                setOpenedFrom(null);
                setTab(id);
              }}
            />
          ) : null}
        </View>
      </BackSwipe>
    </TasksProvider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: 'none' },
});
