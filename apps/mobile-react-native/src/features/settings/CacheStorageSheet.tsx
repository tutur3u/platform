import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  Sheet,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  ALLOWED_CACHE_MAX_BYTES,
  CACHE_CATEGORY_HUE,
  CACHE_STORAGE_CATEGORIES,
  calculateUsagePercent,
  formatStorageBytes,
} from './offlineStorageLogic';
import type { CacheStorageCategory, CacheStorageSnapshot } from './partsTypes';

export interface CacheStorageSheetProps {
  /** Required account + workspace key; changing it closes dialogs, resets errors, and drops late writes. */
  scopeKey: string;
  visible: boolean;
  status: ScreenStatus;
  hasWorkspace: boolean;
  workspaceName?: string | null;
  snapshot: CacheStorageSnapshot | null;
  /** Number of unsent/queued local edits in this scope; never deleted by Clear cached data. */
  pendingChangesCount: number;
  preparationRunning?: boolean;
  offline?: boolean;
  locale?: Locale;
  onSetMaxBytes: (bytes: number) => void | Promise<void>;
  onClearCache: () => void | Promise<void>;
  onRetry?: () => void;
  onClose: () => void;
}

function categoryLabel(category: CacheStorageCategory, locale: Locale): string {
  const m = getMessages(locale);
  switch (category) {
    case 'mailMedia':
      return m.cacheCategoryMailMedia;
    case 'mail':
      return m.cacheCategoryMail;
    case 'messages':
      return m.cacheCategoryMessages;
    case 'tasks':
      return m.cacheCategoryTasks;
    case 'calendar':
      return m.cacheCategoryCalendar;
    case 'finance':
      return m.cacheCategoryFinance;
    case 'other':
      return m.cacheCategoryOther;
  }
}

