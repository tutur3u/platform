import React, { useState, useSyncExternalStore } from 'react';
import { RefreshControl } from 'react-native';
import { DashboardScreen } from '../../features/dashboard/DashboardScreen';
import type { HomeLayout } from '../../features/dashboard/homeLayout';
import { getMessages } from '../../l10n';
import { wallToEpochPseudoMs } from '../../logic/calendar';
import type { FeatureProps } from '../shell/features';
import { TaskNotices, useAccountTasks } from '../tasks/TasksContext';
import {
  type HomeCardData,
  useEventsCard,
  useHabitsCard,
  useTasksCard,
} from './cards';
import { DayBars } from './DayBars';
import { FinishedCard } from './FinishedCard';
import { HomeCard } from './HomeCard';

const layout: HomeLayout = [
  { id: 'calendar', wide: false },
  { id: 'tasks', wide: false },
  { id: 'habits', wide: true },
];
const readOnly = { scope: 'connected', load: async () => layout };

/** Today in one workspace. Every card reads and fails by itself. */
export function HomeFeature({
  workspace,
  api,
  locale,
  onBack,
  onOpenFeature,
}: FeatureProps) {
  const m = getMessages(locale);
  const { controller } = useAccountTasks();
  const { notice } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const tasks = useTasksCard(locale, 0);
  const events = useEventsCard(api, workspace.id, locale, 1);
  const habits = useHabitsCard(api, workspace.id, locale, 2);
  const cards = [tasks, events, habits];
  const [pulls, setPulls] = useState(0);

  const card = (
    { state, refresh }: HomeCardData,
    id: 'tasks' | 'calendar' | 'habits',
    name: string,
    empty: string
  ) => (
    <HomeCard
      state={state}
      name={name}
      empty={empty}
      locale={locale}
      testID={`home-${id}`}
      onOpen={() => onOpenFeature?.(id)}
      onRetry={refresh}
    />
  );
  // The day of the events, which can be another one than the phone's.
  const { today, week } = events;

  return (
    <DashboardScreen
      status="ready"
      locale={locale}
      hourOfDay={today.hour}
      dateLabel={new Intl.DateTimeFormat(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      }).format(wallToEpochPseudoMs(today))}
      notice={<TaskNotices notice={notice} locale={locale} />}
      home={{
        preferences:
          api.homeLayout?.(api.userId, workspace.id, layout) ?? readOnly,
        cards: {
          tasks: card(tasks, 'tasks', m.homeCardsTasks, m.homeTodayEmpty),
          calendar: card(
            events,
            'calendar',
            m.homeCardsCalendar,
            m.homeNoMoreEvents
          ),
          'week-ahead': (
            <HomeCard
              state={week}
              name={m.homeCardsWeekAhead}
              empty={m.homeWeekAheadEmpty}
              locale={locale}
              testID="home-week-ahead"
              onOpen={() => onOpenFeature?.('calendar')}
              onRetry={events.refresh}
            >
              {week.days.length > 0 ? (
                <DayBars
                  state={week}
                  name={m.homeCardsWeekAhead}
                  testID="home-week-ahead"
                  onOpen={() => onOpenFeature?.('calendar')}
                />
              ) : null}
            </HomeCard>
          ),
          'tasks-week': (
            <FinishedCard
              api={api}
              workspace={workspace}
              locale={locale}
              pulls={pulls}
              turn={3}
              onOpen={() => onOpenFeature?.('tasks')}
            />
          ),
          habits: card(habits, 'habits', m.homeCardsHabits, m.homeHabitsNone),
        },
      }}
      onBack={onBack}
      refreshControl={
        <RefreshControl
          refreshing={cards.some(({ refreshing }) => refreshing)}
          onRefresh={() => {
            for (const { refresh } of cards) refresh();
            setPulls(pulls + 1);
          }}
        />
      }
    />
  );
}
