import React from 'react';
import type { Locale } from '../l10n';
import { MobileVersionSettingsScreen } from '../features/mobile_versions/MobileVersionSettingsScreen';
import { ReminderSettingsScreen } from '../features/reminders/ReminderSettingsScreen';
import { AboutSettingsScreen } from '../features/settings/AboutSettingsScreen';
import { AppSettingsHubScreen } from '../features/settings/AppSettingsHubScreen';
import { AppSettingsScreen } from '../features/settings/AppSettingsScreen';
import { ExperimentsSettingsScreen } from '../features/settings/ExperimentsSettingsScreen';
import { GeneralSettingsScreen } from '../features/settings/GeneralSettingsScreen';
import { NotificationsSettingsScreen } from '../features/settings/NotificationsSettingsScreen';
import { OfflineModuleScreen } from '../features/settings/OfflineModuleScreen';
import { OfflineScreen } from '../features/settings/OfflineScreen';
import type {
  OfflineCacheInventory,
  OfflinePreparationSnapshot,
} from '../features/settings/partsTypes';
import { ReleaseNotesScreen } from '../features/settings/ReleaseNotesScreen';
import { WorkspaceSettingsScreen } from '../features/settings/WorkspaceSettingsScreen';
import type { ScreenEntry } from './screenEntry';

const noop = () => undefined;
const asyncNull = async () => null;
const FIXED_NOW = new Date('2026-12-25T09:30:00Z');
const SCOPE_KEY = 'u-1:ws-1';

const samplePreparation: OfflinePreparationSnapshot = {
  running: false,
  products: {
    tasks: {
      status: 'ready',
      lastSuccess: '2026-12-25T08:45:00Z',
    },
    calendar: {
      status: 'ready',
      lastSuccess: '2026-12-25T08:40:00Z',
    },
    finance: {
      status: 'ready',
      lastSuccess: '2026-12-25T08:30:00Z',
    },
    habits: {
      status: 'queued',
    },
    time_tracker: {
      status: 'ready',
      lastSuccess: '2026-12-25T08:20:00Z',
    },
  },
};

const sampleTasksInventory: OfflineCacheInventory = {
  pending: 2,
  logicalBytes: 4_820_000,
  namespaces: [
    {
      namespace: 'tasks_boards',
      contentRevision: 'rev-2026-12-25-a',
      items: 8,
      snapshots: 8,
      logicalBytes: 640_000,
      staleSnapshots: 0,
      expiredSnapshots: 0,
      lastFetch: '2026-12-25T08:45:00Z',
      serverReportedTotal: 8,
    },
    {
      namespace: 'tasks_items',
      contentRevision: 'rev-2026-12-25-b',
      items: 142,
      snapshots: 142,
      logicalBytes: 3_760_000,
      staleSnapshots: 3,
      expiredSnapshots: 0,
      lastFetch: '2026-12-25T08:44:00Z',
      serverReportedTotal: 142,
    },
    {
      namespace: 'tasks_labels',
      contentRevision: 'rev-2026-12-25-c',
      items: 14,
      snapshots: 14,
      logicalBytes: 420_000,
      staleSnapshots: 0,
      expiredSnapshots: 0,
      lastFetch: '2026-12-25T08:43:00Z',
      serverReportedTotal: 14,
    },
  ],
};