export function CacheStorageSheet({
  scopeKey,
  visible,
  status,
  hasWorkspace,
  workspaceName,
  snapshot,
  pendingChangesCount,
  preparationRunning = false,
  offline = false,
  locale = 'en',
  onSetMaxBytes,
  onClearCache,
  onRetry,
  onClose,
}: CacheStorageSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [attemptedLimit, setAttemptedLimit] = useState<number | null>(null);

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
    setConfirmClearOpen(false);
    setActionError(null);
    setAttemptedLimit(null);
  }, [scopeKey]);

  useEffect(() => {
    if (!visible || status === 'no-permission') {
      setConfirmClearOpen(false);
      setActionError(null);
      setAttemptedLimit(null);
    }
  }, [visible, status]);

  const submitLock = useSubmitLock();
  const controlsDisabled = submitLock.isLocked || preparationRunning;
  const displayedMaxBytes = attemptedLimit ?? snapshot?.maxBytes ?? null;

  const handleSelectLimit = useCallback(
    (bytes: number) => {
      if (controlsDisabled || !snapshot) return;
      if (bytes === snapshot.maxBytes && actionError === null) return;
      submitLock.run(async () => {
        const generation = ++generationRef.current;
        setActionError(null);
        setAttemptedLimit(bytes);
        try {
          await onSetMaxBytes(bytes);
          if (mountedRef.current && generationRef.current === generation) {
            setAttemptedLimit(null);
          }
        } catch {
          if (mountedRef.current && generationRef.current === generation) {
            // Revert to what the phone actually holds on failure.
            setAttemptedLimit(null);
            setActionError(m.cacheStorageError);
          }
        }
      });
    },
    [
      actionError,
      controlsDisabled,
      m.cacheStorageError,
      onSetMaxBytes,
      snapshot,
      submitLock,
    ]
  );

  const handleConfirmClear = useCallback(() => {
    if (
      !hasWorkspace ||
      preparationRunning ||
      !snapshot ||
      snapshot.totalBytes === 0
    ) {
      setConfirmClearOpen(false);
      return;
    }
    submitLock.run(async () => {
      const generation = ++generationRef.current;
      setActionError(null);
      try {
        await onClearCache();
        if (mountedRef.current && generationRef.current === generation) {
          setConfirmClearOpen(false);
        }
      } catch {
        if (mountedRef.current && generationRef.current === generation) {
          setConfirmClearOpen(false);
          setActionError(m.cacheStorageError);
        }
      }
    });
  }, [
    hasWorkspace,
    m.cacheStorageError,
    onClearCache,
    preparationRunning,
    snapshot,
    submitLock,
  ]);

  const nonZeroCategoryLabels = useMemo(() => {
    if (!snapshot) return [];
    return CACHE_STORAGE_CATEGORIES.filter(
      (cat) => (snapshot.categoryBytes[cat] ?? 0) > 0
    ).map((cat) => categoryLabel(cat, locale));
  }, [locale, snapshot]);

  const clearConfirmSummary = useMemo(() => {
    if (!snapshot) return '';
    const scopeLabel = workspaceName?.trim() || m.offlineCurrentScopeFallback;
    return formatMessage(
      m.offlineClearCacheConfirmSummary,
      {
        size: formatStorageBytes(snapshot.totalBytes, locale),
        scope: scopeLabel,
        pending: pendingChangesCount,
      },
      locale
    );
  }, [
    locale,
    m.offlineClearCacheConfirmSummary,
    m.offlineCurrentScopeFallback,
    pendingChangesCount,
    snapshot,
    workspaceName,
  ]);

  const percentUsed = snapshot
    ? calculateUsagePercent(snapshot.totalBytes, snapshot.maxBytes)
    : 0;

  return (
    <>
      <Sheet
        testID="cache-storage-sheet"
        visible={visible}
        onClose={() => {
          if (!submitLock.isLocked) onClose();
        }}
        title={m.cacheStorageTitle}
        closeLabel={m.commonClose}
        dismissDisabled={submitLock.isLocked}
      >
        <View style={{ gap: theme.space['4'] }}>
          {status === 'no-permission' ? (
            <EmptyState
              icon="lock-closed-outline"
              tone="gray"
              title={m.screenNoPermissionTitle}
              description={m.screenNoPermissionDescription}
            />
          ) : status === 'loading' ||
            (status === 'ready' && snapshot === null) ? (
            <SkeletonRows count={4} loadingLabel={m.commonLoading} />
          ) : status === 'error' && snapshot === null ? (
            <ErrorState
              title={m.cacheStorageError}
              retryLabel={onRetry ? m.commonRetry : undefined}
              onRetry={onRetry}
            />
          ) : snapshot === null ? (
            <EmptyState
              icon="server-outline"
              tone="gray"
              title={m.offlineCacheEmpty}
            />
          ) : (
            <>
              <Text variant="body-sm" tone="muted">
                {m.cacheStorageDescription}
              </Text>

              {offline ? (
                <Banner
                  testID="cache-storage-offline-banner"
                  tone="offline"
                  title={m.screenOfflineTitle}
                  description={m.screenOfflineDescription}
                />
              ) : null}

              {actionError ? (
                <Banner
                  testID="cache-storage-error-banner"
                  tone="error"
                  title={actionError}
                />
              ) : null}

              {hasWorkspace ? (
                <>
                  <Card testID="cache-storage-summary-card">
                    <View style={{ gap: theme.space['2'] }}>
                      <View style={styles.summaryTopRow}>
                        <Text variant="title" testID="cache-storage-percent">
                          {`${percentUsed}%`}
                        </Text>
                        <Text
                          variant="ui-sm"
                          tone="muted"
                          testID="cache-storage-usage"
                        >
                          {`${formatStorageBytes(snapshot.totalBytes, locale)} / ${formatStorageBytes(snapshot.maxBytes, locale)}`}
                        </Text>
                      </View>
                      <View
                        accessible={false}
                        style={[
                          styles.barTrack,
                          {
                            backgroundColor: theme.colors.surfaceSunken,
                            borderRadius: theme.radius.full,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.barFill,
                            {
                              width: `${percentUsed}%`,
                              backgroundColor: theme.colors.primary,
                              borderRadius: theme.radius.full,
                            },
                          ]}
                        />
                      </View>
                      <Text variant="small" tone="muted">
                        {m.cacheStorageEstimateNote}
                      </Text>
                      <Text variant="small" tone="muted">
                        {m.offlineStorageScope}
                      </Text>
                    </View>
                  </Card>

                  <View style={{ gap: theme.space['2'] }}>
                    {CACHE_STORAGE_CATEGORIES.map((category) => {
                      const bytes = snapshot.categoryBytes[category] ?? 0;
                      const hue = CACHE_CATEGORY_HUE[category];
                      const ratio =
                        snapshot.totalBytes > 0
                          ? Math.min(
                              100,
                              Math.round((100 * bytes) / snapshot.totalBytes)
                            )
                          : 0;
                      return (
                        <View
                          key={category}
                          testID={`cache-category-${category}`}
                          style={{ gap: theme.space['1'] }}
                        >
                          <View style={styles.categoryHeader}>
                            <View
                              style={[
                                styles.categoryLeft,
                                { gap: theme.space['2'] },
                              ]}
                            >
                              <View
                                accessible={false}
                                style={[
                                  styles.categoryDot,
                                  { backgroundColor: theme.hues[hue].ink },
                                ]}
                              />
                              <Text variant="body-sm">
                                {categoryLabel(category, locale)}
                              </Text>
                            </View>
                            <Text variant="small" tone="muted">
                              {formatStorageBytes(bytes, locale)}
                            </Text>
                          </View>
                          <View
                            accessible={false}
                            style={[
                              styles.categoryTrack,
                              {
                                backgroundColor: theme.colors.surfaceSunken,
                                borderRadius: theme.radius.full,
                              },
                            ]}
                          >
                            <View
                              style={[
                                styles.categoryFill,
                                {
                                  width: `${ratio}%`,
                                  backgroundColor: theme.hues[hue].ink,
                                  borderRadius: theme.radius.full,
                                },
                              ]}
                            />
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </>
              ) : (
                <Banner
                  testID="cache-storage-needs-workspace"
                  tone="info"
                  title={m.offlineStorageNeedsWorkspace}
                />
              )}

              <View style={{ gap: theme.space['2'] }}>
                <Text variant="ui" accessibilityRole="header">
                  {m.cacheStorageLimit}
                </Text>
                <View style={[styles.chipsRow, { gap: theme.space['2'] }]}>
                  {ALLOWED_CACHE_MAX_BYTES.map((bytes) => {
                    const selected = displayedMaxBytes === bytes;
                    const label = formatStorageBytes(bytes, locale);
                    return (
                      <Pressable
                        key={bytes}
                        testID={`cache-limit-${bytes}`}
                        disabled={controlsDisabled}
                        accessibilityRole="radio"
                        accessibilityLabel={label}
                        accessibilityState={{
                          selected,
                          disabled: controlsDisabled,
                        }}
                        onPress={() => handleSelectLimit(bytes)}
                        style={({ pressed }) => [
                          styles.chip,
                          {
                            minHeight: theme.mobile.touchTarget,
                            paddingHorizontal: theme.space['3'],
                            borderRadius: theme.radius.full,
                            borderWidth: selected ? theme.focus.width : 1,
                            borderColor: selected
                              ? theme.colors.primary
                              : theme.colors.borderStrong,
                            backgroundColor: selected
                              ? theme.colors.accent
                              : theme.colors.surface,
                            opacity: controlsDisabled
                              ? 0.45
                              : pressed
                                ? 0.8
                                : 1,
                          },
                        ]}
                      >
                        <Text variant="ui-sm">{label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <Button
                testID="cache-storage-clear-button"
                label={m.cacheStorageClear}
                variant="outline"
                icon="trash-outline"
                fullWidth
                disabled={
                  controlsDisabled || !hasWorkspace || snapshot.totalBytes === 0
                }
                onPress={() => setConfirmClearOpen(true)}
              />
            </>
          )}
        </View>
      </Sheet>

      <Dialog
        testID="cache-storage-clear-dialog"
        visible={
          confirmClearOpen && visible && snapshot !== null && hasWorkspace
        }
        title={m.cacheStorageClear}
        description={clearConfirmSummary}
        confirmLabel={m.cacheStorageClear}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={submitLock.isLocked}
        onConfirm={handleConfirmClear}
        onCancel={() => setConfirmClearOpen(false)}
      >
        <View style={{ gap: theme.space['1.5'] }}>
          {nonZeroCategoryLabels.length > 0 ? (
            <Text
              testID="cache-clear-categories-summary"
              variant="small"
              tone="muted"
            >
              {formatMessage(
                m.offlineClearCacheCategoriesLabel,
                { categories: nonZeroCategoryLabels.join(', ') },
                locale
              )}
            </Text>
          ) : null}
          <Text variant="small" tone="muted">
            {m.offlineClearScopeDescription}
          </Text>
        </View>
      </Dialog>
    </>
  );
}

const styles = StyleSheet.create({
  summaryTopRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  barTrack: {
    height: 8,
    width: '100%',
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
  },
  categoryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  categoryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  categoryDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  categoryTrack: {
    height: 4,
    width: '100%',
    overflow: 'hidden',
  },
  categoryFill: {
    height: '100%',
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  chip: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
