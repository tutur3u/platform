'use client';

import type { Workspace } from '@tuturuuu/types';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import {
  AccountIntegrationsPanel,
  AccountManagementSettings,
  AppearanceSettings,
  DomainsManagement,
  KeyboardShortcutsSettings,
  MiraMemorySettings,
  MiraPersonalitySettings,
  NavigationSidebarSettings,
  NotificationSettings,
  ProfileSettingsPanel,
  PublicProfileSettingsPanel,
  SecuritySettings,
  SessionSettings,
  SsoManagement,
  SettingsDialogNativeRoutePanels,
  WorkspaceBillingSettings,
  WorkspaceGeneralSettingsPanel,
  WorkspaceMembersSettingsPanel,
} from './settings-dialog-lazy-panels';

interface SettingsDialogContentProps {
  activeTab: string;
  allowWorkspaceBasicsEdit: boolean;
  canAccessAiProviderKeys: boolean;
  canManageVersionBadge: boolean;
  canManageWorkspaceMembers: boolean;
  canManageWorkspaceRoles: boolean;
  hasBillingPermission: boolean;
  isLoadingWorkspace: boolean;
  linkedProvider?: string;
  setActiveTab: (tab: string) => void;
  user: WorkspaceUser | null;
  workspace: Workspace | null;
  workspaceError: Error | null;
  wsId?: string;
}

export function SettingsDialogContent({
  activeTab,
  allowWorkspaceBasicsEdit,
  canAccessAiProviderKeys,
  canManageVersionBadge,
  canManageWorkspaceMembers,
  canManageWorkspaceRoles,
  hasBillingPermission,
  isLoadingWorkspace,
  linkedProvider,
  setActiveTab,
  user,
  workspace,
  workspaceError,
  wsId,
}: SettingsDialogContentProps) {
  return (
    <>
      {activeTab === 'profile' && user && <ProfileSettingsPanel user={user} />}
      {activeTab === 'public_profile' && user && <PublicProfileSettingsPanel />}
      {activeTab === 'security' && user && (
        <div className="h-full">
          <SecuritySettings
            user={user}
            linkedProvider={linkedProvider}
            onOpenSessions={() => setActiveTab('sessions')}
          />
        </div>
      )}
      {activeTab === 'sessions' && (
        <div className="h-full">
          <SessionSettings />
        </div>
      )}
      {activeTab === 'accounts' && (
        <div className="h-full">
          <AccountManagementSettings />
        </div>
      )}
      {activeTab === 'account_integrations' && user && (
        <div className="h-full">
          <AccountIntegrationsPanel />
        </div>
      )}
      {activeTab === 'appearance' && (
        <div className="h-full">
          <AppearanceSettings canManageVersionBadge={canManageVersionBadge} />
        </div>
      )}
      {activeTab === 'navigation' && (
        <div className="h-full">
          <NavigationSidebarSettings wsId={wsId} user={user} />
        </div>
      )}
      {activeTab === 'notifications' && (
        <div className="h-full">
          <NotificationSettings />
        </div>
      )}
      {activeTab === 'keyboard_shortcuts' && (
        <div className="h-full">
          <KeyboardShortcutsSettings />
        </div>
      )}
      {activeTab === 'mira_personality' && (
        <div className="h-full">
          <MiraPersonalitySettings userId={user?.id} />
        </div>
      )}
      {activeTab === 'mira_memories' && (
        <div className="h-full">
          <MiraMemorySettings wsId={wsId} />
        </div>
      )}
      {activeTab === 'workspace_general' && (
        <WorkspaceGeneralSettingsPanel
          allowWorkspaceBasicsEdit={allowWorkspaceBasicsEdit}
          isLoadingWorkspace={isLoadingWorkspace}
          user={user}
          workspace={workspace}
          workspaceError={workspaceError}
        />
      )}
      {activeTab === 'workspace_members' && (
        <WorkspaceMembersSettingsPanel
          canManageWorkspaceMembers={canManageWorkspaceMembers}
          canManageWorkspaceRoles={canManageWorkspaceRoles}
          currentUserEmail={user?.email ?? null}
          currentUserId={user?.id ?? null}
          isLoadingWorkspace={isLoadingWorkspace}
          workspace={workspace}
          workspaceError={workspaceError}
        />
      )}
      {activeTab === 'workspace_sso' && wsId && (
        <SsoManagement embedded key={wsId} wsId={wsId} />
      )}
      {activeTab === 'workspace_domains' && wsId && (
        <DomainsManagement embedded key={wsId} wsId={wsId} />
      )}
      {activeTab === 'workspace_billing' && wsId && hasBillingPermission && (
        <div className="h-full">
          <WorkspaceBillingSettings wsId={wsId} />
        </div>
      )}
      {wsId &&
        (activeTab !== 'ai_provider_keys' || canAccessAiProviderKeys) && (
          <SettingsDialogNativeRoutePanels
            activeTab={activeTab}
            currentUserEmail={user?.email ?? null}
            setActiveTab={setActiveTab}
            wsId={wsId}
          />
        )}
    </>
  );
}
