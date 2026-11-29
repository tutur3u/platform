'use client';

import { lazy } from 'react';

// Panels suspend into the settings shell's panel boundary. A transition keeps
// the current panel on screen while the next one loads, so a panel never adds
// its own boundary, which would replace that panel with a loading state.

export const AccountIntegrationsPanel = lazy(() =>
  import('@tuturuuu/satellite/account-integrations-panel').then((module) => ({
    default: module.AccountIntegrationsPanel,
  }))
);
export const AccountManagementSettings = lazy(
  () => import('./account/account-management-settings')
);
export const AppearanceSettings = lazy(() => import('./appearance-settings'));
export const SsoManagement = lazy(() =>
  import('../../app/[locale]/(dashboard)/[wsId]/(workspace-settings)/sso/sso-management').then(
    (module) => ({ default: module.SsoManagement })
  )
);
export const DomainsManagement = lazy(() =>
  import('../../app/[locale]/(dashboard)/[wsId]/(workspace-settings)/domains/domains-management').then(
    (module) => ({ default: module.DomainsManagement })
  )
);
export const PublicProfileSettingsPanel = lazy(() =>
  import('@tuturuuu/satellite/public-profile-panel').then((module) => ({
    default: module.PublicProfileSettingsPanel,
  }))
);
export const KeyboardShortcutsSettings = lazy(() =>
  import('./keyboard-shortcuts-settings').then((module) => ({
    default: module.KeyboardShortcutsSettings,
  }))
);
export const NavigationSidebarSettings = lazy(
  () => import('./sidebar-settings')
);
export const NotificationSettings = lazy(
  () => import('./account/notification-settings')
);
export const ProfileSettingsPanel = lazy(() =>
  import('./settings-dialog-profile-panel').then((module) => ({
    default: module.ProfileSettingsPanel,
  }))
);
export const SecuritySettings = lazy(
  () => import('./account/security-settings')
);
export const SessionSettings = lazy(() => import('./account/session-settings'));
export const WorkspaceBillingSettings = lazy(
  () => import('./workspace/billing-settings')
);
export const WorkspaceGeneralSettingsPanel = lazy(() =>
  import('./settings-dialog-workspace-panels').then((module) => ({
    default: module.WorkspaceGeneralSettingsPanel,
  }))
);
export const WorkspaceMembersSettingsPanel = lazy(() =>
  import('./settings-dialog-workspace-panels').then((module) => ({
    default: module.WorkspaceMembersSettingsPanel,
  }))
);
export const MiraMemorySettings = lazy(() =>
  import('./mira/mira-memory-settings').then((module) => ({
    default: module.MiraMemorySettings,
  }))
);
export const MiraPersonalitySettings = lazy(() =>
  import('./mira/mira-personality-settings').then((module) => ({
    default: module.MiraPersonalitySettings,
  }))
);
export const SettingsDialogNativeRoutePanels = lazy(() =>
  import('./settings-dialog-native-route-panels').then((module) => ({
    default: module.SettingsDialogNativeRoutePanels,
  }))
);
