import type {
  Workspace,
  WorkspaceCalendarGoogleTokenClient,
} from '@tuturuuu/types';
import { CalendarSyncProvider } from '@tuturuuu/ui/hooks/use-calendar-sync';
import { cn } from '@tuturuuu/utils/format';
import type { ComponentType } from 'react';
import type { CalendarConnection } from '../../../hooks/calendar-connection-types';
import type { CalendarView } from '../../../hooks/use-view-transition';
import type { ExtendedWorkspaceTask } from '../time-tracker/types';
import {
  CalendarClientPage,
  type CalendarHeaderActionsComponent,
} from './calendar-client-page';

export interface CalendarTasksSidebarProps {
  defaultPlanPanelOpen?: boolean;
  locale: string;
  resolvedWsId: string;
  /** Null when the tasks could not be loaded. */
  tasks?: ExtendedWorkspaceTask[] | null;
  userId: string;
}

export type CalendarTasksSidebarComponent =
  ComponentType<CalendarTasksSidebarProps>;

interface CalendarPageShellProps {
  calendarConnections: CalendarConnection[] | null;
  /** Plan panel state read from its cookie on the server. */
  defaultPlanPanelOpen?: boolean;
  enableSmartScheduling: boolean;
  experimentalGoogleToken?: WorkspaceCalendarGoogleTokenClient | null;
  initialEventId?: string;
  HeaderActions: CalendarHeaderActionsComponent;
  locale: string;
  /** Null when the tasks could not be loaded. */
  smartSchedulingTasks?: ExtendedWorkspaceTask[] | null;
  userId: string;
  workspace: Workspace;
  TasksSidebar: CalendarTasksSidebarComponent;
  externalState?: {
    availableViews: { value: string; label: string; disabled?: boolean }[];
    date: Date;
    setDate: React.Dispatch<React.SetStateAction<Date>>;
    setView: React.Dispatch<React.SetStateAction<CalendarView>>;
    view: CalendarView;
  };
  manageCalendarSyncProvider?: boolean;
  showConnectionsManager?: boolean;
  className?: string;
}

export function CalendarPageShell({
  calendarConnections,
  defaultPlanPanelOpen,
  enableSmartScheduling,
  experimentalGoogleToken,
  initialEventId,
  HeaderActions,
  locale,
  smartSchedulingTasks = [],
  userId,
  workspace,
  TasksSidebar,
  externalState,
  manageCalendarSyncProvider = true,
  showConnectionsManager = true,
  className,
}: CalendarPageShellProps) {
  const content = (
    <div className={cn('flex h-[calc(100dvh-2rem)] min-w-0', className)}>
      <CalendarClientPage
        experimentalGoogleToken={experimentalGoogleToken}
        initialEventId={initialEventId}
        workspace={workspace}
        enableSmartScheduling={enableSmartScheduling}
        externalState={externalState}
        HeaderActions={HeaderActions}
        showConnectionsManager={showConnectionsManager}
      />
      {enableSmartScheduling && (
        <TasksSidebar
          defaultPlanPanelOpen={defaultPlanPanelOpen}
          resolvedWsId={workspace.id}
          locale={locale}
          userId={userId}
          tasks={smartSchedulingTasks}
        />
      )}
    </div>
  );

  if (!manageCalendarSyncProvider) return content;

  return (
    <CalendarSyncProvider
      wsId={workspace.id}
      experimentalGoogleToken={experimentalGoogleToken}
      initialCalendarConnections={calendarConnections || []}
    >
      {content}
    </CalendarSyncProvider>
  );
}

export default CalendarPageShell;
