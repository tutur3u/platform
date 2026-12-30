import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { moneyAccessibilityLabel } from '../../logic/finance/decimal';
import {
  Banner,
  Button,
  Card,
  Dialog,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { FinanceAmountField } from './FinanceAmountField';
import { resolveErrorMessage } from './financeHelpers';
import {
  BILL_SPLIT_AMOUNT_MAX_LENGTH,
  currencyMinorDigitsForSplit,
  formatBillSplitMinor,
  newBillSplitUuid,
  normalizeCurrencyCode,
  parseBillSplitPositiveMinor,
  validateBillSplitProof,
} from './splitLogic';
import type {
  BillSplitProofAttachment,
  BillSplitProofInput,
  BillSplitSettlementRecordPayload,
  BillSplitTransferRow,
} from './splitTypes';

export interface BillSplitSettlementSheetProps {
  /** Required feature flag; when false nothing renders. */
  enabled: boolean;
  /** Required account + workspace scope key; resets sheet state when changed. */
  scopeKey: string;
  visible: boolean;
  locale?: Locale;
  splitCurrency: string;
  minorDigits?: number;
  transfer: BillSplitTransferRow | null;
  fromName: string;
  toName: string;
  showAmounts?: boolean;
  onPickProof?: () => Promise<BillSplitProofInput | null>;
  onRecordSettlement?: (
    payload: BillSplitSettlementRecordPayload
  ) => Promise<void>;
  describeError?: (error: unknown) => string | null | undefined;
  onClose: () => void;
}

export function BillSplitSettlementSheet(props: BillSplitSettlementSheetProps) {
  if (!props.enabled || !props.transfer) return null;
  return (
    <BillSplitSettlementSheetBody
      key={props.scopeKey}
      {...props}
      transfer={props.transfer}
    />
  );
}

interface BillSplitSettlementSheetBodyProps extends Omit<
  BillSplitSettlementSheetProps,
  'transfer'
> {
  transfer: BillSplitTransferRow;
}

function BillSplitSettlementSheetBody({
  enabled,
  scopeKey,
  visible,
  locale = 'en',
  splitCurrency,
  minorDigits,
  transfer,
  fromName,
  toName,
  showAmounts = false,
  onPickProof,
  onRecordSettlement,
  describeError,
  onClose,
}: BillSplitSettlementSheetBodyProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const normalizedCurrency = normalizeCurrencyCode(splitCurrency);
  const digits = currencyMinorDigitsForSplit(normalizedCurrency, minorDigits);
  const transferKey = `${transfer.from}:${transfer.to}`;

  const [eventId, setEventId] = useState(() => newBillSplitUuid());
  const [amountInput, setAmountInput] = useState('');
  const [proof, setProof] = useState<BillSplitProofAttachment | null>(null);
  const [pickingProof, setPickingProof] = useState(false);
  const [proofRejected, setProofRejected] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const scopeEpochRef = useRef(0);

  useEffect(() => {
    return () => {
      scopeEpochRef.current += 1;
    };
  }, []);

  useEffect(() => {
    scopeEpochRef.current += 1;
    setEventId(newBillSplitUuid());
    setAmountInput('');
    setProof(null);
    setPickingProof(false);
    setProofRejected(false);
    setSubmitted(false);
    setConfirmOpen(false);
    setDiscardOpen(false);
    setFormError(null);
  }, [scopeKey, transferKey, visible, enabled]);

  const isDirty = amountInput.trim().length > 0 || proof !== null;

  const submitLock = useSubmitLock();

  const handleRequestClose = () => {
    if (submitLock.isLocked || pickingProof) return;
    if (isDirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    if (!enabled || !visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (confirmOpen) {
        if (!submitLock.isLocked) setConfirmOpen(false);
        return true;
      }
      if (discardOpen) {
        setDiscardOpen(false);
        return true;
      }
      if (submitLock.isLocked || pickingProof) return true;
      if (isDirty) {
        setDiscardOpen(true);
        return true;
      }
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [
    enabled,
    visible,
    confirmOpen,
    discardOpen,
    isDirty,
    submitLock.isLocked,
    pickingProof,
    onClose,
  ]);

  const parsedMinor = parseBillSplitPositiveMinor(
    amountInput,
    normalizedCurrency,
    locale,
    digits
  );
  const amountTooHigh =
    parsedMinor !== null && parsedMinor > transfer.amountMinor;

  useEffect(() => {
    if (confirmOpen && amountTooHigh) {
      setConfirmOpen(false);
    }
  }, [amountTooHigh, confirmOpen]);

  const amountError =
    submitted && parsedMinor === null
      ? m.financeInvalidAmount
      : submitted && amountTooHigh
        ? m.financeBillSplitAmountTooHigh
        : undefined;

  const paysLabel = formatMessage(
    m.financeBillSplitPays,
    { from: fromName, to: toName },
    locale
  );

  const dueFormatted = formatBillSplitMinor(
    transfer.amountMinor,
    normalizedCurrency,
    digits,
    { showAmounts }
  );
  const dueA11y = moneyAccessibilityLabel(dueFormatted, {
    showAmounts,
    hiddenLabel: m.financeHiddenAmount,
    unreadableLabel: m.financeUnreadableAmount,
  });

  const confirmFormatted =
    parsedMinor !== null
      ? formatBillSplitMinor(parsedMinor, normalizedCurrency, digits, {
          showAmounts,
        })
      : '';
  const confirmAmountA11y = moneyAccessibilityLabel(confirmFormatted, {
    showAmounts,
    hiddenLabel: m.financeHiddenAmount,
    unreadableLabel: m.financeUnreadableAmount,
  });

  const amountLabel = formatMessage(
    m.financeBillSplitAmount,
    { currency: normalizedCurrency },
    locale
  );

  const handlePickProof = async () => {
    if (!onPickProof || pickingProof || submitLock.isLocked) return;
    const epoch = scopeEpochRef.current;
    setPickingProof(true);
    setProofRejected(false);
    try {
      const raw = await onPickProof();
      if (scopeEpochRef.current !== epoch) return;
      if (!raw) return;
      const valid = validateBillSplitProof(raw);
      if (valid === null) {
        setProofRejected(true);
        return;
      }
      setProof(valid);
    } catch {
      if (scopeEpochRef.current === epoch) setProofRejected(true);
    } finally {
      if (scopeEpochRef.current === epoch) setPickingProof(false);
    }
  };

  const handleReviewBeforeRecord = () => {
    setSubmitted(true);
    setFormError(null);
    if (parsedMinor === null || amountTooHigh) {
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmRecord = () => {
    if (!onRecordSettlement || parsedMinor === null || amountTooHigh) return;

    const payload: BillSplitSettlementRecordPayload = {
      eventId,
      kind: 'payment_report',
      from: transfer.from,
      to: transfer.to,
      amountMinor: Number(parsedMinor),
      ...(proof
        ? { proof: { contentType: proof.contentType, base64: proof.base64 } }
        : {}),
    };

    const epoch = scopeEpochRef.current;
    submitLock.run(async () => {
      try {
        await onRecordSettlement(payload);
        if (scopeEpochRef.current === epoch) {
          setConfirmOpen(false);
          onClose();
        }
      } catch (err: unknown) {
        if (scopeEpochRef.current === epoch) {
          setConfirmOpen(false);
          setFormError(
            resolveErrorMessage(err, describeError, m.commonSomethingWentWrong)
          );
        }
      }
    });
  };

  return (
    <>
      <Sheet
        visible={visible && !confirmOpen && !discardOpen}
        onClose={handleRequestClose}
        title={m.financeBillSplitRecordSettlementTitle}
        closeLabel={m.commonClose}
        dismissDisabled={submitLock.isLocked || pickingProof}
        testID="bill-split-settlement-sheet"
        footer={
          <Button
            testID="bill-split-settlement-continue"
            label={m.commonSave}
            variant="primary"
            fullWidth
            disabled={submitLock.isLocked || pickingProof}
            onPress={handleReviewBeforeRecord}
          />
        }
      >
        <View style={[styles.body, { gap: theme.space['3'] }]}>
          {formError ? (
            <Banner
              testID="bill-split-settlement-error"
              tone="error"
              title={formError}
            />
          ) : null}

          <Card testID="bill-split-settlement-summary">
            <View style={{ gap: theme.space['1'] }}>
              <Text variant="ui">{paysLabel}</Text>
              <Text variant="numeric" tone="muted" accessibilityLabel={dueA11y}>
                {dueFormatted}
              </Text>
            </View>
          </Card>

          <FinanceAmountField
            testID="bill-split-settlement-amount"
            label={amountLabel}
            placeholder={m.financeBillSplitAmountPlaceholder}
            value={amountInput}
            showAmounts={showAmounts}
            editable={!submitLock.isLocked}
            accessibilityLabel={
              showAmounts
                ? amountLabel
                : `${amountLabel}, ${m.financeHiddenAmount}`
            }
            errorText={amountError}
            onChangeText={(next) => {
              setAmountInput(next.slice(0, BILL_SPLIT_AMOUNT_MAX_LENGTH));
              setFormError(null);
            }}
          />

          {onPickProof ? (
            <Button
              testID="bill-split-settlement-proof-button"
              label={
                proof === null
                  ? m.financeBillSplitAttachProof
                  : m.financeBillSplitProofAttached
              }
              variant="secondary"
              icon="image-outline"
              loading={pickingProof}
              disabled={submitLock.isLocked || pickingProof}
              onPress={() => {
                void handlePickProof();
              }}
            />
          ) : null}

          {proofRejected ? (
            <Banner
              testID="bill-split-settlement-proof-error"
              tone="error"
              title={m.financeBillSplitProofUnavailable}
            />
          ) : null}
        </View>
      </Sheet>

      <Dialog
        visible={confirmOpen}
        title={m.financeBillSplitConfirmSettlementTitle}
        confirmLabel={m.financeBillSplitConfirmSettlementAction}
        cancelLabel={m.commonCancel}
        confirmLoading={submitLock.isLocked}
        onConfirm={handleConfirmRecord}
        onCancel={() => {
          if (!submitLock.isLocked) setConfirmOpen(false);
        }}
        testID="bill-split-settlement-confirm-dialog"
      >
        <View style={{ gap: theme.space['2'] }}>
          <Text variant="ui" testID="bill-split-confirm-parties">
            {paysLabel}
          </Text>
          <Text
            variant="body-sm"
            testID="bill-split-confirm-amount"
            accessibilityLabel={formatMessage(
              m.financeBillSplitAmountLabel,
              { amount: confirmAmountA11y },
              locale
            )}
          >
            {formatMessage(
              m.financeBillSplitAmountLabel,
              { amount: confirmFormatted },
              locale
            )}
          </Text>
          <Text variant="body-sm" tone="muted" testID="bill-split-confirm-note">
            {m.financeBillSplitRecordOnlyNote}
          </Text>
        </View>
      </Dialog>

      <Dialog
        visible={discardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
        testID="bill-split-settlement-discard-dialog"
      />
    </>
  );
}

const styles = StyleSheet.create({
  body: {
    width: '100%',
  },
});
