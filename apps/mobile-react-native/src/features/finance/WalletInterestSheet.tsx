import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  ListRow,
  ScreenStateGate,
  Section,
  Sheet,
  SkeletonRows,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { CustomDateRangeSheet } from './CustomDateRangeSheet';
import { defaultTodayIso, normalizeIsoDate } from './financeHelpers';
import { WalletInterestRateSheet } from './WalletInterestRateSheet';
import {
  WalletInterestAccruedCard,
  WalletInterestMoneyRow,
  WalletInterestPendingDepositsSection,
  WalletInterestProjectionSection,
  WalletInterestRateHistorySection,
} from './WalletInterestSections';
import { WalletInterestSettingsSheet } from './WalletInterestSettingsSheet';
import {
  FINANCE_MAX_DATE,
  FINANCE_MIN_DATE,
  readServerFieldEntries,
} from './walletValidation';
import type {
  CustomDateRangeValue,
  WalletInterestHistoricalResult,
  WalletInterestProjectionPeriod,
  WalletInterestProvider,
  WalletInterestRatePayload,
  WalletInterestSettingsPayload,
  WalletInterestSummaryData,
} from './walletTypes';

export interface WalletInterestSheetProps {
  /** Account + workspace scope; changes reset state and ignore late answers. */
  scopeKey: string;
  walletId: string;
  visible: boolean;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  summary: WalletInterestSummaryData | null;
  showAmounts?: boolean;
  /** Mirrors Flutter `session.allows('view_transactions')`. */
  canViewTransactions?: boolean;
  /** Mirrors Flutter `session.allows('update_wallets')`. */
  canUpdateWallets?: boolean;
  todayIso?: string;
  formatDateLabel?: (isoDate: string) => string;
  describeError?: (error: unknown) => string | null | undefined;
  onRefresh?: () => void;
  onSaveSettings?: (
    payload: WalletInterestSettingsPayload
  ) => void | Promise<void>;
  onAddRate?: (payload: WalletInterestRatePayload) => void | Promise<void>;
  onToggleEnabled?: (nextEnabled: boolean) => void | Promise<void>;
  onRemoveInterest?: () => void | Promise<void>;
  onCalculateHistorical?: (
    range: CustomDateRangeValue
  ) => Promise<WalletInterestHistoricalResult>;
  onPickDate?: (
    currentIso: string | null,
    bounds?: { minDate?: string; maxDate?: string }
  ) => Promise<string | null> | string | null | void;
  onClose: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

function providerLabel(provider: WalletInterestProvider): string {
  return provider === 'zalopay' ? 'ZaloPay' : 'MoMo';
}

function isUnconfirmedFailure(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return true;
  const rec = error as {
    statusCode?: unknown;
    status?: unknown;
    unconfirmed?: unknown;
  };
  if (rec.unconfirmed === true) return true;
  const status =
    typeof rec.statusCode === 'number'
      ? rec.statusCode
      : typeof rec.status === 'number'
        ? rec.status
        : undefined;
  if (status !== undefined && status >= 400 && status < 500) {
    return false;
  }
  if (status === undefined && readServerFieldEntries(error).length > 0) {
    return false;
  }
  return true;
}

/**
 * Wallet interest tracking sheet matching Flutter `wallet_interest_sheet.dart`
 * and `wallet_interest_extras.dart`.
 */
export function WalletInterestSheet(props: WalletInterestSheetProps) {
  return (
    <WalletInterestSheetContent
      key={`${props.scopeKey}:${props.walletId}`}
      {...props}
    />
  );
}

function WalletInterestSheetContent({
  scopeKey,
  walletId,
  visible,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  summary,
  showAmounts = false,
  canViewTransactions = true,
  canUpdateWallets = false,
  todayIso,
  formatDateLabel,
  describeError,
  onRefresh,
  onSaveSettings,
  onAddRate,
  onToggleEnabled,
  onRemoveInterest,
  onCalculateHistorical,
  onPickDate,
  onClose,
  onRetry,
  errorDescription,
}: WalletInterestSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [period, setPeriod] = useState<WalletInterestProjectionPeriod>('month');
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [historicalPickerOpen, setHistoricalPickerOpen] = useState(false);
  const [historicalRange, setHistoricalRange] =
    useState<CustomDateRangeValue | null>(null);
  const [historicalLoading, setHistoricalLoading] = useState(false);
  const [historicalError, setHistoricalError] = useState(false);
  const [historicalResult, setHistoricalResult] =
    useState<WalletInterestHistoricalResult | null>(null);

  const epochRef = useRef(0);
  const pendingEpochRef = useRef(0);
  const resolvedTodayIso = useMemo(
    () => normalizeIsoDate(todayIso) ?? defaultTodayIso(),
    [todayIso]
  );

  useEffect(() => {
    epochRef.current += 1;
    setPeriod('month');
    setUnconfirmed(false);
    setSettingsOpen(false);
    setRateOpen(false);
    setRemoveOpen(false);
    setHistoricalPickerOpen(false);
    setHistoricalRange(null);
    setHistoricalLoading(false);
    setHistoricalError(false);
    setHistoricalResult(null);
  }, [scopeKey, walletId, visible]);

  useEffect(
    () => () => {
      epochRef.current += 1;
    },
    []
  );

  const mutationLock = useSubmitLock({
    onError: () => {
      if (pendingEpochRef.current !== epochRef.current) return;
      setRemoveOpen(false);
      setUnconfirmed(true);
    },
  });

  const effectiveStatus: ScreenStatus =
    !canViewTransactions || status === 'no-permission'
      ? 'no-permission'
      : status === 'ready' && summary === null
        ? 'empty'
        : status;

  useEffect(() => {
    if (effectiveStatus === 'no-permission') {
      setSettingsOpen(false);
      setRateOpen(false);
      setRemoveOpen(false);
      setHistoricalPickerOpen(false);
    } else if (!canUpdateWallets) {
      setSettingsOpen(false);
      setRateOpen(false);
      setRemoveOpen(false);
    }
  }, [effectiveStatus, canUpdateWallets]);

  const config = summary?.config ?? null;
  const canWrite =
    effectiveStatus === 'ready' &&
    canUpdateWallets &&
    !unconfirmed &&
    !mutationLock.isLocked;

  const clearHistorical = () => {
    setHistoricalRange(null);
    setHistoricalResult(null);
    setHistoricalError(false);
    setHistoricalLoading(false);
  };

  const handleRefresh = () => {
    setUnconfirmed(false);
    clearHistorical();
    onRefresh?.();
  };

  const runHistorical = async (range: CustomDateRangeValue) => {
    if (!onCalculateHistorical || !canViewTransactions) return;
    setHistoricalPickerOpen(false);
    setHistoricalRange(range);
    setHistoricalLoading(true);
    setHistoricalError(false);
    setHistoricalResult(null);
    const epoch = epochRef.current;
    try {
      const result = await onCalculateHistorical(range);
      if (epoch !== epochRef.current) return;
      setHistoricalResult(result);
    } catch {
      if (epoch !== epochRef.current) return;
      setHistoricalError(true);
    } finally {
      if (epoch === epochRef.current) {
        setHistoricalLoading(false);
      }
    }
  };

  const projectionBucket = summary?.projections[period] ?? null;
  const hasAnyProjection =
    summary !== null &&
    Object.values(summary.projections).some((bucket) => bucket !== undefined);
  const showEnableFooter =
    effectiveStatus === 'ready' &&
    summary !== null &&
    config === null &&
    summary.setupEnabled &&
    canWrite &&
    Boolean(onSaveSettings);

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        dismissDisabled={mutationLock.isLocked}
        title={m.financeWalletInterest}
        closeLabel={m.commonClose}
        testID="wallet-interest-sheet"
        footer={
          showEnableFooter ? (
            <Button
              testID="wallet-interest-enable"
              label={m.financeInterestEnable}
              variant="primary"
              onPress={() => setSettingsOpen(true)}
              fullWidth
            />
          ) : undefined
        }
      >
        <ScreenStateGate
          status={effectiveStatus}
          offline={offline}
          hasSavedContent={summary !== null}
          errorBanner={errorBanner}
          emptyIcon="trending-up-outline"
          onRetry={onRetry ?? onRefresh}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.financeInterestOff,
            errorTitle: m.commonSomethingWentWrong,
            errorDescription,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          {summary && config === null ? (
            unconfirmed ? (
              <Banner
                testID="wallet-interest-unconfirmed"
                tone="warning"
                title={m.financeInterestUnconfirmed}
                actionLabel={onRefresh ? m.commonRefresh : undefined}
                onAction={onRefresh ? handleRefresh : undefined}
              />
            ) : (
              <EmptyState
                testID="wallet-interest-off-state"
                icon="trending-up-outline"
                tone="blue"
                title={m.financeInterestOff}
              />
            )
          ) : summary && config !== null ? (
            <View style={{ gap: theme.space['4'] }}>
              <Section grouped>
                <ListRow
                  testID="wallet-interest-provider-row"
                  title={providerLabel(config.provider)}
                  subtitle={
                    config.enabled ? undefined : m.financeInterestPaused
                  }
                  value={
                    summary.currentRate !== null
                      ? formatMessage(
                          m.financeInterestPercent,
                          { rate: summary.currentRate },
                          locale
                        )
                      : undefined
                  }
                />
              </Section>

              {unconfirmed ? (
                <Banner
                  testID="wallet-interest-unconfirmed"
                  tone="warning"
                  title={m.financeInterestUnconfirmed}
                  actionLabel={onRefresh ? m.commonRefresh : undefined}
                  onAction={onRefresh ? handleRefresh : undefined}
                />
              ) : null}

              {config.enabled ? (
                <>
                  <WalletInterestAccruedCard
                    summary={summary}
                    locale={locale}
                    showAmounts={showAmounts}
                  />

                  {hasAnyProjection ? (
                    <WalletInterestProjectionSection
                      period={period}
                      bucket={projectionBucket}
                      currency={summary.currency}
                      locale={locale}
                      showAmounts={showAmounts}
                      onPeriodChange={setPeriod}
                    />
                  ) : null}

                  <WalletInterestPendingDepositsSection
                    deposits={summary.pendingDeposits}
                    currency={summary.currency}
                    locale={locale}
                    showAmounts={showAmounts}
                  />

                  {onCalculateHistorical ? (
                    <View style={{ gap: theme.space['2'] }}>
                      <Section grouped>
                        <ListRow
                          testID="wallet-interest-historical-row"
                          title={m.financeInterestHistorical}
                          subtitle={
                            historicalRange
                              ? `${formatDateLabel ? formatDateLabel(historicalRange.startDate) : historicalRange.startDate} – ${formatDateLabel ? formatDateLabel(historicalRange.endDate) : historicalRange.endDate}`
                              : undefined
                          }
                          showChevron
                          onPress={() => setHistoricalPickerOpen(true)}
                        />
                      </Section>
                      {historicalLoading ? (
                        <SkeletonRows
                          count={1}
                          loadingLabel={m.commonLoading}
                          testID="wallet-interest-historical-loading"
                        />
                      ) : historicalError ? (
                        <Banner
                          testID="wallet-interest-historical-error"
                          tone="error"
                          title={m.commonSomethingWentWrong}
                          actionLabel={
                            historicalRange ? m.commonRetry : undefined
                          }
                          onAction={
                            historicalRange
                              ? () => {
                                  void runHistorical(historicalRange);
                                }
                              : undefined
                          }
                        />
                      ) : historicalResult ? (
                        <Section grouped>
                          <WalletInterestMoneyRow
                            testID="wallet-interest-historical-result"
                            label={m.financeInterestTotal}
                            amount={historicalResult.totalInterest}
                            currency={historicalResult.currency}
                            locale={locale}
                            showAmounts={showAmounts}
                            approximate={Boolean(historicalResult.isEstimate)}
                          />
                        </Section>
                      ) : null}
                    </View>
                  ) : null}
                </>
              ) : null}

              <WalletInterestRateHistorySection
                rates={summary.rates}
                locale={locale}
              />

              {canUpdateWallets ? (
                <Section grouped>
                  {onSaveSettings ? (
                    <ListRow
                      testID="wallet-interest-action-settings"
                      title={m.financeInterestSettings}
                      disabled={!canWrite}
                      showChevron
                      divider
                      onPress={() => setSettingsOpen(true)}
                    />
                  ) : null}
                  {onAddRate ? (
                    <ListRow
                      testID="wallet-interest-action-add-rate"
                      title={m.financeInterestAddRate}
                      disabled={!canWrite}
                      showChevron
                      divider
                      onPress={() => setRateOpen(true)}
                    />
                  ) : null}
                  {onToggleEnabled ? (
                    <ListRow
                      testID="wallet-interest-action-toggle"
                      title={
                        config.enabled
                          ? m.financeInterestPause
                          : m.financeInterestResume
                      }
                      disabled={!canWrite}
                      divider={Boolean(onRemoveInterest)}
                      onPress={() => {
                        if (
                          effectiveStatus === 'no-permission' ||
                          !canUpdateWallets
                        ) {
                          return;
                        }
                        const epoch = epochRef.current;
                        pendingEpochRef.current = epoch;
                        mutationLock.run(async () => {
                          await onToggleEnabled(!config.enabled);
                          if (epoch !== epochRef.current) return;
                          clearHistorical();
                        });
                      }}
                    />
                  ) : null}
                  {onRemoveInterest ? (
                    <ListRow
                      testID="wallet-interest-action-remove"
                      title={m.financeInterestRemove}
                      destructive
                      disabled={!canWrite}
                      onPress={() => setRemoveOpen(true)}
                    />
                  ) : null}
                </Section>
              ) : null}
            </View>
          ) : null}
        </ScreenStateGate>
      </Sheet>

      {onSaveSettings ? (
        <WalletInterestSettingsSheet
          scopeKey={scopeKey}
          walletId={walletId}
          visible={
            settingsOpen &&
            effectiveStatus !== 'no-permission' &&
            canUpdateWallets
          }
          config={config}
          locale={locale}
          canUpdateWallets={
            effectiveStatus !== 'no-permission' && canUpdateWallets
          }
          formatDateLabel={formatDateLabel}
          describeError={describeError}
          onPickStartDate={
            onPickDate
              ? (current) =>
                  onPickDate(current, {
                    minDate: FINANCE_MIN_DATE,
                    maxDate: FINANCE_MAX_DATE,
                  })
              : undefined
          }
          onPickEndDate={
            onPickDate
              ? (current, minDate) =>
                  onPickDate(current, {
                    minDate: minDate ?? FINANCE_MIN_DATE,
                    maxDate: FINANCE_MAX_DATE,
                  })
              : undefined
          }
          onSave={async (payload) => {
            if (effectiveStatus === 'no-permission' || !canUpdateWallets) {
              return;
            }
            const epoch = epochRef.current;
            try {
              await onSaveSettings(payload);
              if (epoch === epochRef.current) clearHistorical();
            } catch (err) {
              if (epoch === epochRef.current && isUnconfirmedFailure(err)) {
                setUnconfirmed(true);
              }
              throw err;
            }
          }}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}

      {onAddRate ? (
        <WalletInterestRateSheet
          scopeKey={scopeKey}
          walletId={walletId}
          visible={
            rateOpen && effectiveStatus !== 'no-permission' && canUpdateWallets
          }
          locale={locale}
          canUpdateWallets={
            effectiveStatus !== 'no-permission' && canUpdateWallets
          }
          formatDateLabel={formatDateLabel}
          describeError={describeError}
          onPickEffectiveDate={
            onPickDate
              ? (current) =>
                  onPickDate(current, {
                    minDate: FINANCE_MIN_DATE,
                    maxDate: FINANCE_MAX_DATE,
                  })
              : undefined
          }
          onSave={async (payload) => {
            if (effectiveStatus === 'no-permission' || !canUpdateWallets) {
              return;
            }
            const epoch = epochRef.current;
            try {
              await onAddRate(payload);
              if (epoch === epochRef.current) clearHistorical();
            } catch (err) {
              if (epoch === epochRef.current && isUnconfirmedFailure(err)) {
                setUnconfirmed(true);
              }
              throw err;
            }
          }}
          onClose={() => setRateOpen(false)}
        />
      ) : null}

      <CustomDateRangeSheet
        scopeKey={scopeKey}
        contextKey={walletId}
        visible={historicalPickerOpen && effectiveStatus !== 'no-permission'}
        locale={locale}
        initialStartDate={historicalRange?.startDate ?? null}
        initialEndDate={historicalRange?.endDate ?? null}
        maxDateIso={resolvedTodayIso}
        todayIso={resolvedTodayIso}
        formatDateLabel={formatDateLabel}
        onPickStartDate={
          onPickDate
            ? (current, bounds) => onPickDate(current, bounds)
            : undefined
        }
        onPickEndDate={
          onPickDate
            ? (current, bounds) => onPickDate(current, bounds)
            : undefined
        }
        onApply={(range) => {
          void runHistorical(range);
        }}
        onClose={() => setHistoricalPickerOpen(false)}
      />

      <Dialog
        visible={
          removeOpen && effectiveStatus !== 'no-permission' && canUpdateWallets
        }
        title={m.financeInterestRemove}
        description={m.financeInterestRemoveDescription}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={mutationLock.isLocked}
        onConfirm={() => {
          if (
            !onRemoveInterest ||
            effectiveStatus === 'no-permission' ||
            !canUpdateWallets
          ) {
            return;
          }
          const epoch = epochRef.current;
          pendingEpochRef.current = epoch;
          mutationLock.run(async () => {
            await onRemoveInterest();
            if (epoch !== epochRef.current) return;
            clearHistorical();
            setRemoveOpen(false);
          });
        }}
        onCancel={() => {
          if (!mutationLock.isLocked) setRemoveOpen(false);
        }}
        testID="wallet-interest-remove-dialog"
      />
    </>
  );
}
