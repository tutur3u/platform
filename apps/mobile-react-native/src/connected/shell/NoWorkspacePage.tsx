import React from 'react';
import { getMessages, type Locale } from '../../l10n';
import type { TasksController, TasksState } from '../../state/tasks-controller';
import { Screen, ScreenStateGate } from '../../ui';
import { failureLine, screenStatus } from '../loadStatus';
import { TaskNotices } from '../tasks/TasksContext';

/** In place of a feature while there is no workspace to open it in. */
export function NoWorkspacePage({
  title,
  controller,
  state,
  locale,
  onBack,
}: {
  readonly title: string;
  readonly controller: TasksController;
  readonly state: TasksState;
  readonly locale: Locale;
  readonly onBack?: () => void;
}) {
  const m = getMessages(locale);
  const { workspacesLoad, workspacesFailure: failure } = state;
  const status = screenStatus(workspacesLoad, failure, false);
  return (
    <Screen title={title} onBack={onBack} backLabel={m.navBack}>
      <TaskNotices notice={state.notice} locale={locale} />
      <ScreenStateGate
        status={status === 'ready' ? 'empty' : status}
        offline={failure === 'offline'}
        emptyIcon="business-outline"
        onRetry={() => void controller.refresh()}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.workspaceSelectEmpty,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: failureLine(failure, locale),
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {null}
      </ScreenStateGate>
    </Screen>
  );
}
