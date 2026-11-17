import type { SatelliteWorkspaceSettingsPanel } from './workspace-settings-panels';

export function loadSatelliteWorkspaceSettingsPanel(): Promise<{
  SatelliteWorkspaceSettingsPanel: typeof SatelliteWorkspaceSettingsPanel;
}>;
