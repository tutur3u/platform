import React, {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { BackHandler, View } from 'react-native';
import { HabitsApi } from '../../data/habits-api';
import { WorkspaceRequests } from '../../data/workspace-requests';
import { resolveDefaultTimeZone } from '../../features/habits/habitEntryModel';
import { HabitDetailScreen } from '../../features/habits/HabitDetailScreen';
import { HabitsScreen } from '../../features/habits/HabitsScreen';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { HabitClock } from '../../logic/habits';
import {
  HabitsController,
  type OpenHabit,
} from '../../state/habits-controller';
import { EmptyState, Screen } from '../../ui';
import { readProblem, screenStatus } from '../requestMessages';
import type { FeatureProps } from '../shell/features';
import { useReload } from '../shell/useReload';
import { LATEST_ENTRIES, toHabitDetail, toHabitItem } from './habitItems';

const phoneClock = (): HabitClock => ({
  now: new Date(),
  timeZone: resolveDefaultTimeZone(),
});

/** The person's habits in one workspace, and one habit with its history. */
export function HabitsFeature({
  workspace,
  api,
  locale,
  onBack,
  clock = phoneClock,
}: FeatureProps & { readonly clock?: () => HabitClock }) {
  const m = getMessages(locale);
  const [controller] = useState(
    () =>
      new HabitsController(
        workspace.id,
        new HabitsApi(new WorkspaceRequests({ ...api, base: api.tasksBase })),
        clock,
        api.sessionEnded
      )
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const [query, setQuery] = useState('');
  const { load, failure, habits, userId, open } = state;

  useEffect(() => {
    controller.start();
    return controller.dispose;
  }, [controller]);
  const { refreshing, refresh } = useReload(controller.refresh);

  const isOpen = open !== null;
  useEffect(() => {
    if (!isOpen) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        controller.closeHabit();
        return true;
      }
    );
    return () => subscription.remove();
  }, [controller, isOpen]);

  const items = useMemo(
    () => (habits ?? []).map((row) => toHabitItem(row, locale)),
    [habits, locale]
  );

  if (open) {
    return (
      <HabitPage
        open={open}
        userId={userId}
        workspace={workspace}
        timeZone={clock().timeZone}
        locale={locale}
        onBack={controller.closeHabit}
        refreshing={refreshing}
        onRefresh={refresh}
      />
    );
  }

  if (failure === 'notEnabled') {
    return (
      <Screen title={m.habitsTitle} onBack={onBack} backLabel={m.navBack}>
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <EmptyState
            icon="checkmark-circle-outline"
            title={m.habitsNotEnabled}
          />
        </View>
      </Screen>
    );
  }

  return (
    <HabitsScreen
      status={screenStatus(load, failure, habits !== null)}
      offline={failure === 'offline'}
      errorBanner={
        habits && failure && failure !== 'offline'
          ? readProblem(failure, locale)
          : null
      }
      errorDescription={failure ? readProblem(failure, locale) : undefined}
      locale={locale}
      tabs={['overview']}
      activeTab="overview"
      onTabChange={() => {}}
      searchQuery={query}
      onSearchChange={setQuery}
      habits={items}
      onOpenHabit={({ id }) => controller.openHabit(id)}
      refreshing={refreshing}
      onRefresh={refresh}
      onRetry={refresh}
      onBack={onBack}
    />
  );
}

const gone = { gone: 'habitGone' } as const;

function HabitPage({
  open,
  userId,
  workspace,
  timeZone,
  locale,
  onBack,
  refreshing,
  onRefresh,
}: {
  readonly open: OpenHabit;
  readonly userId: string;
  readonly workspace: FeatureProps['workspace'];
  readonly timeZone: string;
  readonly locale: Locale;
  readonly onBack: () => void;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}) {
  const m = getMessages(locale);
  const { detail, failure, load, total } = open;
  const tracker = useMemo(
    () => detail && toHabitDetail(detail, total, userId, timeZone, locale),
    [detail, total, userId, timeZone, locale]
  );
  const problem = failure ? readProblem(failure, locale, gone) : undefined;
  return (
    <HabitDetailScreen
      status={screenStatus(load, failure, detail !== null)}
      scopeKey={workspace.id}
      offline={failure === 'offline'}
      errorBanner={detail && failure !== 'offline' ? problem : null}
      errorDescription={problem}
      locale={locale}
      tracker={tracker}
      isPersonalWorkspace={workspace.personal}
      entriesNotice={
        detail && detail.entries.length >= LATEST_ENTRIES
          ? formatMessage(m.habitsLatestOnly, { count: LATEST_ENTRIES })
          : null
      }
      onBack={onBack}
      refreshing={refreshing}
      onRefresh={onRefresh}
      onRetry={onRefresh}
    />
  );
}