export function buildScreensC2(locale: Locale): readonly ScreenEntry[] {
  return [
    {
      name: 'MobileVersionSettingsScreen',
      element: (
        <MobileVersionSettingsScreen
          scopeKey="u-1:ws-system"
          status="ready"
          locale={locale}
          isSystemWorkspace
          canManageRoles
          policies={{
            ios: {
              effectiveVersion: '2.4.0',
              minimumVersion: '2.1.0',
              otpEnabled: true,
              storeUrl: 'https://example.com/ios-store',
            },
            android: {
              effectiveVersion: '2.4.0',
              minimumVersion: '2.1.0',
              otpEnabled: true,
              storeUrl: 'https://example.com/android-store',
            },
            webOtpEnabled: true,
          }}
          onSave={noop}
          onRefresh={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'ReminderSettingsScreen',
      element: (
        <ReminderSettingsScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          canManage
          settings={{
            tasksEnabled: true,
            eventsEnabled: true,
            taskOffsets: ['1d', '3h', '1h'],
            eventOffsets: ['12h', '1h'],
          }}
          reminderStatus={{
            notificationsEnabled: true,
            scheduledCount: 6,
            lastCheckedLabel: 'Dec 25, 09:00',
            nextReminderLabel: 'Dec 25, 14:00',
            isRefreshing: false,
            hasError: false,
          }}
          onSave={noop}
          onEnableNotifications={noop}
          onRefresh={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'AppSettingsHubScreen',
      element: (
        <AppSettingsHubScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          hasWorkspace
          tasksVisible
          calendarVisible
          calendarPreferences={{
            userPreference: 'monday',
            workspacePreference: 'auto',
          }}
          financeVisible
          financeShowAmounts
          timerVisible
          pomodoroSummary={{
            focusMinutes: 25,
            shortBreakMinutes: 5,
            longBreakMinutes: 15,
            sessionsUntilLongBreak: 4,
          }}
          mailVisible
          locale={locale}
          onSelectApp={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'AppSettingsScreen',
      element: (
        <AppSettingsScreen
          scopeKey={SCOPE_KEY}
          appId="calendar"
          status="ready"
          hasWorkspace
          locale={locale}
          calendar={{
            userPreference: 'monday',
            workspacePreference: 'auto',
            userLoaded: true,
          }}
          personalTimezone="Asia/Ho_Chi_Minh"
          calendarIntegrationsEnabled
          onSaveFirstDayOfWeek={noop}
          onRetryCalendarSettings={noop}
          onOpenTimeZoneSettings={noop}
          onOpenCalendarConnections={noop}
          onOpenOfflineData={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'AppSettingsScreen (timer)',
      element: (
        <AppSettingsScreen
          scopeKey={SCOPE_KEY}
          appId="timer"
          status="ready"
          hasWorkspace
          isPersonalWorkspace={false}
          locale={locale}
          pomodoro={{
            focusMinutes: 25,
            shortBreakMinutes: 5,
            longBreakMinutes: 15,
            sessionsUntilLongBreak: 4,
          }}
          canManageTimeTrackingRequests
          canManageWorkspaceSettings
          threshold={{ days: 7, gracePeriodMinutes: 15 }}
          onOpenPomodoroSettings={noop}
          onOpenThresholdSettings={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'GeneralSettingsScreen',
      element: (
        <GeneralSettingsScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          hasWorkspace
          canManageWorkspaceTimezone
          languageLabel="English"
          timezone={{
            personal: 'Asia/Ho_Chi_Minh',
            workspace: 'UTC',
            device: 'Asia/Ho_Chi_Minh',
            personalLoaded: true,
            workspaceLoaded: true,
            resolved: true,
          }}
          haptics={{ enabled: true }}
          linkBrowser={{ preference: 'builtIn' }}
          now={FIXED_NOW}
          locale={locale}
          onOpenLanguage={noop}
          onSavePersonalTimezone={noop}
          onSaveWorkspaceTimezone={noop}
          onRetryTimezone={noop}
          onSaveHapticsEnabled={noop}
          onRetryHaptics={noop}
          onSaveLinkBrowser={noop}
          onRetryLinkBrowser={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'NotificationsSettingsScreen',
      element: (
        <NotificationsSettingsScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          devicePermission="granted"
          push={{ enabled: true }}
          remindersSummary="3 scheduled"
          locale={locale}
          onTogglePushNotifications={noop}
          onRequestDevicePermission={noop}
          onOpenSystemSettings={noop}
          onOpenReminders={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'WorkspaceSettingsScreen',
      element: (
        <WorkspaceSettingsScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          currentWorkspace={{
            id: 'ws-1',
            name: 'Northstar Studio',
            avatarUrl: null,
            personal: false,
          }}
          defaultWorkspaceName="Northstar Studio"
          defaultCurrency="USD"
          canManageWorkspaceSettings
          canSelectDefaultWorkspace
          canManageVisibility
          onSelectDefaultWorkspace={noop}
          onOpenHiddenWorkspaces={noop}
          onPickAvatar={asyncNull}
          onSaveWorkspaceProperties={noop}
          onSaveDefaultCurrency={noop}
          onRefresh={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'ReleaseNotesScreen',
      element: (
        <ReleaseNotesScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          appVersion={{ version: '2.4.0', buildNumber: '240' }}
          releases={[
            {
              version: '2.4.0',
              date: '2026-12-20',
              changes: [
                'Added offline cache inspection per module.',
                'Improved task estimate and label settings.',
              ],
              sections: [
                {
                  heading: 'Fixes',
                  items: ['Fixed timezone picker scrolling on compact phones.'],
                },
              ],
              links: [
                {
                  label: 'Full changelog',
                  url: 'https://example.com/releases/2-4-0',
                },
              ],
            },
            {
              version: '2.3.0',
              date: '2026-11-18',
              changes: [
                'Introduced slide presenter view and speaker notes.',
                'Added quick progress logging for tracked task metrics.',
              ],
            },
            {
              version: '2.2.0',
              date: '2026-10-05',
              changes: [
                'Refreshed reminder timing presets for tasks and events.',
              ],
            },
          ]}
          onOpenLink={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'AboutSettingsScreen',
      element: (
        <AboutSettingsScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          appVersion={{
            appName: 'Tuturuuu',
            version: '2.4.0',
            buildNumber: '240',
          }}
          links={[
            {
              id: 'docs',
              label: 'Documentation',
              subtitle: 'Guides and release references',
              url: 'https://example.com/docs',
            },
            {
              id: 'status',
              label: 'Service status',
              subtitle: 'Current system availability',
              url: 'https://example.com/status',
            },
          ]}
          licenses={[
            {
              packageName: 'react-native',
              licenseText: 'MIT License — Example attribution notice.',
              url: 'https://example.com/licenses/react-native',
            },
            {
              packageName: 'expo',
              licenseText: 'MIT License — Example attribution notice.',
              url: 'https://example.com/licenses/expo',
            },
          ]}
          onOpenFeedback={noop}
          onOpenReleaseNotes={noop}
          onReplayOnboarding={noop}
          onCopyVersion={noop}
          onOpenLink={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'ExperimentsSettingsScreen',
      element: (
        <ExperimentsSettingsScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          locale={locale}
          entries={[
            {
              id: 'exp-offline-status',
              title: 'Detailed offline sync status',
              description: 'Show per-collection freshness indicators.',
              enabled: true,
              icon: 'sparkles-outline',
              visible: true,
              canEnable: true,
            },
            {
              id: 'exp-compact-boards',
              title: 'Compact board cards',
              description: 'Display additional task rows in board lists.',
              enabled: false,
              icon: 'options-outline',
              visible: true,
              canEnable: true,
            },
            {
              id: 'exp-smart-summaries',
              title: 'Draft mail summaries',
              description: 'Preview thread highlights before opening.',
              enabled: false,
              icon: 'flask-outline',
              visible: true,
              canEnable: true,
            },
          ]}
          onToggleExperiment={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'OfflineModuleScreen',
      element: (
        <OfflineModuleScreen
          scopeKey={SCOPE_KEY}
          moduleId="tasks"
          status="ready"
          hasScope
          allowed
          preparation={samplePreparation}
          offlineStatusUiEnabled
          networkType="wifi"
          inventory={sampleTasksInventory}
          storedItemsStatus="ready"
          storedItems={[
            {
              id: 'item-1',
              namespace: 'tasks_items',
              fetchedAt: '2026-12-25T08:44:00Z',
              payload: { title: 'Prepare QA checklist', priority: 'high' },
              payloadBytes: 512,
            },
            {
              id: 'item-2',
              namespace: 'tasks_items',
              fetchedAt: '2026-12-25T08:43:00Z',
              payload: { title: 'Review budget workbook', priority: 'normal' },
              payloadBytes: 480,
            },
          ]}
          locale={locale}
          onStartDownload={noop}
          onCancelDownloads={noop}
          onEvictModule={noop}
          onOpenAppSettings={noop}
          onSelectNamespace={noop}
          onRetryStoredItems={noop}
          onRefreshInventory={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'OfflineScreen',
      element: (
        <OfflineScreen
          scopeKey={SCOPE_KEY}
          status="ready"
          hasScope
          hasAccount
          hasWorkspace
          workspaceName="Northstar Studio"
          preparation={samplePreparation}
          enabledOptionalProducts={['habits', 'time_tracker']}
          offlineStatusUiEnabled
          networkType="wifi"
          cacheStorageStatus="ready"
          cacheStorageSnapshot={{
            totalBytes: 18_400_000,
            maxBytes: 100_000_000,
            categoryBytes: {
              tasks: 6_200_000,
              calendar: 4_800_000,
              finance: 3_400_000,
              mail: 4_000_000,
            },
          }}
          pendingChangesStatus="ready"
          pendingChanges={[
            {
              id: 'chg-1',
              feature: 'tasks',
              status: 'queued',
              canRetry: true,
            },
            {
              id: 'chg-2',
              feature: 'mail',
              isMailSettings: true,
              status: 'conflict',
              canRetry: true,
              lastError: 'Server revision changed while offline.',
            },
          ]}
          locale={locale}
          onStartDownload={noop}
          onCancelDownloads={noop}
          onOpenModule={noop}
          onSetMaxCacheBytes={noop}
          onClearCache={noop}
          onRetryCacheStorage={noop}
          onRetryPendingChange={noop}
          onDiscardPendingChange={noop}
          onRetryPendingChangesLoad={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
  ];
}
