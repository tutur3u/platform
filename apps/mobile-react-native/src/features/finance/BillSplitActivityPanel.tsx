import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Image, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { moneyAccessibilityLabel } from '../../logic/finance/decimal';
import { parseHttpUrl } from '../../logic/shared/url';
import {
  Banner,
  Button,
  Dialog,
  ListRow,
  Section,
  Sheet,
  SkeletonRows,
  Text,
  TextArea,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { resolveErrorMessage } from './financeHelpers';
import { BillSplitSettlementSheet } from './BillSplitSettlementSheet';
import {
  BILL_SPLIT_COMMENT_MAX_LENGTH,
  currencyMinorDigitsForSplit,
  formatBillSplitMinor,
  newBillSplitUuid,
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

export type BillSplitActivityStatus = 'loading' | 'ready' | 'error';

export interface BillSplitActivityPanelProps {
  /** Required feature flag; when false nothing renders. */
  enabled: boolean;
  /** Required account + workspace scope key; resets open sheets and drafts on change. */
  scopeKey: string;
  splitId: string;
  split: BillSplitRecord;
  activityStatus: BillSplitActivityStatus;
  events: readonly BillSplitActivityEvent[];
  locale?: Locale;
  showAmounts?: boolean;
  onRetryActivity?: () => void;
  onAddComment?: (payload: BillSplitCommentPayload) => Promise<void>;
  onRecordSettlement?: (
    payload: BillSplitSettlementRecordPayload
  ) => Promise<void>;
  onConfirmPayment?: (payload: BillSplitPaymentConfirmPayload) => Promise<void>;
  onPickProof?: () => Promise<BillSplitProofInput | null>;
  onLoadProof?: (reportId: string) => Promise<BillSplitProofImage | null>;
  describeError?: (error: unknown) => string | null | undefined;
}

function isSafeProofUri(uri: string): boolean {
  const trimmed = uri.trim();
  if (trimmed.startsWith('data:image/png;base64,')) return true;
  if (trimmed.startsWith('data:image/jpeg;base64,')) return true;
  if (trimmed.startsWith('data:image/webp;base64,')) return true;
  const parsed = parseHttpUrl(trimmed);
  return parsed !== null && parsed.scheme === 'https';
}

export function BillSplitActivityPanel(props: BillSplitActivityPanelProps) {
  if (!props.enabled) return null;
  return (
    <BillSplitActivityPanelBody
      key={`${props.scopeKey}:${props.splitId}`}
      {...props}
    />
  );
}

function BillSplitActivityPanelBody({
  enabled,
  scopeKey,
  splitId,
  split,
  activityStatus,
  events,
  locale = 'en',
  showAmounts = false,
  onRetryActivity,
  onAddComment,
  onRecordSettlement,
  onConfirmPayment,
  onPickProof,
  onLoadProof,
  describeError,
}: BillSplitActivityPanelProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [actionError, setActionError] = useState<string | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentEventId, setCommentEventId] = useState(() =>
    newBillSplitUuid()
  );
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentDiscardOpen, setCommentDiscardOpen] = useState(false);
  const [activeTransferPair, setActiveTransferPair] = useState<{
    readonly from: string;
    readonly to: string;
  } | null>(null);
  const [proofSheetOpen, setProofSheetOpen] = useState(false);
  const [proofLoading, setProofLoading] = useState(false);
  const [proofUri, setProofUri] = useState<string | null>(null);
  const [proofError, setProofError] = useState(false);

  const scopeEpochRef = useRef(0);
  const confirmEventIdsRef = useRef<Record<string, string>>({});

  useEffect(() => {
    return () => {
      scopeEpochRef.current += 1;
    };
  }, []);

  useEffect(() => {
    scopeEpochRef.current += 1;
    confirmEventIdsRef.current = {};
    setActionError(null);
    setCommentOpen(false);
    setCommentText('');
    setCommentEventId(newBillSplitUuid());
    setCommentError(null);
    setCommentDiscardOpen(false);
    setActiveTransferPair(null);
    setProofSheetOpen(false);
    setProofLoading(false);
    setProofUri(null);
    setProofError(false);
  }, [scopeKey, splitId, enabled]);

  const commentLock = useSubmitLock();
  const confirmLock = useSubmitLock();

  const handleCloseComment = () => {
    if (commentLock.isLocked) return;
    if (commentText.trim().length > 0) {
      setCommentDiscardOpen(true);
      return;
    }
    setCommentOpen(false);
  };

  useEffect(() => {
    if (!enabled || !commentOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (commentDiscardOpen) {
        setCommentDiscardOpen(false);
        return true;
      }
      if (commentLock.isLocked) return true;
      if (commentText.trim().length > 0) {
        setCommentDiscardOpen(true);
        return true;
      }
      setCommentOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [
    enabled,
    commentOpen,
    commentDiscardOpen,
    commentText,
    commentLock.isLocked,
  ]);

  const participantMap = useMemo(() => {
    const map = new Map<string, (typeof split.participants)[number]>();
    for (const person of split.participants) {
      map.set(person.id, person);
    }
    return map;
  }, [split.participants]);

  const confirmedReportIds = useMemo(() => {
    const ids = new Set<string>();
    for (const event of events) {
      if (event.kind === 'payment_confirm') {
        ids.add(event.reportId);
      }
    }
    return ids;
  }, [events]);

  const reportableTransfers = useMemo(
    () =>
      split.finalized
        ? split.ledger.settlement.transfers.filter(
            (t) => participantMap.get(t.from)?.canReport === true
          )
        : [],
    [participantMap, split.finalized, split.ledger.settlement.transfers]
  );

  const activeTransfer = useMemo(
    () =>
      activeTransferPair
        ? (reportableTransfers.find(
            (t) =>
              t.from === activeTransferPair.from &&
              t.to === activeTransferPair.to
          ) ?? null)
        : null,
    [activeTransferPair, reportableTransfers]
  );

  useEffect(() => {
    if (activeTransferPair !== null && activeTransfer === null) {
      setActiveTransferPair(null);
    }
  }, [activeTransfer, activeTransferPair]);

  const currencyCode = normalizeCurrencyCode(split.currency.code);
  const minorDigits = currencyMinorDigitsForSplit(
    currencyCode,
    split.currency.minorDigits
  );
  const nameOf = (id: string) =>
    participantMap.get(id)?.displayName ?? m.financeBillSplitUnnamed;

  const openCommentSheet = () => {
    setCommentText('');
    setCommentError(null);
    setCommentEventId(newBillSplitUuid());
    setCommentOpen(true);
  };

  const handleSaveComment = () => {
    const trimmed = commentText.trim();
    if (!onAddComment || trimmed.length === 0) return;
    setCommentError(null);
    const epoch = scopeEpochRef.current;
    commentLock.run(async () => {
      try {
        await onAddComment({
          eventId: commentEventId,
          kind: 'comment',
          comment: trimmed,
        });
        if (scopeEpochRef.current === epoch) {
          setCommentText('');
          setCommentOpen(false);
        }
      } catch (err: unknown) {
        if (scopeEpochRef.current === epoch) {
          setCommentError(
            resolveErrorMessage(err, describeError, m.commonSomethingWentWrong)
          );
        }
      }
    });
  };

  const handleConfirmPayment = (reportId: string) => {
    if (!onConfirmPayment) return;
    setActionError(null);
    const eventId = confirmEventIdsRef.current[reportId] ?? newBillSplitUuid();
    confirmEventIdsRef.current[reportId] = eventId;
    const epoch = scopeEpochRef.current;
    confirmLock.run(async () => {
      try {
        await onConfirmPayment({
          eventId,
          kind: 'payment_confirm',
          reportId,
        });
        if (scopeEpochRef.current === epoch) {
          delete confirmEventIdsRef.current[reportId];
        }
      } catch (err: unknown) {
        if (scopeEpochRef.current === epoch) {
          setActionError(
            resolveErrorMessage(err, describeError, m.commonSomethingWentWrong)
          );
        }
      }
    });
  };

  const handleOpenProof = async (reportId: string) => {
    if (!onLoadProof) return;
    const epoch = scopeEpochRef.current;
    setProofSheetOpen(true);
    setProofLoading(true);
    setProofUri(null);
    setProofError(false);
    try {
      const image = await onLoadProof(reportId);
      if (scopeEpochRef.current !== epoch) return;
      if (image && isSafeProofUri(image.uri)) {
        setProofUri(image.uri);
      } else {
        setProofError(true);
      }
    } catch {
      if (scopeEpochRef.current === epoch) setProofError(true);
    } finally {
      if (scopeEpochRef.current === epoch) setProofLoading(false);
    }
  };

  return (
    <View style={[styles.container, { gap: theme.space['3'] }]}>
      {actionError ? (
        <Banner
          testID="bill-split-activity-action-error"
          tone="error"
          title={actionError}
        />
      ) : null}

      {onAddComment ? (
        <Button
          testID="bill-split-add-comment"
          label={m.financeBillSplitComment}
          variant="secondary"
          disabled={commentLock.isLocked || confirmLock.isLocked}
          onPress={openCommentSheet}
        />
      ) : null}

      {reportableTransfers.length > 0 ? (
        <Section>
          {reportableTransfers.map((transfer, index) => {
            const paysLabel = formatMessage(
              m.financeBillSplitPays,
              { from: nameOf(transfer.from), to: nameOf(transfer.to) },
              locale
            );
            const dueFormatted = formatBillSplitMinor(
              transfer.amountMinor,
              currencyCode,
              minorDigits,
              { showAmounts }
            );
            const dueA11y = moneyAccessibilityLabel(dueFormatted, {
              showAmounts,
              hiddenLabel: m.financeHiddenAmount,
              unreadableLabel: m.financeUnreadableAmount,
            });
            return (
              <ListRow
                key={`${transfer.from}-${transfer.to}-${index}`}
                testID={`bill-split-report-row-${transfer.from}-${transfer.to}`}
                title={paysLabel}
                subtitle={dueFormatted}
                accessibilityLabel={`${paysLabel}, ${dueA11y}`}
                divider={index < reportableTransfers.length - 1}
                trailing={
                  <Button
                    testID={`bill-split-paid-button-${transfer.from}-${transfer.to}`}
                    label={m.financeBillSplitPaid}
                    size="sm"
                    variant="secondary"
                    disabled={confirmLock.isLocked}
                    onPress={() => {
                      setActionError(null);
                      setActiveTransferPair({
                        from: transfer.from,
                        to: transfer.to,
                      });
                    }}
                  />
                }
              />
            );
          })}
        </Section>
      ) : null}

      {activityStatus === 'loading' ? (
        <SkeletonRows count={3} loadingLabel={m.commonLoading} />
      ) : null}

      {activityStatus === 'error' ? (
        <Banner
          testID="bill-split-activity-load-error"
          tone="error"
          title={m.commonSomethingWentWrong}
          actionLabel={onRetryActivity ? m.commonRetry : undefined}
          onAction={onRetryActivity}
        />
      ) : null}

      {events.length > 0 ? (
        <Section title={m.financeBillSplitActivity}>
          {events.map((event, index) => {
            const divider = index < events.length - 1;
            if (event.kind === 'comment') {
              return (
                <ListRow
                  key={event.id}
                  testID={`bill-split-comment-row-${event.id}`}
                  title={event.comment}
                  divider={divider}
                />
              );
            }
            if (event.kind === 'payment_report') {
              const isConfirmed = confirmedReportIds.has(event.id);
              const canConfirm =
                participantMap.get(event.to)?.canConfirm === true &&
                !isConfirmed &&
                Boolean(onConfirmPayment);
              const paysLabel = formatMessage(
                m.financeBillSplitPays,
                { from: nameOf(event.from), to: nameOf(event.to) },
                locale
              );
              const statusLabel = isConfirmed
                ? m.financeBillSplitConfirmed
                : m.financeBillSplitPending;
              const amountFormatted = formatBillSplitMinor(
                event.amountMinor,
                currencyCode,
                minorDigits,
                { showAmounts }
              );
              const amountA11y = moneyAccessibilityLabel(amountFormatted, {
                showAmounts,
                hiddenLabel: m.financeHiddenAmount,
                unreadableLabel: m.financeUnreadableAmount,
              });
              const openProofHandler =
                event.hasProof && onLoadProof
                  ? () => {
                      void handleOpenProof(event.id);
                    }
                  : undefined;
              if (canConfirm) {
                return (
                  <View
                    key={event.id}
                    style={[
                      styles.splitEventRow,
                      {
                        borderBottomWidth: divider
                          ? StyleSheet.hairlineWidth
                          : 0,
                        borderBottomColor: theme.colors.border,
                      },
                    ]}
                  >
                    <View style={styles.splitEventMain}>
                      <ListRow
                        testID={`bill-split-report-event-${event.id}`}
                        title={paysLabel}
                        subtitle={statusLabel}
                        accessibilityLabel={`${paysLabel}, ${statusLabel}, ${amountA11y}`}
                        onPress={openProofHandler}
                      />
                    </View>
                    <View style={{ paddingRight: theme.space['4'] }}>
                      <Button
                        testID={`bill-split-confirm-payment-${event.id}`}
                        label={m.financeBillSplitConfirm}
                        size="sm"
                        variant="secondary"
                        loading={confirmLock.isLocked}
                        disabled={confirmLock.isLocked}
                        onPress={() => handleConfirmPayment(event.id)}
                      />
                    </View>
                  </View>
                );
              }
              return (
                <ListRow
                  key={event.id}
                  testID={`bill-split-report-event-${event.id}`}
                  title={paysLabel}
                  subtitle={statusLabel}
                  divider={divider}
                  accessibilityLabel={`${paysLabel}, ${statusLabel}, ${amountA11y}`}
                  onPress={openProofHandler}
                  trailing={
                    <Text variant="numeric" accessibilityLabel={amountA11y}>
                      {amountFormatted}
                    </Text>
                  }
                />
              );
            }
            return null;
          })}
        </Section>
      ) : null}

      <Sheet
        visible={commentOpen && !commentDiscardOpen}
        onClose={handleCloseComment}
        title={m.financeBillSplitComment}
        closeLabel={m.commonClose}
        dismissDisabled={commentLock.isLocked}
        testID="bill-split-comment-sheet"
        footer={
          <Button
            testID="bill-split-comment-save"
            label={m.commonSave}
            variant="primary"
            fullWidth
            loading={commentLock.isLocked}
            disabled={commentLock.isLocked || commentText.trim().length === 0}
            onPress={handleSaveComment}
          />
        }
      >
        <View style={{ gap: theme.space['3'] }}>
          {commentError ? (
            <Banner
              testID="bill-split-comment-error"
              tone="error"
              title={commentError}
            />
          ) : null}
          <TextArea
            testID="bill-split-comment-input"
            label={m.financeBillSplitComment}
            placeholder={m.inputPlaceholderComment}
            value={commentText}
            maxLength={BILL_SPLIT_COMMENT_MAX_LENGTH}
            editable={!commentLock.isLocked}
            onChangeText={(next) => {
              setCommentText(next);
              setCommentError(null);
            }}
          />
        </View>
      </Sheet>

      <Dialog
        visible={commentDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setCommentDiscardOpen(false);
          setCommentText('');
          setCommentOpen(false);
        }}
        onCancel={() => setCommentDiscardOpen(false)}
        testID="bill-split-comment-discard-dialog"
      />

      <BillSplitSettlementSheet
        enabled={enabled}
        scopeKey={scopeKey}
        visible={activeTransfer !== null}
        locale={locale}
        splitCurrency={currencyCode}
        minorDigits={minorDigits}
        transfer={activeTransfer}
        fromName={activeTransfer ? nameOf(activeTransfer.from) : ''}
        toName={activeTransfer ? nameOf(activeTransfer.to) : ''}
        showAmounts={showAmounts}
        onPickProof={onPickProof}
        onRecordSettlement={onRecordSettlement}
        describeError={describeError}
        onClose={() => setActiveTransferPair(null)}
      />

      <Sheet
        visible={proofSheetOpen}
        onClose={() => setProofSheetOpen(false)}
        title={m.financeBillSplitViewProof}
        closeLabel={m.commonClose}
        testID="bill-split-proof-viewer-sheet"
      >
        {proofLoading ? (
          <SkeletonRows count={2} loadingLabel={m.commonLoading} />
        ) : proofUri && !proofError ? (
          <Image
            testID="bill-split-proof-image"
            source={{ uri: proofUri }}
            style={styles.proofImage}
            resizeMode="contain"
            accessibilityLabel={m.financeBillSplitViewProof}
            onError={() => setProofError(true)}
          />
        ) : (
          <Banner
            testID="bill-split-proof-viewer-error"
            tone="error"
            title={m.financeBillSplitProofUnavailable}
          />
        )}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  splitEventRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  splitEventMain: {
    flex: 1,
  },
  proofImage: {
    width: '100%',
    height: 280,
  },
});
