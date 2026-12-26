import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Dialog,
  EmptyState,
  ListRow,
  matchesSearchQuery,
  Screen,
  ScreenStateGate,
  SearchField,
  Section,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { OfflineModuleStorageSection } from './OfflineModuleStorageSection';
import { OfflinePreparationSection } from './OfflinePreparationSection';
import { OfflineStoredItemsSheet } from './OfflineStoredItemsSheet';
import {
  formatStorageBytes,
  hasOfflineAppSettingsLink,
  isValidOfflineModuleId,
  offlineCollectionLabel,
  totalInventoryLogicalBytes,
} from './offlineStorageLogic';
import type {
  DownloadNetworkType,
  OfflineCacheInventory,
  OfflineDownloadRequest,
  OfflineModuleId,
  OfflineNamespaceInventory,
  OfflinePreparationSnapshot,
  OfflineStoredItemRecord,
} from './partsTypes';

export interface OfflineModuleScreenProps {
  /** Required account + workspace key; changing it resets search, closes sheets/dialogs, and drops late writes. */
  scopeKey: string;
  moduleId: string;
  status: ScreenStatus;
  hasScope: boolean;
  allowed?: boolean;
  inventoryEnabled?: boolean;
  restoring?: boolean;
  refreshing?: boolean;
  preparation: OfflinePreparationSnapshot;
  offlineStatusUiEnabled?: boolean;
  networkType?: DownloadNetworkType;
  inventory: OfflineCacheInventory | null;
  inventoryError?: string | null;
  storedItemsStatus?: ScreenStatus;
  storedItems?: readonly OfflineStoredItemRecord[];
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  onStartDownload: (request: OfflineDownloadRequest) => void | Promise<void>;
  onCancelDownloads?: () => void | Promise<void>;
  onEvictModule: () => void | Promise<void>;
  onOpenAppSettings?: () => void;
  onSelectNamespace?: (namespace: string) => void;
  onRetryStoredItems?: (namespace: string) => void;
  onRefreshInventory?: () => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
  errorDescription?: string;
}

function moduleDisplayLabel(moduleId: OfflineModuleId, locale: Locale): string {
  const m = getMessages(locale);
  switch (moduleId) {
    case 'tasks':
      return m.navTasks;
    case 'calendar':
      return m.navCalendar;
    case 'finance':
      return m.navFinance;
    case 'inventory':
      return m.inventoryTitle;
  }
}

