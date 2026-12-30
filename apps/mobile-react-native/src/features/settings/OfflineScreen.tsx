import React, { useEffect, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { CacheStorageSheet } from './CacheStorageSheet';
import { OfflineChangesSheet } from './OfflineChangesSheet';
import { OfflinePreparationSection } from './OfflinePreparationSection';
import type {
  CacheStorageSnapshot,
  DownloadNetworkType,
  OfflineDownloadRequest,
  OfflineModuleId,
  OfflineOptionalProductId,
  OfflinePreparationSnapshot,
  PendingOfflineChange,
} from './partsTypes';

export interface OfflineScreenProps {
  /** Required account + workspace key; changing it closes open storage/changes sheets. */
  scopeKey: string;
  status: ScreenStatus;
  /** True when both an account and workspace are active (gates offline preparation and workspace changes). */
  hasScope: boolean;
  /** True when a signed-in account is active; allows opening CacheStorageSheet in limit-only mode without a workspace. Defaults to `hasScope`. */
  hasAccount?: boolean;
  hasWorkspace: boolean;
  workspaceName?: string | null;
  restoring?: boolean;
  preparation: OfflinePreparationSnapshot;
  enabledOptionalProducts?: readonly OfflineOptionalProductId[];
  offlineStatusUiEnabled?: boolean;
  inventoryEnabled?: boolean;
  networkType?: DownloadNetworkType;
  cacheStorageStatus?: ScreenStatus;
  cacheStorageSnapshot: CacheStorageSnapshot | null;
  pendingChangesStatus?: ScreenStatus;
  pendingChanges: readonly PendingOfflineChange[];
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  onStartDownload: (request: OfflineDownloadRequest) => void | Promise<void>;
  onCancelDownloads?: () => void | Promise<void>;
  onOpenModule: (moduleId: OfflineModuleId) => void;
  onSetMaxCacheBytes: (bytes: number) => void | Promise<void>;
  onClearCache: () => void | Promise<void>;
  onRetryCacheStorage?: () => void;
  onRetryPendingChange: (id: string) => void | Promise<void>;
  onDiscardPendingChange: (id: string) => void | Promise<void>;
  onRetryPendingChangesLoad?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
  errorDescription?: string;
}

export function OfflineScreen({
  scopeKey,
  status,
  hasScope,
  hasAccount,
  hasWorkspace,
  workspaceName,
  restoring = false,
  preparation,
  enabledOptionalProducts = [],
  offlineStatusUiEnabled = false,
  inventoryEnabled = false,
  networkType = 'wifi',
  cacheStorageStatus = 'ready',
  cacheStorageSnapshot,
  pendingChangesStatus = 'ready',
  pendingChanges,
  offline = false,
  errorBanner,
  locale = 'en',
  onStartDownload,
  onCancelDownloads,
  onOpenModule,
  onSetMaxCacheBytes,
  onClearCache,
  onRetryCacheStorage,
  onRetryPendingChange,
  onDiscardPendingChange,
  onRetryPendingChangesLoad,
  onRetry,
  onBack,
  errorDescription,
}: OfflineScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [storageSheetOpen, setStorageSheetOpen] = useState(false);
  const [changesSheetOpen, setChangesSheetOpen] = useState(false);
  const prevScopeRef = useRef(scopeKey);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    setStorageSheetOpen(false);
    setChangesSheetOpen(false);
  }, [scopeKey]);

  const canOpenCacheStorage = hasAccount ?? hasScope;
  const canOpenPendingChanges = hasScope && hasWorkspace;

  useEffect(() => {
    if (status === 'no-permission') {
      setStorageSheetOpen(false);
      setChangesSheetOpen(false);
      return;
    }
    if (!canOpenCacheStorage) {
      setStorageSheetOpen(false);
    }
    if (!canOpenPendingChanges) {
      setChangesSheetOpen(false);
    }
  }, [status, canOpenCacheStorage, canOpenPendingChanges]);

  return (
    <Screen
      testID="offline-screen"
      title={m.offlineSectionTitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={status === 'ready'}
        errorBanner={errorBanner}
        emptyIcon="cloud-offline-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.offlinePreparationUnavailable,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          key={scopeKey}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['6'],
          }}
        >
          <OfflinePreparationSection
            scopeKey={scopeKey}
            hasScope={hasScope}
            restoring={restoring}
            preparation={preparation}
            enabledOptionalProducts={enabledOptionalProducts}
            offlineStatusUiEnabled={offlineStatusUiEnabled}
            showModuleDetails
            inventoryEnabled={inventoryEnabled}
            networkType={networkType}
            locale={locale}
            onStartDownload={onStartDownload}
            onCancelDownloads={onCancelDownloads}
            onOpenModule={onOpenModule}
          />

          <Section
            title={m.offlinePreferencesTitle}
            description={m.offlineStorageScope}
          >
            <ListRow
              testID="offline-open-cache-storage"
              title={m.cacheStorageTitle}
              subtitle={m.settingsStorageSummary}
              leadingIcon="hardware-chip-outline"
              showChevron
              divider
              disabled={!canOpenCacheStorage}
              onPress={
                canOpenCacheStorage
                  ? () => setStorageSheetOpen(true)
                  : undefined
              }
            />
            <ListRow
              testID="offline-open-pending-changes"
              title={m.offlineChangesTitle}
              leadingIcon="sync-outline"
              showChevron
              disabled={!canOpenPendingChanges}
              trailing={
                pendingChanges.length > 0 ? (
                  <Badge
                    testID="offline-pending-changes-badge"
                    label={String(pendingChanges.length)}
                    tone="orange"
                  />
                ) : undefined
              }
              onPress={
                canOpenPendingChanges
                  ? () => setChangesSheetOpen(true)
                  : undefined
              }
            />
          </Section>
        </ScrollView>

        <CacheStorageSheet
          scopeKey={scopeKey}
          visible={
            storageSheetOpen &&
            canOpenCacheStorage &&
            status !== 'no-permission'
          }
          status={cacheStorageStatus}
          hasWorkspace={hasWorkspace}
          workspaceName={workspaceName}
          snapshot={cacheStorageSnapshot}
          pendingChangesCount={pendingChanges.length}
          preparationRunning={preparation.running}
          offline={offline}
          locale={locale}
          onSetMaxBytes={onSetMaxCacheBytes}
          onClearCache={onClearCache}
          onRetry={onRetryCacheStorage}
          onClose={() => setStorageSheetOpen(false)}
        />

        <OfflineChangesSheet
          scopeKey={scopeKey}
          visible={
            changesSheetOpen &&
            canOpenPendingChanges &&
            status !== 'no-permission'
          }
          status={pendingChangesStatus}
          records={pendingChanges}
          offline={offline}
          locale={locale}
          onRetryChange={onRetryPendingChange}
          onDiscardChange={onDiscardPendingChange}
          onRetryLoad={onRetryPendingChangesLoad}
          onClose={() => setChangesSheetOpen(false)}
        />
      </ScreenStateGate>
    </Screen>
  );
}
