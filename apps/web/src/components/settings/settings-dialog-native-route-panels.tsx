'use client';

import { AiProviderKeysPanel } from './ai-provider-keys/ai-provider-keys-panel';
import { NativePanelFrame } from './settings-dialog-native-panel-utils';
import {
  WORKSPACE_ADMIN_NATIVE_TABS,
  WorkspaceAdminNativeSettingsPanels,
} from './settings-dialog-native-admin-panels';

interface SettingsDialogNativeRoutePanelsProps {
  activeTab: string;
  currentUserEmail: string | null;
  setActiveTab: (tab: string) => void;
  wsId: string;
}

export const SETTINGS_DIALOG_NATIVE_ROUTE_TABS = new Set([
  ...WORKSPACE_ADMIN_NATIVE_TABS,
  'ai_provider_keys',
]);

export function SettingsDialogNativeRoutePanels({
  activeTab,
  setActiveTab,
  wsId,
}: SettingsDialogNativeRoutePanelsProps) {
  if (!SETTINGS_DIALOG_NATIVE_ROUTE_TABS.has(activeTab)) return null;
  if (activeTab === 'ai_provider_keys') {
    return (
      <NativePanelFrame activeTab={activeTab}>
        <AiProviderKeysPanel wsId={wsId} />
      </NativePanelFrame>
    );
  }

  return (
    <WorkspaceAdminNativeSettingsPanels
      activeTab={activeTab}
      setActiveTab={setActiveTab}
      wsId={wsId}
    />
  );
}
