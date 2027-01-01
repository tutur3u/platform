import React, {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { BackHandler, View } from 'react-native';
import { HabitsApi } from '../../data/habits-api';
import type { WaitingEntry } from '../../data/kept-entries';
import { WorkspaceRequests } from '../../data/workspace-requests';
import { resolveDefaultTimeZone } from '../../features/habits/habitEntryModel';
import { HabitDetailScreen } from '../../features/habits/HabitDetailScreen';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { HabitClock } from '../../logic/habits';
import { HabitDay } from '../../state/habit-day';
import { LISTED_ENTRIES } from '../../state/habit-entry-controller';
import { HabitHistory } from '../../state/habit-history';
import {
  HabitsController,
  type OpenHabit,
} from '../../state/habits-controller';
import { Banner, EmptyState, Screen } from '../../ui';
import { screenStatus } from '../requestMessages';
import type { FeatureProps } from '../shell/features';
import { useReload } from '../shell/useReload';
import { workspaceLabel } from '../workspaceLabel';
import { ArchivedHabitsPage } from './ArchivedHabitsPage';
import { HabitEntryPage } from './HabitEntryPage';
import { HabitFormPage } from './HabitFormPage';
import { HabitsDayPage } from './day/HabitsDayPage';
import { shownTotal, toHabitDetail } from './habitItems';
import {
  entryChangeProblem,
  habitChangeProblem,
  habitReadProblem,
} from './habitMessages';
import { WaitingPanel } from './WaitingPanel';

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
  const [{ controller, history, actions }] = useState(() => {
    const service = new HabitsApi(
      new WorkspaceRequests({ ...api, base: api.tasksBase })
    );
    const newId = () => api.newId().toLowerCase();
    const kept = api.keptEntries.for(api.userId, workspace.id);
    const days = new HabitHistory(workspace.id, service);
    const habitsOf = new HabitsController(
      workspace.id,
      service,
      clock,
      newId,
      api.sessionEnded,
      kept,
      days
    );
    return {
      controller: habitsOf,
      history: days,
      actions: new HabitDay({
        workspaceId: workspace.id,
        api: service,
        clock,
        newId,
        kept,
        habits: habitsOf,
        history: days,
      }),
    };
  });
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  /** Null is today. It stays while a form or a habit is open. */
  const [day, setDay] = useState<string | null>(null);
  const {
    failure,
    habits,
    userId,
    open,
    form,
    formDay,
    habitForm,
    archived,
    waiting,
    undoing,
  } = state;

  useEffect(() => {
    controller.start();
    actions.start();
    return () => {
      actions.dispose();
      controller.dispose();
    };
  }, [controller, actions]);
  const { refreshing, refresh } = useReload(controller.refresh, {
    paused: form !== null || habitForm !== null || archived !== null,
  });

  // What the person asks for also reads the days that look unchanged.
  const refreshAll = () => {
    history.expire();
    refresh();
  };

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

  if (form) {
    return (
      <HabitEntryPage
        form={form}
        day={formDay}
        scopeKey={workspace.id}
        shared={!workspace.personal}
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

  if (archived) {
    return (
      <ArchivedHabitsPage
        archived={archived}
        shared={!workspace.personal}
        timeZone={clock().timeZone}
        locale={locale}
        watch={controller.watch}
        onClose={controller.closeArchived}
      />
    );
  }

  if (open) {
    return (
      <HabitPage
        open={open}
        waiting={waiting}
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
    <HabitsDayPage
      controller={controller}
      history={history}
      actions={actions}
      chosenDay={day}
      onChangeDay={setDay}
      workspace={workspaceLabel(workspace, locale)}
      clock={clock}
      locale={locale}
      refreshing={refreshing}
      onRefresh={refreshAll}
      onBack={onBack}
      notice={
        <>
          {/* One tap logs from here, without another page that says so. */}
          {workspace.personal ? null : <Banner title={m.habitsSharedList} />}
          <WaitingPanel
            waiting={[...waiting, ...undoing]}
            habits={habits}
            locale={locale}
            onReview={controller.reviewWaiting}
            onRetry={controller.retryWaiting}
            onDelete={controller.dropWaiting}
          />
        </>
      }
    />
  );
}

function HabitPage({
  open,
  waiting,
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
  readonly waiting: readonly WaitingEntry[];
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
    () =>
      detail &&
      toHabitDetail(
        detail,
        shownTotal(detail.tracker, total, waiting, clock()),
        userId,
        clock(),
        locale
      ),
    [detail, total, waiting, userId, clock, locale]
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
