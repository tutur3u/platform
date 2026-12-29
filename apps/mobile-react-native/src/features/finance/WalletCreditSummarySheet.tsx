import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  formatMoney,
  moneyAccessibilityLabel,
} from '../../logic/finance/decimal';
import {
  Button,
  Card,
  ListRow,
  ScreenStateGate,
  Section,
  Sheet,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type {
  WalletCreditAction,
  WalletCreditSummaryData,
} from './walletTypes';

export interface WalletCreditSummarySheetProps {
  /** Account + workspace scope. */
  scopeKey: string;
  walletId: string;
  visible: boolean;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  summary: WalletCreditSummaryData | null;
  showAmounts?: boolean;
  /** Mirrors Flutter `session.allows('view_transactions')`. */
  canViewTransactions?: boolean;
  /** Mirrors Flutter `session.allows('create_transactions')`. */
  canCreateTransactions?: boolean;
  onSelectAction?: (action: WalletCreditAction) => void;
  onClose: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

/**
 * Credit wallet summary sheet matching Flutter `wallet_credit_sheet.dart`.
 * Hides utilization bar and masks values + screen-reader labels when amounts
 * are hidden. Never mixes currencies.
 */
export function WalletCreditSummarySheet({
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
  canCreateTransactions = false,
  onSelectAction,
  onClose,
  onRetry,
  errorDescription,
}: WalletCreditSummarySheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  useEffect(() => {
    // Scope or wallet switch resets any derived render focus cleanly.
  }, [scopeKey, walletId]);

  const effectiveStatus: ScreenStatus =
    !canViewTransactions || status === 'no-permission'
      ? 'no-permission'
      : status === 'ready' && summary === null
        ? 'empty'
        : status;

  const canAct =
    effectiveStatus === 'ready' &&
    summary !== null &&
    canCreateTransactions &&
    Boolean(onSelectAction);

  const renderMoneyRow = (
    testID: string,
    label: string,
    rawAmount: string,
    currency: string,
    approximate: boolean,
    divider: boolean
  ) => {
    const formatted = formatMoney(rawAmount, currency, {
      showAmounts,
      approximate,
    });
    const a11yAmount = moneyAccessibilityLabel(formatted, {
      showAmounts,
      hiddenLabel: m.financeHiddenAmount,
      unreadableLabel: m.financeUnreadableAmount,
    });
    return (
      <ListRow
        key={testID}
        testID={testID}
        title={label}
        divider={divider}
        accessibilityLabel={`${label}, ${a11yAmount}`}
        trailing={
          <Text
            variant="numeric"
            accessibilityLabel={a11yAmount}
            testID={`${testID}-value`}
          >
            {formatted}
          </Text>
        }
      />
    );
  };

  const clampedUtilization =
    summary !== null && Number.isFinite(summary.utilizationPercent)
      ? Math.max(0, Math.min(100, Math.round(summary.utilizationPercent)))
      : 0;
  const displayUtilization =
    summary !== null && Number.isFinite(summary.utilizationPercent)
      ? Math.round(summary.utilizationPercent)
      : 0;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.financeCreditSummary}
      closeLabel={m.commonClose}
      testID="wallet-credit-summary-sheet"
      footer={
        canAct && onSelectAction ? (
          <Button
            testID="wallet-credit-action-payment"
            label={m.financeCreditPayment}
            variant="primary"
            onPress={() => onSelectAction('payment')}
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
        emptyIcon="card-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeCreditSummaryEmpty,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {summary ? (
          <View style={{ gap: theme.space['4'] }}>
            <Section grouped>
              {renderMoneyRow(
                'wallet-credit-limit',
                m.financeCreditLimit,
                summary.limit,
                summary.currency,
                Boolean(summary.isEstimate),
                true
              )}
              {renderMoneyRow(
                'wallet-credit-available',
                m.financeCreditAvailable,
                summary.available,
                summary.currency,
                Boolean(summary.isEstimate),
                true
              )}
              {renderMoneyRow(
                'wallet-credit-outstanding',
                m.financeCreditOutstanding,
                summary.outstanding,
                summary.currency,
                Boolean(summary.isEstimate),
                true
              )}
              {renderMoneyRow(
                'wallet-credit-statement-balance',
                m.financeCreditStatementBalance,
                summary.statementBalance,
                summary.currency,
                Boolean(summary.isEstimate),
                true
              )}
              {renderMoneyRow(
                'wallet-credit-current-activity',
                m.financeCreditCurrentActivity,
                summary.activity,
                summary.currency,
                Boolean(summary.isEstimate),
                false
              )}
            </Section>

            {showAmounts ? (
              <Card testID="wallet-credit-utilization-card">
                <View style={{ gap: theme.space['2'] }}>
                  <Text variant="ui-sm" testID="wallet-credit-utilization-text">
                    {formatMessage(
                      m.financeCreditUtilization,
                      { percent: displayUtilization },
                      locale
                    )}
                  </Text>
                  <View
                    testID="wallet-credit-utilization-bar"
                    accessibilityRole="progressbar"
                    accessibilityLabel={formatMessage(
                      m.financeCreditUtilization,
                      { percent: displayUtilization },
                      locale
                    )}
                    accessibilityValue={{
                      min: 0,
                      max: 100,
                      now: clampedUtilization,
                    }}
                    style={[
                      styles.track,
                      {
                        backgroundColor: theme.colors.surfaceSunken,
                        borderRadius: theme.radius.full,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.fill,
                        {
                          width: `${clampedUtilization}%`,
                          backgroundColor:
                            displayUtilization >= 90
                              ? theme.hues.red.fill
                              : displayUtilization >= 75
                                ? theme.hues.orange.fill
                                : theme.colors.primary,
                          borderRadius: theme.radius.full,
                        },
                      ]}
                    />
                  </View>
                </View>
              </Card>
            ) : null}

            <Section grouped>
              <ListRow
                testID="wallet-credit-next-statement"
                title={m.financeCreditNextStatement}
                subtitle={summary.nextStatementDateLabel}
                divider
              />
              <ListRow
                testID="wallet-credit-payment-due"
                title={m.financeCreditPaymentDue}
                subtitle={summary.nextPaymentDateLabel}
              />
            </Section>

            {canAct && onSelectAction ? (
              <Section grouped>
                <ListRow
                  testID="wallet-credit-action-charge"
                  title={m.financeCreditCharge}
                  leadingIcon="card-outline"
                  showChevron
                  divider
                  onPress={() => onSelectAction('charge')}
                />
                <ListRow
                  testID="wallet-credit-action-refund"
                  title={m.financeCreditRefund}
                  leadingIcon="refresh-outline"
                  showChevron
                  onPress={() => onSelectAction('refund')}
                />
              </Section>
            ) : null}
          </View>
        ) : null}
      </ScreenStateGate>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 8,
    width: '100%',
    overflow: 'hidden',
  },
  fill: {
    height: 8,
  },
});