export function OfflineModuleScreen({
  scopeKey,
  moduleId,
  status,
  hasScope,
  allowed = false,
  inventoryEnabled = false,
  restoring = false,
  refreshing = false,
  preparation,
  offlineStatusUiEnabled = false,
  networkType = 'wifi',
  inventory,
  inventoryError,
  storedItemsStatus = 'ready',
  storedItems = [],
  offline = false,
  errorBanner,
  locale = 'en',
  onStartDownload,
  onCancelDownloads,
  onEvictModule,
  onOpenAppSettings,
  onSelectNamespace,
  onRetryStoredItems,
  onRefreshInventory,
  onRetry,
  onBack,
  errorDescription,
}: OfflineModuleScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [query, setQuery] = useState('');
  const [evictConfirmOpen, setEvictConfirmOpen] = useState(false);
  const [evictError, setEvictError] = useState<string | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [activeNamespace, setActiveNamespace] = useState<string | null>(null);

  const prevScopeModuleRef = useRef(`${scopeKey}::${moduleId}`);
  const generationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const validModule = isValidOfflineModuleId(moduleId);
  const validModuleId: OfflineModuleId | null = validModule ? moduleId : null;
  const productStatus = validModuleId
    ? preparation.products[validModuleId]?.status
    : undefined;
  const unavailable =
    !validModuleId ||
    !hasScope ||
    !allowed ||
    productStatus === 'unavailable' ||
    (validModuleId === 'inventory' && !inventoryEnabled);

  useEffect(() => {
    const nextKey = `${scopeKey}::${moduleId}`;
    if (prevScopeModuleRef.current === nextKey) return;
    prevScopeModuleRef.current = nextKey;
    generationRef.current += 1;
    setQuery('');
    setEvictConfirmOpen(false);
    setEvictError(null);
    setDetailsExpanded(false);
    setActiveNamespace(null);
  }, [scopeKey, moduleId]);

  useEffect(() => {
    if (unavailable || status === 'no-permission') {
      setQuery('');
      setEvictConfirmOpen(false);
      setEvictError(null);
      setDetailsExpanded(false);
      setActiveNamespace(null);
    }
  }, [unavailable, status]);

  const evictLock = useSubmitLock();
  const canEvict = !evictLock.isLocked && !preparation.running && !unavailable;

  const filteredRows = useMemo<readonly OfflineNamespaceInventory[]>(() => {
    if (!inventory) return [];
    const trimmed = query.trim();
    if (!trimmed) return inventory.namespaces;
    return inventory.namespaces.filter((row) =>
      matchesSearchQuery(
        [
          row.namespace,
          validModuleId
            ? offlineCollectionLabel(row.namespace, validModuleId)
            : '',
        ],
        trimmed
      )
    );
  }, [inventory, query, validModuleId]);

  const activeNamespaceRow = useMemo(
    () =>
      activeNamespace
        ? (inventory?.namespaces.find(
            (row) => row.namespace === activeNamespace
          ) ?? null)
        : null,
    [activeNamespace, inventory]
  );

  const totalBytes = inventory ? totalInventoryLogicalBytes(inventory) : 0;
  const pendingCount = inventory?.pending ?? 0;

  const handleConfirmEvict = useCallback(() => {
    if (!canEvict || !inventory) {
      setEvictConfirmOpen(false);
      return;
    }
    evictLock.run(async () => {
      const generation = ++generationRef.current;
      setEvictError(null);
      try {
        await onEvictModule();
        if (mountedRef.current && generationRef.current === generation) {
          setEvictConfirmOpen(false);
        }
      } catch {
        if (mountedRef.current && generationRef.current === generation) {
          setEvictConfirmOpen(false);
          setEvictError(m.offlineInventoryError);
        }
      }
    });
  }, [canEvict, evictLock, inventory, m.offlineInventoryError, onEvictModule]);

  const handleOpenNamespace = useCallback(
    (namespace: string) => {
      setActiveNamespace(namespace);
      onSelectNamespace?.(namespace);
    },
    [onSelectNamespace]
  );

  const screenTitle =
    status === 'no-permission' || !validModuleId || unavailable
      ? m.offlineSectionTitle
      : moduleDisplayLabel(validModuleId, locale);

  const evictConfirmSummary =
    validModuleId && inventory
      ? formatMessage(
          m.offlineEvictModuleConfirmSummary,
          {
            size: formatStorageBytes(totalBytes, locale),
            collections: inventory.namespaces.length,
            module: moduleDisplayLabel(validModuleId, locale),
            pending: pendingCount,
          },
          locale
        )
      : m.offlineEvictDescription;

  const inlineError = evictError ?? inventoryError ?? null;

  return (
    <Screen
      testID={`offline-module-screen-${moduleId}`}
      title={screenTitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={Boolean(inventory) && !unavailable}
        errorBanner={errorBanner}
        emptyIcon="cloud-offline-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.offlinePreparationUnavailable,
          errorTitle: m.offlineInventoryError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {unavailable || !validModuleId ? (
          <View style={styles.center}>
            <EmptyState
              testID="offline-module-unavailable"
              icon="cloud-offline-outline"
              tone="gray"
              title={m.offlinePreparationUnavailable}
            />
          </View>
        ) : (
          <View style={styles.flex}>
            {inventory ? (
              <View
                style={{
                  paddingHorizontal: theme.mobile.gutter,
                  paddingTop: theme.space['3'],
                  paddingBottom: theme.space['1'],
                }}
              >
                <SearchField
                  testID="offline-namespace-search"
                  value={query}
                  onChangeText={setQuery}
                  placeholder={m.offlineSearchStored}
                  clearLabel={m.commonClearSearch}
                />
              </View>
            ) : null}

            <ScrollView
              key={`${scopeKey}:${validModuleId}`}
              refreshControl={
                onRefreshInventory ? (
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={() => {
                      Promise.resolve(onRefreshInventory()).catch(
                        () => undefined
                      );
                    }}
                  />
                ) : undefined
              }
              contentContainerStyle={{
                paddingHorizontal: theme.mobile.gutter,
                paddingVertical: theme.space['4'],
                gap: theme.space['5'],
              }}
            >
              <OfflinePreparationSection
                scopeKey={scopeKey}
                productId={validModuleId}
                hasScope={hasScope}
                restoring={restoring}
                preparation={preparation}
                offlineStatusUiEnabled={offlineStatusUiEnabled}
                networkType={networkType}
                locale={locale}
                onStartDownload={onStartDownload}
                onCancelDownloads={onCancelDownloads}
              />

              {hasOfflineAppSettingsLink(validModuleId) && onOpenAppSettings ? (
                <Section title={m.settingsAppPreferences}>
                  <ListRow
                    testID={`offline-${validModuleId}-app-settings`}
                    title={formatMessage(
                      m.settingsAppSettingsFor,
                      { app: moduleDisplayLabel(validModuleId, locale) },
                      locale
                    )}
                    leadingIcon="options-outline"
                    showChevron
                    onPress={onOpenAppSettings}
                  />
                </Section>
              ) : null}

              {inventory ? (
                <OfflineModuleStorageSection
                  moduleId={validModuleId}
                  totalBytes={totalBytes}
                  pendingCount={pendingCount}
                  rows={filteredRows}
                  query={query}
                  canEvict={canEvict}
                  detailsExpanded={detailsExpanded}
                  locale={locale}
                  onClearSearch={() => setQuery('')}
                  onOpenNamespace={handleOpenNamespace}
                  onRequestEvict={() => setEvictConfirmOpen(true)}
                  onToggleDetails={() => setDetailsExpanded((prev) => !prev)}
                />
              ) : null}

              {inlineError ? (
                <Banner
                  testID="offline-module-error-banner"
                  tone="error"
                  title={inlineError}
                  actionLabel={onRefreshInventory ? m.commonRetry : undefined}
                  onAction={
                    onRefreshInventory
                      ? () => {
                          setEvictError(null);
                          Promise.resolve(onRefreshInventory()).catch(
                            () => undefined
                          );
                        }
                      : undefined
                  }
                />
              ) : null}
            </ScrollView>

            <Dialog
              testID="offline-evict-confirm-dialog"
              visible={evictConfirmOpen && inventory !== null && !unavailable}
              title={m.offlineEvictTitle}
              description={evictConfirmSummary}
              confirmLabel={m.offlineEvictTitle}
              cancelLabel={m.commonCancel}
              destructive
              confirmLoading={evictLock.isLocked}
              onConfirm={handleConfirmEvict}
              onCancel={() => setEvictConfirmOpen(false)}
            >
              <Text variant="small" tone="muted">
                {m.offlineEvictDescription}
              </Text>
            </Dialog>

            <OfflineStoredItemsSheet
              scopeKey={scopeKey}
              visible={activeNamespace !== null && !unavailable}
              namespace={activeNamespace ?? ''}
              revision={activeNamespaceRow?.contentRevision ?? ''}
              status={storedItemsStatus}
              items={storedItems}
              locale={locale}
              onRetry={
                activeNamespace && onRetryStoredItems
                  ? () => onRetryStoredItems(activeNamespace)
                  : undefined
              }
              onClose={() => setActiveNamespace(null)}
            />
          </View>
        )}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
  },
});
