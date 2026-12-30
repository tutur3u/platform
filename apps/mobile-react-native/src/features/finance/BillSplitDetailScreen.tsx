import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { moneyAccessibilityLabel } from '../../logic/finance/decimal';
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  BillSplitActivityPanel,
  type BillSplitActivityStatus,
} from './BillSplitActivityPanel';
import {
  buildBillSplitShareUrl,
  currencyMinorDigitsForSplit,
  formatBillSplitMinor,
  normalizeCurrencyCode,
} from './splitLogic';
import type {
  BillSplitActivityEvent,
  BillSplitCommentPayload,
  BillSplitPaymentConfirmPayload,
  BillSplitProofImage,
  BillSplitProofInput,
  BillSplitRecord,
  BillSplitSettlementRecordPayload,
} from './splitTypes';

export interface BillSplitDetailScreenProps {
  /** Required feature flag; when false nothing renders (no title, button or a11y label). */
  enabled: boolean;
  /** Required account + workspace scope key; resets transient state on change. */
  scopeKey: string;
  workspaceId: string;
  splitId: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  split: BillSplitRecord | null;
  participantId?: string | null;
  settlement?: boolean;
  /** Optional https origin for signed-in links (defaults to https://tuturuuu.com). */
  shareOrigin?: string;
  showAmounts?: boolean;
  activityStatus?: BillSplitActivityStatus;
  events?: readonly BillSplitActivityEvent[];
  onToggleAmounts?: () => void;
  onCopyLink?: (url: string) => void | Promise<void>;
  onOpenSettlement?: () => void;
  onOpenParticipant?: (participantId: string) => void;
  onRetry?: () => void;
  onRetryActivity?: () => void;
  onAddComment?: (payload: BillSplitCommentPayload) => Promise<void>;
  onRecordSettlement?: (
    payload: BillSplitSettlementRecordPayload
  ) => Promise<void>;
  onConfirmPayment?: (payload: BillSplitPaymentConfirmPayload) => Promise<void>;
  onPickProof?: () => Promise<BillSplitProofInput | null>;
  onLoadProof?: (reportId: string) => Promise<BillSplitProofImage | null>;
  describeError?: (error: unknown) => string | null | undefined;
  onBack?: () => void;
}

