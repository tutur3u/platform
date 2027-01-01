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
import { LISTED_ENTRIES } from '../../state/habit-entry-controller';
import {
  HabitsController,
  type OpenHabit,
} from '../../state/habits-controller';
import { EmptyState, Screen } from '../../ui';
import { readProblem, screenStatus } from '../requestMessages';
import type { FeatureProps } from '../shell/features';
import { useReload } from '../shell/useReload';
import { HabitEntryPage } from './HabitEntryPage';
import { HabitFormPage } from './HabitFormPage';
import { toHabitDetail, toHabitItem } from './habitItems';
import {
  entryChangeProblem,
  habitChangeProblem,
  habitReadProblem,
} from './habitMessages';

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
        () => api.newId().toLowerCase(),
        api.sessionEnded
      )
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const [query, setQuery] = useState('');
  const { load, failure, habits, userId, open, form, habitForm, problem } =
    state;

  useEffect(() => {
    controller.start();
    return controller.dispose;
  }, [controller]);
  const { refreshing, refresh } = useReload(controller.refresh, {
    paused: form !== null || habitForm !== null,
  });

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
    () => (habits ?? []).map((row) => toHabitItem(row, clock(), locale)),
    [clock, habits, locale]
  );

  if (form) {
    return (
      <HabitEntryPage
        form={form}
        scopeKey={workspace.id}
        clock={clock}
        locale={locale}
        watch={controller.watch}
        onClose={controller.closeForm}
      />
    );
  }

  if (habitForm) {
    return (
      <HabitFormPage
        form={habitForm}
        scopeKey={workspace.id}
        shared={!workspace.personal}
        clock={clock}
        locale={locale}
        watch={controller.watch}
        onClose={controller.closeHabitForm}
      />
    );
  }

  if (open) {
    return (
      <HabitPage
        open={open}
        userId={userId}
        workspace={workspace}
        clock={clock}
        locale={locale}
        onBack={controller.closeHabit}
        onEdit={() => controller.openHabitForm(open.id)}
        onArchive={async () => {
          const left = await controller.archiveHabit(open.id);
          if (left) throw new Error(habitChangeProblem(left, locale));
        }}
        onLogEntry={() => controller.openForm(open.id)}
        onEditEntry={(id) => controller.openForm(open.id, id)}
        onDeleteEntry={async (id) => {
          const left = await controller.deleteEntry(open.id, id);
          if (left) throw new Error(entryChangeProblem(left, locale));
        }}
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
        problem
          ? entryChangeProblem(problem, locale)
          : habits && failure && failure !== 'offline'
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
      onCreateHabit={habits ? () => controller.openHabitForm(null) : undefined}
      onQuickCheck={({ id }) => controller.checkOff(id)}
      onStartLog={({ id }) => controller.openForm(id)}
      onOpenHabit={({ id }) => controller.openHabit(id)}
      refreshing={refreshing}
      onRefresh={refresh}
      onRetry={() => {
        controller.dismissProblem();
        refresh();
      }}
      onBack={onBack}
    />
  );
}

function HabitPage({
  open,
  userId,
  workspace,
  clock,
  locale,
  onBack,
  onEdit,
  onArchive,
  onLogEntry,
  onEditEntry,
  onDeleteEntry,
  refreshing,
  onRefresh,
}: {
  readonly open: OpenHabit;
  readonly userId: string;
  readonly workspace: FeatureProps['workspace'];
  readonly clock: () => HabitClock;
  readonly locale: Locale;
  readonly onBack: () => void;
  readonly onEdit: () => void;
  readonly onArchive: () => Promise<void>;
  readonly onLogEntry: () => void;
  readonly onEditEntry: (id: string) => void;
  readonly onDeleteEntry: (id: string) => Promise<void>;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
}) {
  const m = getMessages(locale);
  const { detail, failure, load, total } = open;
  const tracker = useMemo(
    () => detail && toHabitDetail(detail, total, userId, clock(), locale),
    [detail, total, userId, clock, locale]
  );
  const problem = failure ? habitReadProblem(failure, locale) : undefined;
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
        detail && detail.entries.length >= LISTED_ENTRIES
          ? formatMessage(m.habitsLatestOnly, { count: LISTED_ENTRIES })
          : null
      }
      onBack={onBack}
      onEditTracker={onEdit}
      onArchiveTracker={onArchive}
      onLogEntry={onLogEntry}
      onEditEntry={onEditEntry}
      onDeleteEntry={onDeleteEntry}
      refreshing={refreshing}
      onRefresh={onRefresh}
      onRetry={onRefresh}
    />
  );
}
