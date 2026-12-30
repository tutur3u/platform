import React, { useState } from 'react';
import {
  type WorkspaceItem,
  WorkspaceSwitcherScreen,
} from '../../features/workspace/WorkspaceSwitcherScreen';
import type { Locale } from '../../l10n';
import { isSystemWorkspace, workspaceInitials } from '../../logic/workspace';
import type { TasksController, TasksState } from '../../state/tasks-controller';
import { failureLine, screenStatus } from '../loadStatus';
import { workspaceLabel } from '../workspaceLabel';

/** Chooses the workspace for every feature. */
export function WorkspacesPage({
  controller,
  state,
  locale,
  onClose,
}: {
  readonly controller: TasksController;
  readonly state: TasksState;
  readonly locale: Locale;
  readonly onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const { selected, workspaces, workspacesFailure: failure } = state;
  const known = workspaces.length > 0;
  return (
    <WorkspaceSwitcherScreen
      status={screenStatus(state.workspacesLoad, failure, known)}
      offline={failure === 'offline'}
      errorBanner={
        known && failure !== 'offline' ? failureLine(failure, locale) : null
      }
      errorDescription={failureLine(failure, locale)}
      locale={locale}
      workspaces={workspaces.map((workspace): WorkspaceItem => {
        const name = workspaceLabel(workspace, locale);
        return {
          id: workspace.id,
          name,
          kind: isSystemWorkspace(workspace)
            ? 'system'
            : workspace.personal
              ? 'personal'
              : 'team',
          avatarUrl: workspace.avatarUrl,
          initials: workspaceInitials(name),
        };
      })}
      currentWorkspaceId={selected?.id ?? null}
      searchQuery={query}
      onSearchQueryChange={setQuery}
      onSelectWorkspace={({ id }) => {
        const next = workspaces.find((item) => item.id === id);
        if (next && next.id !== selected?.id) void controller.select(next);
        onClose();
      }}
      onBack={onClose}
      onRetry={() => void controller.refresh()}
    />
  );
}
