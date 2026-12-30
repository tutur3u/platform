import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  IconButton,
  ListRow,
  Section,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
  type IconName,
} from '../../ui';
import {
  formatOfflineTimestamp,
  formatShortTime,
  isOfflineModuleId,
  OFFLINE_CORE_PRODUCT_IDS,
} from './offlineStorageLogic';
import type {
  DownloadNetworkType,
  OfflineDownloadRequest,
  OfflineModuleId,
  OfflineOptionalProductId,
  OfflinePreparationSnapshot,
  OfflineProductId,
  OfflineProductPreparation,
} from './partsTypes';

export interface OfflinePreparationSectionProps {
  /** Required account + workspace key; changing it closes network consent prompts and ignores late requests. */
  scopeKey: string;
  productId?: OfflineProductId;
  hasScope: boolean;
  restoring?: boolean;
  preparation: OfflinePreparationSnapshot;
  enabledOptionalProducts?: readonly OfflineOptionalProductId[];
  offlineStatusUiEnabled?: boolean;
  showModuleDetails?: boolean;
  inventoryEnabled?: boolean;
  networkType?: DownloadNetworkType;
  locale?: Locale;
  onStartDownload: (request: OfflineDownloadRequest) => void | Promise<void>;
  onCancelDownloads?: () => void | Promise<void>;
  onOpenModule?: (moduleId: OfflineModuleId) => void;
}

interface PendingConsentRequest {
  readonly productId?: OfflineProductId;
  readonly resume: boolean;
}

function productTitle(id: OfflineProductId, locale: Locale): string {
  const m = getMessages(locale);
  switch (id) {
    case 'finance':
      return m.financeTitle;
    case 'inventory':
      return m.inventoryTitle;
    case 'tasks':
      return m.tasksTitle;
    case 'time_tracker':
      return m.timerTitle;
    case 'habits':
      return m.habitsTitle;
    case 'chat':
      return m.chatTitle;
    case 'calendar':
      return m.calendarTitle;
  }
}

function productIcon(status: OfflineProductPreparation['status']): IconName {
  switch (status) {
    case 'downloading':
      return 'cloud-download-outline';
    case 'ready':
      return 'checkmark-circle-outline';
    case 'failed':
      return 'alert-circle-outline';
    case 'unavailable':
    case 'waitingWifi':
      return 'cloud-offline-outline';
    case 'waitingRetry':
      return 'time-outline';
    case 'queued':
      return 'download-outline';
  }
}

function resolveProductStatusLabel(
  id: OfflineProductId,
  product: OfflineProductPreparation,
  running: boolean,
  enhanced: boolean,
  locale: Locale
): string {
  const m = getMessages(locale);
  const unavailableLabel =
    id === 'time_tracker'
      ? m.timerOfflineUnavailable
      : id === 'habits'
        ? m.habitsOfflineUnavailable
        : m.offlinePreparationUnavailable;

  if (product.status === 'unavailable') return unavailableLabel;
  if (product.status === 'waitingWifi') return m.offlineWaitingWifi;
  if (product.status === 'failed') return m.offlinePreparationFailed;
  if (product.status === 'queued') {
    if (running) return m.offlinePreparationWaiting;
    if (product.lastSuccess) return m.offlinePreparationNeedsRefresh;
    return m.offlinePreparationQueued;
  }
  if (product.status === 'downloading') {
    return enhanced
      ? m.offlineStatusPreparing
      : m.offlinePreparationDownloading;
  }
  if (product.status === 'ready') {
    return enhanced ? m.offlineStatusReady : m.offlinePreparationReady;
  }
  // waitingRetry
  if (!product.retryAt) {
    return m.offlineDownloadsPaused;
  }
  const timeText = enhanced
    ? formatOfflineTimestamp(product.retryAt, locale)
    : formatShortTime(product.retryAt, locale);
  return formatMessage(m.offlineWaitingRetry, { time: timeText }, locale);
}

