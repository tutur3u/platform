import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { formatMoney } from '../../logic/finance/decimal';
import {
  Banner,
  Button,
  Card,
  Dialog,
  ListRow,
  Select,
  Sheet,
  SkeletonRows,
  TextField,
  useSubmitLock,
  useTheme,
  type SelectOption,
} from '../../ui';
import { CheckpointAmountsCard } from './CheckpointAmountsCard';
import {
  CHECKPOINT_NOTE_MAX_LENGTH,
  extractCheckpointFieldErrors,
  filterAdjustmentCategories,
  formatCheckpointDateParts,
  hasAnyFieldError,
  isZeroDecimal,
} from './checkpointLogic';
import type {
  CheckpointErrorDescriber,
  CheckpointFieldErrorDescriber,
  CheckpointFieldErrors,
  CheckpointMutationOutcome,
  CheckpointReconcilePayload,
  FinanceCheckpoint,
  FinanceCheckpointCategoryOption,
  FinanceCheckpointInterval,
  FinanceCheckpointWallet,
} from './checkpointTypes';
import { resolveErrorMessage } from './financeHelpers';

const NO_CATEGORY_VALUE = '__none__';

export interface WalletAdjustmentSheetProps {
  /** Account + workspace scope key. Required so state drops on switch. */
  scopeKey: string;
  visible: boolean;
  wallet: FinanceCheckpointWallet | null;
  checkpoint: FinanceCheckpoint | null;
  /** Non-null when reconciling a window between two checkpoints. */
  interval: FinanceCheckpointInterval | null;
  categories: readonly FinanceCheckpointCategoryOption[];
  categoriesLoading?: boolean;
  showAmounts: boolean;
  locale: Locale;
  describeError?: CheckpointErrorDescriber;
  describeFieldErrors?: CheckpointFieldErrorDescriber;
  onConfirmReconcile: (
    payload: CheckpointReconcilePayload
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onClose: () => void;
}

export function WalletAdjustmentSheet(props: WalletAdjustmentSheetProps) {
  return (
    <WalletAdjustmentSheetContent
      key={`${props.scopeKey}:${props.wallet?.id ?? ''}:${props.checkpoint?.id ?? ''}:${props.interval?.endCheckpointId ?? ''}`}
      {...props}
    />
  );
}

function WalletAdjustmentSheetContent({
  scopeKey,
  visible,
  wallet,
  checkpoint,
  interval,
  categories,
  categoriesLoading = false,
  showAmounts,
  locale,
  describeError,
  describeFieldErrors,
  onConfirmReconcile,
  onClose,
}: WalletAdjustmentSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [categoryId, setCategoryId] = useState<string>(NO_CATEGORY_VALUE);
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState<CheckpointFieldErrors>({});
  const [confirmCreateOpen, setConfirmCreateOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const scopeEpochRef = useRef(0);
  const walletId = wallet?.id ?? '';
  const checkpointId = checkpoint?.id ?? '';
  const intervalEndId = interval?.endCheckpointId ?? '';

  useEffect(() => {
    scopeEpochRef.current += 1;
    setCategoryId(NO_CATEGORY_VALUE);
    setDescription('');
    setFieldErrors({});
    setConfirmCreateOpen(false);
    setConfirmDiscardOpen(false);
  }, [scopeKey, walletId, checkpointId, intervalEndId, visible]);

  useEffect(
    () => () => {
      scopeEpochRef.current += 1;
    },
    []
  );

  const submitLock = useSubmitLock();

  const currency = (checkpoint?.currency ?? wallet?.currency ?? '')
    .trim()
    .toUpperCase();
  const walletCurrency = (wallet?.currency ?? currency).trim().toUpperCase();
  const intervalCurrency = (interval?.currency ?? currency)
    .trim()
    .toUpperCase();

  const currencyMismatch =
    currency.length === 0 ||
    walletCurrency !== currency ||
    (interval !== null && intervalCurrency !== currency);

  const variance = interval
    ? interval.intervalVariance
    : (checkpoint?.currentVariance ?? '0');

  const walletName = wallet?.name ?? m.financeWallet;

  const coveredTimeLabel = useMemo(() => {
    if (!checkpoint) return '';
    if (interval) {
      const start =
        interval.startCheckedAtLabel ??
        formatCheckpointDateParts(interval.startCheckedAt, locale)
          ?.dateTimeLabel ??
        interval.startCheckedAt;
      const end =
        interval.endCheckedAtLabel ??
        formatCheckpointDateParts(interval.endCheckedAt, locale)
          ?.dateTimeLabel ??
        interval.endCheckedAt;
      return formatMessage(
        m.financeCheckpointsIntervalRange,
        { start, end },
        locale
      );
    }
    return (
      checkpoint.checkedAtLabel ??
      formatCheckpointDateParts(checkpoint.checkedAt, locale)?.dateTimeLabel ??
      checkpoint.checkedAt
    );
  }, [checkpoint, interval, locale, m.financeCheckpointsIntervalRange]);

  const categoryOptions = useMemo<readonly SelectOption<string>[]>(() => {
    const eligible = filterAdjustmentCategories(categories, variance);
    return [
      { value: NO_CATEGORY_VALUE, label: m.financeCheckpointsNoCategory },
      ...eligible.map((item) => ({ value: item.id, label: item.name })),
    ];
  }, [categories, variance, m.financeCheckpointsNoCategory]);

  const isDirty =
    categoryId !== NO_CATEGORY_VALUE || description.trim().length > 0;

  const canCreate =
    wallet !== null &&
    checkpoint !== null &&
    !currencyMismatch &&
    !isZeroDecimal(variance) &&
    !submitLock.isLocked;

  const handleRequestClose = () => {
    if (submitLock.isLocked) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleOpenConfirm = () => {
    if (!canCreate) return;
    const trimmedDescription = description.trim();
    if (trimmedDescription.length > CHECKPOINT_NOTE_MAX_LENGTH) {
      setFieldErrors({
        description: m.financeCheckpointsDescriptionTooLong,
      });
      return;
    }
    setFieldErrors({});
    setConfirmCreateOpen(true);
  };

  const handleConfirmCreate = () => {
    if (!wallet || !checkpoint || currencyMismatch || submitLock.isLocked) {
      return;
    }
    const trimmedDescription = description.trim();
    const payload: CheckpointReconcilePayload = {
      walletId: wallet.id,
      checkpointId: checkpoint.id,
      basis: interval === null ? 'checkpoint' : 'interval',
      currency,
      offsetAmount: variance,
      checkedAt: checkpoint.checkedAt,
      ...(interval
        ? {
            intervalStartCheckpointId: interval.startCheckpointId,
            intervalEndCheckpointId: interval.endCheckpointId,
          }
        : {}),
      categoryId: categoryId === NO_CATEGORY_VALUE ? null : categoryId,
      description: trimmedDescription.length === 0 ? null : trimmedDescription,
      expectedUpdatedAt: checkpoint.updatedAt,
    };

    const epoch = scopeEpochRef.current;
    submitLock.run(async () => {
      try {
        await onConfirmReconcile(payload);
        if (scopeEpochRef.current === epoch) {
          setConfirmCreateOpen(false);
          onClose();
        }
      } catch (error: unknown) {
        if (scopeEpochRef.current !== epoch) return;
        setConfirmCreateOpen(false);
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

  const formattedOffsetAmount = formatMoney(variance, currency, {
    signed: true,
    showAmounts,
  });

  const confirmDescription = formatMessage(
    m.financeCheckpointsConfirmAdjustmentBody,
    {
      amount: formattedOffsetAmount,
      wallet: walletName,
      period: coveredTimeLabel,
    },
    locale
  );

  return (
    <>
      <Sheet
        visible={visible && wallet !== null && checkpoint !== null}
        onClose={handleRequestClose}
        dismissDisabled={submitLock.isLocked}
        title={
          interval === null
            ? m.financeCheckpointsReconcile
            : m.financeCheckpointsWindows
        }
        closeLabel={m.commonClose}
        testID="checkpoint-adjustment-sheet"
      >
        {wallet && checkpoint ? (
          <View style={{ gap: theme.space['3'] }}>
            {currencyMismatch ? (
              <Banner
                testID="checkpoint-adjustment-currency-error"
                title={m.financeCheckpointsCurrencyMismatch}
                tone="error"
              />
            ) : null}

            {fieldErrors.form ? (
              <Banner
                testID="checkpoint-adjustment-form-error"
                title={fieldErrors.form}
                tone="error"
              />
            ) : null}

            <Card padded={false}>
              <ListRow
                testID="checkpoint-adjustment-wallet"
                title={m.financeWallet}
                value={walletName}
              />
            </Card>

            <CheckpointAmountsCard
              testID="checkpoint-adjustment-amounts"
              actual={
                interval ? interval.actualDelta : checkpoint.actualBalance
              }
              ledger={
                interval
                  ? interval.ledgerDelta
                  : checkpoint.currentLedgerBalance
              }
              variance={currencyMismatch ? null : variance}
              currency={currency}
              coveredTimeLabel={coveredTimeLabel}
              isInterval={interval !== null}
              transactionCount={interval?.transactionCount}
              showAmounts={showAmounts}
              locale={locale}
            />

            {categoriesLoading ? (
              <SkeletonRows
                count={1}
                loadingLabel={m.commonLoading}
                testID="checkpoint-adjustment-categories-loading"
              />
            ) : (
              <Select<string>
                testID="checkpoint-adjustment-category"
                label={m.financeCheckpointsCategory}
                placeholder={m.financeCheckpointsNoCategory}
                closeLabel={m.commonClose}
                disabled={submitLock.isLocked}
                value={categoryId}
                options={categoryOptions}
                errorText={fieldErrors.categoryId}
                onChange={(next) => {
                  setFieldErrors((prev) => ({
                    ...prev,
                    categoryId: undefined,
                    form: undefined,
                  }));
                  setCategoryId(next);
                }}
              />
            )}

            <TextField
              testID="checkpoint-adjustment-description"
              label={m.financeCheckpointsDescriptionLabel}
              placeholder={formatMessage(
                m.financeCheckpointsReconcileDefaultDescription,
                { wallet: walletName },
                locale
              )}
              editable={!submitLock.isLocked}
              maxLength={CHECKPOINT_NOTE_MAX_LENGTH}
              value={description}
              errorText={fieldErrors.description}
              onSubmitEditing={handleOpenConfirm}
              onChangeText={(next) => {
                setFieldErrors((prev) => ({
                  ...prev,
                  description: undefined,
                  form: undefined,
                }));
                setDescription(next);
              }}
            />

            <Button
              testID="checkpoint-adjustment-submit"
              label={m.financeCheckpointsCreateAdjustment}
              variant="primary"
              loading={submitLock.isLocked}
              disabled={!canCreate}
              onPress={handleOpenConfirm}
              fullWidth
            />
          </View>
        ) : null}
      </Sheet>

      <Dialog
        visible={confirmCreateOpen}
        title={m.financeCheckpointsCreateAdjustment}
        description={confirmDescription}
        confirmLabel={m.financeCheckpointsCreateReconciliation}
        cancelLabel={m.commonCancel}
        confirmLoading={submitLock.isLocked}
        onConfirm={handleConfirmCreate}
        onCancel={() => {
          if (!submitLock.isLocked) setConfirmCreateOpen(false);
        }}
        testID="checkpoint-adjustment-confirm-dialog"
      />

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
        testID="checkpoint-adjustment-discard-dialog"
      />
    </>
  );
}
