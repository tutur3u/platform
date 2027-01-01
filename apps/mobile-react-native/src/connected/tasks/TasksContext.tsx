import React, { createContext, useContext } from 'react';
import { View } from 'react-native';
import type { Locale } from '../../l10n';
import type { TasksController, TasksState } from '../../state/tasks-controller';
import { useTheme } from '../../ui';
import { KeptDataNotice } from '../KeptDataNotice';
import { TaskNoticeBanner } from '../TaskNoticeBanner';

/** The account's tasks, which outlive a single screen. */
export interface AccountTasks {
  readonly controller: TasksController;
  readonly keptData: boolean;
}

const TasksContext = createContext<AccountTasks | null>(null);
export const TasksProvider = TasksContext.Provider;

export function useAccountTasks(): AccountTasks {
  const tasks = useContext(TasksContext);
  if (!tasks) throw new Error('TasksProvider is missing');
  return tasks;
}

/** What the person has to know before anything else. */
export function TaskNotices({
  notice,
  locale,
}: {
  readonly notice: TasksState['notice'];
  readonly locale: Locale;
}) {
  const theme = useTheme();
  const { controller, keptData } = useAccountTasks();
  if (!keptData && !notice) return null;
  return (
    <View
      style={{
        paddingHorizontal: theme.mobile.gutter,
        paddingTop: theme.space['3'],
        gap: theme.space['3'],
      }}
    >
      {notice ? (
        <TaskNoticeBanner
          notice={notice}
          locale={locale}
          onDismiss={controller.dismissNotice}
        />
      ) : null}
      {keptData ? <KeptDataNotice locale={locale} /> : null}
    </View>
  );
}