export function OfflinePreparationSection({
  scopeKey,
  productId,
  hasScope,
  restoring = false,
  preparation,
  enabledOptionalProducts = [],
  offlineStatusUiEnabled = false,
  showModuleDetails = false,
  inventoryEnabled = false,
  networkType = 'wifi',
  locale = 'en',
  onStartDownload,
  onCancelDownloads,
  onOpenModule,
}: OfflinePreparationSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [consentRequest, setConsentRequest] =
    useState<PendingConsentRequest | null>(null);
  const [failedStart, setFailedStart] = useState(false);

  const prevScopeRef = useRef(scopeKey);
  const generationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    generationRef.current += 1;
    setConsentRequest(null);
    setFailedStart(false);
  }, [scopeKey]);

  const submitLock = useSubmitLock();

  const ids = useMemo<readonly OfflineProductId[]>(() => {
    if (productId) return [productId];
    const combined: OfflineProductId[] = [...OFFLINE_CORE_PRODUCT_IDS];
    for (const optional of enabledOptionalProducts) {
      if (!combined.includes(optional)) {
        combined.push(optional);
      }
    }
    return combined;
  }, [productId, enabledOptionalProducts]);

  const completed = useMemo(
    () =>
      ids.filter((id) => preparation.products[id]?.status === 'ready').length,
    [ids, preparation.products]
  );

  const servicePaused = Boolean(preparation.retryAt);
  const canDownload =
    hasScope && !preparation.running && !restoring && !submitLock.isLocked;
  const hasAnyFailed = ids.some(
    (id) => preparation.products[id]?.status === 'failed'
  );

  const executeDownload = useCallback(
    (request: OfflineDownloadRequest) => {
      if (!hasScope) return;
      submitLock.run(async () => {
        const generation = ++generationRef.current;
        setFailedStart(false);
        try {
          await onStartDownload(request);
        } catch {
          if (mountedRef.current && generationRef.current === generation) {
            setFailedStart(true);
          }
        }
      });
    },
    [hasScope, onStartDownload, submitLock]
  );

  const requestDownload = useCallback(
    (targetProductId?: OfflineProductId, resume = false) => {
      if (!hasScope || submitLock.isLocked || restoring) return;
      const effectiveProductId = targetProductId ?? productId;
      if (networkType === 'wifi') {
        executeDownload({
          productId: effectiveProductId,
          resume,
          wifiOnly: true,
        });
        return;
      }
      setConsentRequest({ productId: effectiveProductId, resume });
    },
    [
      executeDownload,
      hasScope,
      networkType,
      productId,
      restoring,
      submitLock.isLocked,
    ]
  );

  const handleConsentChoice = useCallback(
    (wifiOnly: boolean) => {
      const pending = consentRequest;
      setConsentRequest(null);
      if (!pending) return;
      executeDownload({
        productId: pending.productId,
        resume: pending.resume,
        wifiOnly,
      });
    },
    [consentRequest, executeDownload]
  );

  const progressRatio =
    ids.length > 0 ? Math.min(1, Math.max(0, completed / ids.length)) : 0;

  return (
    <View
      testID="offline-preparation-section"
      style={{ gap: theme.space['3'] }}
    >
      <View style={{ gap: theme.space['1'] }}>
        <Text variant="heading" accessibilityRole="header">
          {m.offlinePreparationTitle}
        </Text>
        <Text variant="body-sm" tone="muted">
          {m.offlinePreparationDescription}
        </Text>
        {offlineStatusUiEnabled && !productId ? (
          <Text testID="offline-status-summary" variant="ui-sm" tone="primary">
            {formatMessage(
              m.offlineStatusSummary,
              { ready: completed, total: ids.length },
              locale
            )}
          </Text>
        ) : null}
      </View>

      <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
        <Button
          testID="offline-download-primary"
          label={
            productId ? m.offlineRefreshModule : m.offlinePreparationCacheAll
          }
          icon="cloud-download-outline"
          disabled={!canDownload}
          onPress={() => requestDownload(productId, false)}
        />
        {(preparation.running || servicePaused) && onCancelDownloads ? (
          <Button
            testID="offline-pause-downloads"
            label={m.offlinePauseDownloads}
            variant="ghost"
            icon="pause-outline"
            onPress={() => {
              Promise.resolve(onCancelDownloads()).catch(() => undefined);
            }}
          />
        ) : null}
        {!preparation.running &&
        completed > 0 &&
        completed < ids.length &&
        !productId ? (
          <Button
            testID="offline-resume-downloads"
            label={m.offlineResumeDownloads}
            variant="ghost"
            disabled={!hasScope || restoring || submitLock.isLocked}
            onPress={() => requestDownload(undefined, true)}
          />
        ) : null}
      </View>

      {servicePaused ? (
        <Banner
          testID="offline-downloads-paused-banner"
          tone="warning"
          title={
            preparation.retryExhausted
              ? m.offlineDownloadsRetryLimit
              : m.offlineDownloadsPaused
          }
        />
      ) : null}

      {failedStart ? (
        <Banner
          testID="offline-start-failed-banner"
          tone="error"
          title={m.offlinePreparationFailed}
        />
      ) : null}

      {preparation.running ? (
        <View
          testID="offline-preparation-progress"
          style={{ gap: theme.space['1.5'] }}
        >
          <View
            accessible={false}
            style={[
              styles.progressTrack,
              {
                backgroundColor: theme.colors.surfaceSunken,
                borderRadius: theme.radius.full,
              },
            ]}
          >
            <View
              style={[
                styles.progressFill,
                {
                  width: `${Math.round(progressRatio * 100)}%`,
                  backgroundColor: theme.colors.primary,
                  borderRadius: theme.radius.full,
                },
              ]}
            />
          </View>
          <Text variant="small" tone="muted">
            {formatMessage(
              m.offlinePreparationProgress,
              { completed, total: ids.length },
              locale
            )}
          </Text>
        </View>
      ) : null}

      {hasAnyFailed ? (
        <Text
          testID="offline-download-retry-hint"
          variant="body-sm"
          tone="muted"
        >
          {m.offlineDownloadRetryHint}
        </Text>
      ) : null}

      <Section>
        {ids.map((id, index) => {
          const product: OfflineProductPreparation = preparation.products[
            id
          ] ?? {
            status: 'queued',
          };
          const statusLabel = resolveProductStatusLabel(
            id,
            product,
            preparation.running || servicePaused,
            offlineStatusUiEnabled,
            locale
          );
          const formattedSuccess = formatOfflineTimestamp(
            product.lastSuccess,
            locale
          );
          const subtitle = offlineStatusUiEnabled
            ? formattedSuccess
              ? formatMessage(
                  m.offlineStatusLastSynced,
                  { time: formattedSuccess },
                  locale
                )
              : m.offlineStatusNeverSynced
            : formattedSuccess
              ? formatMessage(
                  m.offlinePreparationLastSuccess,
                  { time: formattedSuccess },
                  locale
                )
              : undefined;

          const canOpen =
            showModuleDetails &&
            Boolean(onOpenModule) &&
            isOfflineModuleId(id) &&
            product.status !== 'unavailable' &&
            (id !== 'inventory' || inventoryEnabled);

          const retryable =
            product.status === 'failed' || product.status === 'unavailable';
          const isLast = index === ids.length - 1;

          return (
            <View key={id}>
              <ListRow
                testID={`offline-product-${id}`}
                title={productTitle(id, locale)}
                subtitle={subtitle}
                value={statusLabel}
                leadingIcon={productIcon(product.status)}
                leadingTone={
                  product.status === 'failed' ? 'destructive' : 'default'
                }
                showChevron={canOpen && !retryable}
                divider={!isLast}
                onPress={
                  canOpen && onOpenModule && isOfflineModuleId(id)
                    ? () => onOpenModule(id)
                    : undefined
                }
                trailing={
                  retryable ? (
                    <View style={styles.rowTrailing}>
                      {canOpen && onOpenModule && isOfflineModuleId(id) ? (
                        <IconButton
                          testID={`offline-product-open-${id}`}
                          icon="chevron-forward"
                          accessibilityLabel={m.offlineModuleDetails}
                          onPress={() => onOpenModule(id)}
                        />
                      ) : null}
                      <IconButton
                        testID={`offline-product-retry-${id}`}
                        icon="refresh-outline"
                        accessibilityLabel={m.commonRetry}
                        disabled={!canDownload}
                        onPress={() => requestDownload(id, false)}
                      />
                    </View>
                  ) : undefined
                }
              />
              {offlineStatusUiEnabled && product.status === 'downloading' ? (
                <View
                  testID={`offline-status-progress-${id}`}
                  accessibilityLabel={statusLabel}
                  style={[
                    styles.itemProgressTrack,
                    { backgroundColor: theme.colors.surfaceSunken },
                  ]}
                >
                  <View
                    style={[
                      styles.itemProgressFill,
                      { backgroundColor: theme.colors.primary },
                    ]}
                  />
                </View>
              ) : null}
            </View>
          );
        })}
      </Section>

      <Sheet
        testID="offline-network-consent-sheet"
        visible={consentRequest !== null}
        onClose={() => setConsentRequest(null)}
        title={m.downloadNetworkWarningTitle}
        closeLabel={m.commonCancel}
      >
        <View style={{ gap: theme.space['3'] }}>
          <Text variant="body-sm" tone="muted">
            {m.downloadNetworkWarningBody}
          </Text>
          <Button
            testID="offline-network-continue-cellular"
            label={m.downloadNetworkContinue}
            variant="primary"
            fullWidth
            onPress={() => handleConsentChoice(false)}
          />
          <Button
            testID="offline-network-use-wifi"
            label={m.downloadNetworkUseWifi}
            variant="outline"
            fullWidth
            onPress={() => handleConsentChoice(true)}
          />
          <Button
            testID="offline-network-cancel"
            label={m.commonCancel}
            variant="ghost"
            fullWidth
            onPress={() => setConsentRequest(null)}
          />
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  progressTrack: {
    height: 6,
    width: '100%',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
  },
  rowTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  itemProgressTrack: {
    height: 3,
    width: '100%',
  },
  itemProgressFill: {
    height: '100%',
    width: '45%',
  },
});
