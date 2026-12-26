import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  currencyFractionDigits,
  minorToTrimmedDecimalString,
  toAmountInputText,
} from '../../logic/finance/decimal';
import {
  Banner,
  Button,
  Dialog,
  Sheet,
  TextArea,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { CheckpointAmountsCard } from './CheckpointAmountsCard';
import {
  CHECKPOINT_NOTE_MAX_LENGTH,
  computeCheckpointVarianceMinor,
  extractCheckpointFieldErrors,
  formatCheckpointDateParts,
  hasAnyFieldError,
  isValidCheckpointIso,
  parseCheckpointBalanceToMinor,
} from './checkpointLogic';
import { CheckpointTimestampFields } from './CheckpointTimestampFields';
import type {
  CheckpointDatePickerHandler,
  CheckpointErrorDescriber,
  CheckpointFieldErrorDescriber,
  CheckpointFieldErrors,
  CheckpointMutationOutcome,
  CheckpointSavePayload,
  FinanceCheckpoint,
  FinanceCheckpointWallet,
} from './checkpointTypes';
import { FinanceAmountField } from './FinanceAmountField';
import {
  localeSeparators,
  resolveErrorMessage,
  useScopedDraft,
} from './financeHelpers';

interface BalanceReviewDraft {
  actualBalanceText: string;
  checkedAtIso: string;
  note: string;
}

export interface WalletBalanceReviewSheetProps {
  /** Account + workspace scope key. Required so state drops on switch. */
  scopeKey: string;
  visible: boolean;
  wallet: FinanceCheckpointWallet | null;
  currency: string;
  checkpoint: FinanceCheckpoint | null;
  defaultCheckedAtIso: string;
  showAmounts: boolean;
  locale: Locale;
  describeError?: CheckpointErrorDescriber;
  describeFieldErrors?: CheckpointFieldErrorDescriber;
  onPickCheckedDate?: CheckpointDatePickerHandler;
  onPickCheckedTime?: CheckpointDatePickerHandler;
  onPickCheckedAt?: CheckpointDatePickerHandler;
  onSave: (
    payload: CheckpointSavePayload
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onClose: () => void;
}

export function WalletBalanceReviewSheet(props: WalletBalanceReviewSheetProps) {
  return (
    <WalletBalanceReviewSheetContent
      key={`${props.scopeKey}:${props.wallet?.id ?? ''}:${props.checkpoint?.id ?? 'new'}`}
      {...props}
    />
  );
}

function WalletBalanceReviewSheetContent({
  scopeKey,
  visible,
  wallet,
  currency,
  checkpoint,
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
}: WalletBalanceReviewSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const walletId = wallet?.id ?? '';
  const activeCurrency = (checkpoint?.currency ?? currency)
    .trim()
    .toUpperCase();
  const isEditing = checkpoint !== null;
  const { decimal } = localeSeparators(locale);

  const [fieldErrors, setFieldErrors] = useState<CheckpointFieldErrors>({});
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const scopeEpochRef = useRef(0);

  useEffect(() => {
    scopeEpochRef.current += 1;
    setFieldErrors({});
    setConfirmDiscardOpen(false);
  }, [scopeKey, walletId, checkpoint?.id, visible]);

  useEffect(
    () => () => {
      scopeEpochRef.current += 1;
    },
    []
  );

  const sourceDraft = useMemo<BalanceReviewDraft>(
    () => ({
      actualBalanceText: checkpoint
        ? toAmountInputText(checkpoint.actualBalance, decimal)
        : '',
      checkedAtIso: checkpoint?.checkedAt ?? defaultCheckedAtIso,
      note: checkpoint?.note ?? '',
    }),
    [checkpoint, defaultCheckedAtIso, decimal]
  );

  const draft = useScopedDraft<BalanceReviewDraft>({
    source: sourceDraft,
    ready: visible && wallet !== null,
    identity: `${scopeKey}:${walletId}:${checkpoint?.id ?? 'new'}:${visible ? 'open' : 'closed'}`,
  });
  const latestValuesRef = useRef(draft.values);
  latestValuesRef.current = draft.values;

  const saveLock = useSubmitLock();

  const actualMinor = useMemo(
    () =>
      parseCheckpointBalanceToMinor(
        draft.values.actualBalanceText,
        activeCurrency,
        locale
      ),
    [draft.values.actualBalanceText, activeCurrency, locale]
  );

  const checkedAtChanged =
    draft.values.checkedAtIso !== draft.baseline.checkedAtIso;

  const ledgerDecimal = useMemo(() => {
    if (checkedAtChanged) return null;
    if (checkpoint !== null) return checkpoint.currentLedgerBalance;
    if (wallet?.isBalanceHidden) return null;
    return wallet?.balance ?? null;
  }, [checkedAtChanged, checkpoint, wallet]);

  const ledgerCurrency = (
    checkpoint?.currency ??
    wallet?.currency ??
    activeCurrency
  )
    .trim()
    .toUpperCase();

  const previewVarianceDecimal = useMemo(() => {
    if (actualMinor === null || ledgerDecimal === null) return null;
    const varianceMinor = computeCheckpointVarianceMinor(
      actualMinor,
      activeCurrency,
      ledgerDecimal,
      ledgerCurrency
    );
    if (varianceMinor === null) return null;
    return minorToTrimmedDecimalString(
      varianceMinor,
      currencyFractionDigits(activeCurrency)
    );
  }, [actualMinor, ledgerDecimal, activeCurrency, ledgerCurrency]);

  const previewActualDecimal = useMemo(() => {
    if (actualMinor === null) return null;
    return minorToTrimmedDecimalString(
      actualMinor,
      currencyFractionDigits(activeCurrency)
    );
  }, [actualMinor, activeCurrency]);

  const coveredTimeLabel = useMemo(() => {
    const formatted = formatCheckpointDateParts(
      draft.values.checkedAtIso,
      locale
    );
    return formatted?.dateTimeLabel ?? draft.values.checkedAtIso;
  }, [draft.values.checkedAtIso, locale]);

  const handleRequestClose = () => {
    if (saveLock.isLocked) return;
    if (draft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleSave = () => {
    if (!wallet || saveLock.isLocked) return;
    const submitted = latestValuesRef.current;
    const parsedMinor = parseCheckpointBalanceToMinor(
      submitted.actualBalanceText,
      activeCurrency,
      locale
    );
    const trimmedNote = submitted.note.trim();
    const validTime = isValidCheckpointIso(submitted.checkedAtIso);

    const nextErrors: CheckpointFieldErrors = {
      actualBalance:
        parsedMinor === null ? m.financeCheckpointsAmountRequired : undefined,
      checkedAt: !validTime ? m.financeCheckpointsCheckedAtRequired : undefined,
      note:
        trimmedNote.length > CHECKPOINT_NOTE_MAX_LENGTH
          ? m.financeCheckpointsNoteTooLong
          : undefined,
    };

    if (hasAnyFieldError(nextErrors)) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    const balanceUntouched =
      checkpoint !== null &&
      submitted.actualBalanceText === draft.baseline.actualBalanceText;
    const canonicalActual = balanceUntouched
      ? checkpoint.actualBalance
      : minorToTrimmedDecimalString(
          parsedMinor!,
          currencyFractionDigits(activeCurrency)
        );

    const payload: CheckpointSavePayload = {
      id: checkpoint?.id,
      walletId: wallet.id,
      currency: activeCurrency,
      actualBalance: canonicalActual,
      checkedAt: submitted.checkedAtIso,
      note: trimmedNote.length === 0 ? null : trimmedNote,
      ...(checkpoint
        ? {
            expectedUpdatedAt: checkpoint.updatedAt,
            createdAt: checkpoint.createdAt,
            createdBy: checkpoint.createdBy ?? null,
            ledgerBalance: checkpoint.ledgerBalance,
            currentLedgerBalance: checkpoint.currentLedgerBalance,
            originalVariance: checkpoint.originalVariance,
            currentVariance: checkpoint.currentVariance,
            reviewAvailable: checkpoint.reviewAvailable,
            reviewedAt: checkpoint.reviewedAt ?? null,
          }
        : {}),
    };

    const epoch = scopeEpochRef.current;
    saveLock.run(async () => {
      try {
        await onSave(payload);
        if (scopeEpochRef.current === epoch) {
          draft.reset(submitted);
          onClose();
        }
      } catch (error: unknown) {
        if (scopeEpochRef.current !== epoch) return;
        const serverFields = extractCheckpointFieldErrors(
          error,
          describeFieldErrors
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

  const amountLabel = formatMessage(
    m.financeCheckpointsActualBalanceWithCurrency,
    { currency: activeCurrency },
    locale
  );

  return (
    <>
      <Sheet
        visible={visible && wallet !== null}
        onClose={handleRequestClose}
        dismissDisabled={saveLock.isLocked}
        title={
          isEditing ? m.financeCheckpointsEdit : m.financeCheckpointsReconcile
        }
        closeLabel={m.commonClose}
        testID="checkpoint-balance-sheet"
      >
        <View style={{ gap: theme.space['3'] }}>
          {fieldErrors.form ? (
            <Banner
              testID="checkpoint-balance-form-error"
              title={fieldErrors.form}
              tone="error"
            />
          ) : null}

          <FinanceAmountField
            testID="checkpoint-balance-input"
            label={amountLabel}
            placeholder={m.financeCheckpointsBalancePlaceholder}
            showAmounts={showAmounts}
            editable={!saveLock.isLocked}
            value={draft.values.actualBalanceText}
            errorText={
              fieldErrors.actualBalance ??
              (draft.values.actualBalanceText.trim().length > 0 &&
              actualMinor === null
                ? m.financeCheckpointsAmountRequired
                : undefined)
            }
            accessibilityLabel={
              showAmounts
                ? amountLabel
                : `${amountLabel}, ${m.financeHiddenAmount}`
            }
            onChangeText={(next) => {
              setFieldErrors((prev) => ({
                ...prev,
                actualBalance: undefined,
                form: undefined,
              }));
              draft.updateField('actualBalanceText', next);
            }}
          />

          {previewActualDecimal !== null && ledgerDecimal !== null ? (
            <CheckpointAmountsCard
              testID="checkpoint-balance-preview"
              actual={previewActualDecimal}
              ledger={ledgerDecimal}
              variance={previewVarianceDecimal}
              currency={activeCurrency}
              coveredTimeLabel={coveredTimeLabel}
              showAmounts={showAmounts}
              locale={locale}
            />
          ) : null}

          <CheckpointTimestampFields
            scopeKey={scopeKey}
            recordKey={`${walletId}:${checkpoint?.id ?? 'new'}`}
            valueIso={draft.values.checkedAtIso}
            locale={locale}
            disabled={saveLock.isLocked}
            errorText={fieldErrors.checkedAt}
            onChangeIso={(nextIso) => {
              setFieldErrors((prev) => ({
                ...prev,
                checkedAt: undefined,
                form: undefined,
              }));
              draft.updateField('checkedAtIso', nextIso);
            }}
            onPickDate={onPickCheckedDate}
            onPickTime={onPickCheckedTime}
            onPickDateTime={onPickCheckedAt}
            testIDPrefix="checkpoint-balance-time"
          />

          <TextArea
            testID="checkpoint-balance-note"
            label={m.financeCheckpointsNote}
            placeholder={m.financeCheckpointsNotePlaceholder}
            editable={!saveLock.isLocked}
            maxLength={CHECKPOINT_NOTE_MAX_LENGTH}
            minHeight={92}
            value={draft.values.note}
            errorText={fieldErrors.note}
            onChangeText={(next) => {
              setFieldErrors((prev) => ({
                ...prev,
                note: undefined,
                form: undefined,
              }));
              draft.updateField('note', next);
            }}
          />

          <Button
            testID="checkpoint-balance-save"
            label={isEditing ? m.commonSave : m.financeCheckpointsSaveReview}
            variant="primary"
            loading={saveLock.isLocked}
            disabled={actualMinor === null || saveLock.isLocked}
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
          draft.reset(sourceDraft);
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="checkpoint-balance-discard-dialog"
      />
    </>
  );
}
