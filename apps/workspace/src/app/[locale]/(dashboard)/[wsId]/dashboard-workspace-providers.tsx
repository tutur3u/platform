'use client';

import { RealtimeLogProvider } from '@tuturuuu/supabase/next/realtime-log-provider';
import { TaskDialogProvider } from '@tuturuuu/tasks-ui/tu-do/providers/task-dialog-provider';
import { WorkspacePresenceProvider } from '@tuturuuu/tasks-ui/tu-do/providers/workspace-presence-provider';
import type { WorkspaceProductTier } from '@tuturuuu/types';
import type { ComponentType, ReactNode } from 'react';
import { useLazyClientComponent } from '@/hooks/use-lazy-client-component';
import { preloadTaskDialogManager } from './task-dialog-manager-loader';

type PersonalWorkspaceCollaborationBannerComponent = ComponentType<{
  wsId: string;
}>;

interface DashboardWorkspaceProvidersProps {
  children: ReactNode;
  enablePresence: boolean;
  isPersonalWorkspace: boolean;
  showPersonalWorkspaceCollaborationBanner: boolean;
  tier: WorkspaceProductTier | null;
  wsId: string;
}

function loadPersonalWorkspaceCollaborationBanner(): Promise<PersonalWorkspaceCollaborationBannerComponent> {
  return import('@tuturuuu/ui/custom/personal-workspace-toast').then(
    (module) => module.PersonalWorkspaceToast
  );
}

export function DashboardWorkspaceProviders({
  children,
  enablePresence,
  isPersonalWorkspace,
  showPersonalWorkspaceCollaborationBanner,
  tier,
  wsId,
}: DashboardWorkspaceProvidersProps) {
  const PersonalWorkspaceCollaborationBanner = useLazyClientComponent(
    loadPersonalWorkspaceCollaborationBanner,
    showPersonalWorkspaceCollaborationBanner
  );
  const TaskDialogManager = useLazyClientComponent(preloadTaskDialogManager);

  return (
    <RealtimeLogProvider wsId={wsId}>
      <WorkspacePresenceProvider
        wsId={wsId}
        tier={tier}
        enabled={enablePresence}
      >
        <TaskDialogProvider isPersonalWorkspace={isPersonalWorkspace}>
          {PersonalWorkspaceCollaborationBanner && (
            <PersonalWorkspaceCollaborationBanner wsId={wsId} />
          )}
          {children}
          {TaskDialogManager && <TaskDialogManager wsId={wsId} />}
        </TaskDialogProvider>
      </WorkspacePresenceProvider>
    </RealtimeLogProvider>
  );
}