export function BillSplitDetailScreen({
  enabled,
  scopeKey,
  workspaceId,
  splitId,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  split,
  participantId = null,
  settlement = false,
  shareOrigin,
  showAmounts = false,
  activityStatus = 'ready',
  events = [],
  onToggleAmounts,
  onCopyLink,
  onOpenSettlement,
  onOpenParticipant,
  onRetry,
  onRetryActivity,
  onAddComment,
  onRecordSettlement,
  onConfirmPayment,
  onPickProof,
  onLoadProof,
  describeError,
  onBack,
}: BillSplitDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [copyFeedback, setCopyFeedback] = useState<'copied' | 'failed' | null>(
    null
  );
  const scopeEpochRef = useRef(0);

  useEffect(() => {
    scopeEpochRef.current += 1;
    setCopyFeedback(null);
  }, [scopeKey, splitId, participantId, settlement, enabled]);

  const participantNames = useMemo(() => {
    const map = new Map<string, string>();
    if (!split) return map;
    for (const person of split.participants) {
      map.set(person.id, person.displayName);
    }
    return map;
  }, [split]);

  if (!enabled) return null;

  const isNoPermission = status === 'no-permission';
  const screenTitle =
    isNoPermission || !settlement
      ? m.financeBillSplits
      : m.financeBillSplitSettlement;

  const unknownParticipant =
    split !== null &&
    participantId !== null &&
    !participantNames.has(participantId);

  const currencyCode = split ? normalizeCurrencyCode(split.currency.code) : '';
  const minorDigits = split
    ? currencyMinorDigitsForSplit(currencyCode, split.currency.minorDigits)
    : 2;

  const formatMoneyWithA11y = (minor: bigint, signed = false) => {
    const formatted = formatBillSplitMinor(minor, currencyCode, minorDigits, {
      signed,
      showAmounts,
    });
    const a11y = moneyAccessibilityLabel(formatted, {
      showAmounts,
      hiddenLabel: m.financeHiddenAmount,
      unreadableLabel: m.financeUnreadableAmount,
    });
    return { formatted, a11y };
  };

  const handleCopyLink = async () => {
    if (!onCopyLink) return;
    const url = buildBillSplitShareUrl({
      origin: shareOrigin,
      locale,
      workspaceId,
      splitId,
      participantId,
      settlement,
    });
    if (!url) {
      setCopyFeedback('failed');
      return;
    }
    const epoch = scopeEpochRef.current;
    try {
      await onCopyLink(url);
      if (scopeEpochRef.current === epoch) {
        setCopyFeedback('copied');
      }
    } catch {
      if (scopeEpochRef.current === epoch) {
        setCopyFeedback('failed');
      }
    }
  };

  const showNavigation = participantId === null && !settlement;

  const visibleBalances = split
    ? split.ledger.balances.filter(
        (row) => participantId === null || row.participantId === participantId
      )
    : [];

  const visibleTransfers = split
    ? split.ledger.settlement.transfers.filter(
        (row) =>
          participantId === null ||
          row.from === participantId ||
          row.to === participantId
      )
    : [];

  return (
    <Screen
      testID="bill-split-detail-screen"
      title={screenTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission || !onToggleAmounts ? undefined : (
          <IconButton
            testID="bill-split-detail-toggle-amounts"
            icon={showAmounts ? 'eye-off-outline' : 'eye-outline'}
            variant="surface"
            accessibilityLabel={
              showAmounts ? m.financeHideAmounts : m.financeShowAmounts
            }
            onPress={onToggleAmounts}
          />
        )
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={split !== null}
        errorBanner={errorBanner}
        emptyIcon="receipt-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeBillSplitsUnavailable,
          errorTitle: m.financeBillSplitsUnavailable,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.financeNoAccessTitle,
          noPermissionDescription: m.financeNoAccessBody,
        }}
      >
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            gap: theme.space['3'],
          }}
        >
          {split === null || unknownParticipant ? (
            <EmptyState
              testID="bill-split-detail-unavailable"
              icon="alert-circle-outline"
              tone="gray"
              title={m.financeBillSplitsUnavailable}
            />
          ) : (
            <>
              <Text variant="title" testID="bill-split-detail-title">
                {split.title}
              </Text>

              {copyFeedback === 'copied' ? (
                <Banner
                  testID="bill-split-link-copied"
                  tone="success"
                  title={m.financeBillSplitLinkCopied}
                />
              ) : copyFeedback === 'failed' ? (
                <Banner
                  testID="bill-split-link-copy-error"
                  tone="error"
                  title={m.commonSomethingWentWrong}
                />
              ) : null}

              {onCopyLink ? (
                <Button
                  testID="bill-split-copy-link"
                  label={m.financeBillSplitCopyLink}
                  variant="secondary"
                  icon="link-outline"
                  onPress={() => {
                    void handleCopyLink();
                  }}
                />
              ) : null}

              {showNavigation && onOpenSettlement ? (
                <Button
                  testID="bill-split-view-settlement"
                  label={m.financeBillSplitViewSettlement}
                  variant="secondary"
                  onPress={onOpenSettlement}
                />
              ) : null}

              <Section title={m.financeBillSplitBalances}>
                {visibleBalances.map((row, index) => {
                  const personName =
                    participantNames.get(row.participantId) ??
                    m.financeBillSplitUnnamed;
                  const { formatted, a11y } = formatMoneyWithA11y(
                    row.amountMinor,
                    true
                  );
                  const remainderSubtitle = row.carriesRemainder
                    ? showAmounts
                      ? formatMessage(
                          m.financeBillSplitLeftoverUnit,
                          {
                            amount: formatBillSplitMinor(
                              row.remainderMinor ?? 1n,
                              currencyCode,
                              minorDigits,
                              { showAmounts: true }
                            ),
                          },
                          locale
                        )
                      : m.financeBillSplitLeftoverUnitHidden
                    : undefined;
                  return (
                    <ListRow
                      key={row.participantId}
                      testID={`bill-split-balance-row-${row.participantId}`}
                      title={personName}
                      subtitle={remainderSubtitle}
                      divider={index < visibleBalances.length - 1}
                      showChevron={showNavigation && Boolean(onOpenParticipant)}
                      onPress={
                        showNavigation && onOpenParticipant
                          ? () => onOpenParticipant(row.participantId)
                          : undefined
                      }
                      accessibilityLabel={`${personName}, ${a11y}${remainderSubtitle ? `, ${remainderSubtitle}` : ''}`}
                      trailing={
                        <View
                          style={[
                            styles.balanceTrailing,
                            { gap: theme.space['1'] },
                          ]}
                        >
                          <Text
                            variant="numeric"
                            tone={
                              row.amountMinor > 0n
                                ? 'green'
                                : row.amountMinor < 0n
                                  ? 'destructive'
                                  : 'default'
                            }
                            accessibilityLabel={a11y}
                          >
                            {formatted}
                          </Text>
                          {row.carriesRemainder ? (
                            <Badge
                              label={
                                showAmounts
                                  ? `+${formatBillSplitMinor(row.remainderMinor ?? 1n, currencyCode, minorDigits, { showAmounts: true })}`
                                  : '+1'
                              }
                              tone="orange"
                              calm
                            />
                          ) : null}
                        </View>
                      }
                    />
                  );
                })}
              </Section>

              <Section
                title={
                  split.ledger.settlement.optimal
                    ? m.financeBillSplitSettlement
                    : m.financeBillSplitSuggested
                }
              >
                {visibleTransfers.length === 0 ? (
                  <ListRow
                    testID="bill-split-no-transfers"
                    title={m.financeBillSplitNoTransfers}
                  />
                ) : (
                  visibleTransfers.map((row, index) => {
                    const paysLabel = formatMessage(
                      m.financeBillSplitPays,
                      {
                        from:
                          participantNames.get(row.from) ??
                          m.financeBillSplitUnnamed,
                        to:
                          participantNames.get(row.to) ??
                          m.financeBillSplitUnnamed,
                      },
                      locale
                    );
                    const { formatted, a11y } = formatMoneyWithA11y(
                      row.amountMinor
                    );
                    return (
                      <ListRow
                        key={`${row.from}-${row.to}-${index}`}
                        testID={`bill-split-transfer-row-${row.from}-${row.to}`}
                        title={paysLabel}
                        divider={index < visibleTransfers.length - 1}
                        accessibilityLabel={`${paysLabel}, ${a11y}`}
                        trailing={
                          <Text variant="numeric" accessibilityLabel={a11y}>
                            {formatted}
                          </Text>
                        }
                      />
                    );
                  })
                )}
              </Section>

              {participantId === null ? (
                <BillSplitActivityPanel
                  enabled={enabled}
                  scopeKey={scopeKey}
                  splitId={splitId}
                  split={split}
                  activityStatus={activityStatus}
                  events={events}
                  locale={locale}
                  showAmounts={showAmounts}
                  onRetryActivity={onRetryActivity}
                  onAddComment={onAddComment}
                  onRecordSettlement={onRecordSettlement}
                  onConfirmPayment={onConfirmPayment}
                  onPickProof={onPickProof}
                  onLoadProof={onLoadProof}
                  describeError={describeError}
                />
              ) : null}
            </>
          )}
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  balanceTrailing: {
    alignItems: 'flex-end',
  },
});
