import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  currencyFractionDigits,
  formatMinorMoney,
  formatMoney,
  minorToTrimmedDecimalString,
} from '../../logic/finance/decimal';
import {
  Banner,
  Button,
  Dialog,
  Sheet,
  Text,
  TextArea,
  useSubmitLock,
  useTheme,
} from '../../ui';
import {
  CHECKPOINT_BATCH_MAX_ENTRIES,
  CHECKPOINT_NOTE_MAX_LENGTH,
  computeCheckpointVarianceMinor,
  extractCheckpointFieldErrors,
  hasAnyFieldError,
  isValidCheckpointIso,
  parseCheckpointBalanceToMinor,
} from './checkpointLogic';
import { CheckpointTimestampFields } from './CheckpointTimestampFields';
import type {
  CheckpointBatchEntryPayload,
  CheckpointBatchSavePayload,
  CheckpointDatePickerHandler,
  CheckpointErrorDescriber,
  CheckpointFieldErrorDescriber,
  CheckpointFieldErrors,
  CheckpointMutationOutcome,
  FinanceCheckpointWallet,
} from './checkpointTypes';
import { FinanceAmountField } from './FinanceAmountField';
import { resolveErrorMessage } from './financeHelpers';

export interface WalletCheckpointBatchSheetProps {
  /** Account + workspace scope key. Required so drafts reset on switch. */
  scopeKey: string;
  visible: boolean;
  /** Active (non-archived) wallets available for batch checkpointing. */
  wallets: readonly FinanceCheckpointWallet[];
  defaultCheckedAtIso: string;
  showAmounts: boolean;
  locale: Locale;
  describeError?: CheckpointErrorDescriber;
  describeFieldErrors?: CheckpointFieldErrorDescriber;
  onPickCheckedDate?: CheckpointDatePickerHandler;
  onPickCheckedTime?: CheckpointDatePickerHandler;
  onPickCheckedAt?: CheckpointDatePickerHandler;
  onSave: (
    payload: CheckpointBatchSavePayload
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onClose: () => void;
}

export function WalletCheckpointBatchSheet(
  props: WalletCheckpointBatchSheetProps
) {
  return <WalletCheckpointBatchSheetContent key={props.scopeKey} {...props} />;
}

function WalletCheckpointBatchSheetContent({
  scopeKey,
  visible,
  wallets,
  defaultCheckedAtIso,
  showAmounts,
  locale,
  describeError,
  describeFieldErrors,
  onPickCheckedDate,
  onPickCheckedTime,
  onPickCheckedAt,
  onSave,
  onClose,
}: WalletCheckpointBatchSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [checkedAtIso, setCheckedAtIso] = useState(defaultCheckedAtIso);
  const [note, setNote] = useState('');
  const [fieldErrors, setFieldErrors] = useState<CheckpointFieldErrors>({});
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const scopeEpochRef = useRef(0);
  const defaultCheckedAtIsoRef = useRef(defaultCheckedAtIso);
  defaultCheckedAtIsoRef.current = defaultCheckedAtIso;
  const baselineCheckedAtRef = useRef(defaultCheckedAtIso);

  useEffect(() => {
    const initialCheckedAt = defaultCheckedAtIsoRef.current;
    scopeEpochRef.current += 1;
    setInputs({});
    setCheckedAtIso(initialCheckedAt);
    baselineCheckedAtRef.current = initialCheckedAt;
    setNote('');
    setFieldErrors({});
    setConfirmDiscardOpen(false);
  }, [scopeKey, visible]);

  useEffect(
    () => () => {
      scopeEpochRef.current += 1;
    },
    []
  );

  const saveLock = useSubmitLock();

  const parsedByWallet = useMemo(() => {
    const result = new Map<string, bigint | null>();
    for (const wallet of wallets) {
      const raw = inputs[wallet.id] ?? '';
      if (raw.trim().length === 0) continue;
      result.set(
        wallet.id,
        parseCheckpointBalanceToMinor(raw, wallet.currency, locale)
      );
    }
    return result;
  }, [wallets, inputs, locale]);

  const enteredCount = parsedByWallet.size;
  const overLimit = enteredCount > CHECKPOINT_BATCH_MAX_ENTRIES;
  const hasInvalidAmount = Array.from(parsedByWallet.values()).some(
    (amount) => amount === null
  );
  const canSubmit =
    enteredCount > 0 && !overLimit && !hasInvalidAmount && !saveLock.isLocked;

  const isDirty =
    Object.values(inputs).some((text) => text.trim().length > 0) ||
    note.trim().length > 0 ||
    checkedAtIso !== baselineCheckedAtRef.current;

  const handleRequestClose = () => {
    if (saveLock.isLocked) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleSave = () => {
    if (saveLock.isLocked) return;

    const trimmedNote = note.trim();
    const walletErrors: Record<string, string> = {};
    for (const [walletId, minor] of parsedByWallet.entries()) {
      if (minor === null) {
        walletErrors[walletId] = m.financeCheckpointsAmountRequired;
      }
    }

    const nextErrors: CheckpointFieldErrors = {
      checkedAt: !isValidCheckpointIso(checkedAtIso)
        ? m.financeCheckpointsCheckedAtRequired
        : undefined,
      note:
        trimmedNote.length > CHECKPOINT_NOTE_MAX_LENGTH
          ? m.financeCheckpointsNoteTooLong
          : undefined,
      entries:
        enteredCount === 0
          ? m.financeCheckpointsEntriesRequired
          : overLimit
            ? m.financeCheckpointsBatchLimitExceeded
            : undefined,
      walletErrors:
        Object.keys(walletErrors).length > 0 ? walletErrors : undefined,
    };

    if (hasAnyFieldError(nextErrors)) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    const entries: CheckpointBatchEntryPayload[] = [];
    for (const wallet of wallets) {
      const minor = parsedByWallet.get(wallet.id);
      if (minor === undefined || minor === null) continue;
      const currency = wallet.currency.trim().toUpperCase();
      entries.push({
        walletId: wallet.id,
        currency,
        actualBalance: minorToTrimmedDecimalString(
          minor,
          currencyFractionDigits(currency)
        ),
        note: trimmedNote.length === 0 ? null : trimmedNote,
      });
    }

    const submittedWalletIds = entries.map((entry) => entry.walletId);
    const epoch = scopeEpochRef.current;
    saveLock.run(async () => {
      try {
        await onSave({
          checkedAt: checkedAtIso,
          entries,
        });
        if (scopeEpochRef.current === epoch) {
          onClose();
        }
      } catch (error: unknown) {
        if (scopeEpochRef.current !== epoch) return;
        const serverFields = extractCheckpointFieldErrors(
          error,
          describeFieldErrors,
          submittedWalletIds
        );
        if (hasAnyFieldError(serverFields)) {
          setFieldErrors(serverFields);
        } else {
          setFieldErrors({
            form:
              serverFields.form ??
              resolveErrorMessage(
                error,
                describeError,
                m.commonSomethingWentWrong
              ),
          });
        }
      }
    });
  };

  const buildPreviewHelper = (
    wallet: FinanceCheckpointWallet,
    actualMinor: bigint | null | undefined
  ): string | undefined => {
    if (
      actualMinor === undefined ||
      actualMinor === null ||
      wallet.balance === null ||
      wallet.isBalanceHidden
    ) {
      return undefined;
    }
    const currency = wallet.currency.trim().toUpperCase();
    const varianceMinor = computeCheckpointVarianceMinor(
      actualMinor,
      currency,
      wallet.balance,
      currency
    );
    if (varianceMinor === null) return undefined;
    const ledgerText = formatMoney(wallet.balance, currency, { showAmounts });
    const varianceText = formatMinorMoney(varianceMinor, currency, {
      signed: true,
      showAmounts,
    });
    return formatMessage(
      m.financeCheckpointsLedgerPreview,
      { ledger: ledgerText, variance: varianceText },
      locale
    );
  };

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={saveLock.isLocked}
        title={m.financeCheckpointsBatchRecord}
        closeLabel={m.commonClose}
        testID="checkpoint-batch-sheet"
      >
        <View style={{ gap: theme.space['3'] }}>
          <Text variant="body-sm" tone="muted">
            {m.financeCheckpointsBatchDescription}
          </Text>

          {fieldErrors.form ? (
            <Banner
              testID="checkpoint-batch-form-error"
              title={fieldErrors.form}
              tone="error"
            />
          ) : null}

          {overLimit || fieldErrors.entries ? (
            <Banner
              testID="checkpoint-batch-entries-error"
              title={
                fieldErrors.entries ?? m.financeCheckpointsBatchLimitExceeded
              }
              tone="error"
            />
          ) : null}

          <CheckpointTimestampFields
            scopeKey={scopeKey}
            valueIso={checkedAtIso}
            locale={locale}
            disabled={saveLock.isLocked}
            errorText={fieldErrors.checkedAt}
            onChangeIso={(nextIso) => {
              setFieldErrors((prev) => ({
                ...prev,
                checkedAt: undefined,
                form: undefined,
              }));
              setCheckedAtIso(nextIso);
            }}
            onPickDate={onPickCheckedDate}
            onPickTime={onPickCheckedTime}
            onPickDateTime={onPickCheckedAt}
            testIDPrefix="checkpoint-batch-time"
          />

          {wallets.map((wallet) => {
            const raw = inputs[wallet.id] ?? '';
            const parsed = parsedByWallet.get(wallet.id);
            const clientInvalid =
              raw.trim().length > 0 && parsed === null
                ? m.financeCheckpointsAmountRequired
                : undefined;
            const serverWalletError = fieldErrors.walletErrors?.[wallet.id];
            const walletName = wallet.name ?? m.financeWallet;
            const fieldLabel = wallet.currency
              ? `${walletName} · ${wallet.currency.trim().toUpperCase()}`
              : walletName;
            const helperText = buildPreviewHelper(wallet, parsed);

            return (
              <FinanceAmountField
                key={wallet.id}
                testID={`checkpoint-batch-wallet-${wallet.id}`}
                label={fieldLabel}
                placeholder={m.financeCheckpointsBalancePlaceholder}
                showAmounts={showAmounts}
                editable={!saveLock.isLocked}
                value={raw}
                helperText={helperText}
                errorText={serverWalletError ?? clientInvalid}
                accessibilityLabel={
                  showAmounts
                    ? fieldLabel
                    : `${fieldLabel}, ${m.financeHiddenAmount}`
                }
                onChangeText={(next) => {
                  setFieldErrors((prev) => {
                    if (!prev.walletErrors && !prev.entries && !prev.form) {
                      return prev;
                    }
                    const nextWalletErrors = prev.walletErrors
                      ? { ...prev.walletErrors }
                      : undefined;
                    if (nextWalletErrors) delete nextWalletErrors[wallet.id];
                    return {
                      ...prev,
                      entries: undefined,
                      form: undefined,
                      walletErrors:
                        nextWalletErrors &&
                        Object.keys(nextWalletErrors).length > 0
                          ? nextWalletErrors
                          : undefined,
                    };
                  });
                  setInputs((prev) => ({ ...prev, [wallet.id]: next }));
                }}
              />
            );
          })}

          <TextArea
            testID="checkpoint-batch-note"
            label={m.financeCheckpointsSharedNote}
            placeholder={m.financeCheckpointsNotePlaceholder}
            editable={!saveLock.isLocked}
            maxLength={CHECKPOINT_NOTE_MAX_LENGTH}
            minHeight={84}
            value={note}
            errorText={fieldErrors.note}
            onChangeText={(next) => {
              setFieldErrors((prev) => ({
                ...prev,
                note: undefined,
                form: undefined,
              }));
              setNote(next);
            }}
          />

          <Button
            testID="checkpoint-batch-save"
            label={m.commonSave}
            variant="primary"
            loading={saveLock.isLocked}
            disabled={!canSubmit}
            onPress={handleSave}
            fullWidth
          />
        </View>
      </Sheet>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="checkpoint-batch-discard-dialog"
      />
    </>
  );
}
