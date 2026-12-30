import React, { useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  DateField,
  Dialog,
  Screen,
  ScreenStateGate,
  Section,
  Select,
  Switch,
  Tabs,
  TextArea,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { parseLocalizedAmount } from './parseAmount';
import type {
  FinanceCategory,
  FinanceWallet,
  TransactionFormValues,
  TransactionKind,
} from './types';

export interface TransactionFormScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  mode: 'create' | 'edit';
  values: TransactionFormValues;
  wallets: readonly FinanceWallet[];
  categories: readonly FinanceCategory[];
  /** Optional amount parser supplied by finance logic (falls back to localized expression parser). */
  parseAmount?: (
    rawValue: string,
    currencyCode: string,
    locale: Locale
  ) => number | null;
  isDirty?: boolean;
  saving?: boolean;
  onChange: (next: TransactionFormValues) => void;
  onPressDate: () => void;
  onSave: (values: TransactionFormValues) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function TransactionFormScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  mode,
  values,
  wallets,
  categories,
  parseAmount = parseLocalizedAmount,
  isDirty,
  saving = false,
  onChange,
  onPressDate,
  onSave,
  onSaveError,
  onBack,
  onRetry,
  errorDescription,
}: TransactionFormScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const initialValuesRef = useRef(values);
  const baselineReadyRef = useRef(status === 'ready');
  if (status === 'ready' && !baselineReadyRef.current) {
    baselineReadyRef.current = true;
    initialValuesRef.current = values;
  }
  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: onSaveError,
  });

  const effectiveDirty =
    isDirty ??
    (values.amount !== initialValuesRef.current.amount ||
      values.destinationAmount !== initialValuesRef.current.destinationAmount ||
      values.description !== initialValuesRef.current.description ||
      values.walletId !== initialValuesRef.current.walletId ||
      values.destinationWalletId !==
        initialValuesRef.current.destinationWalletId ||
      values.categoryId !== initialValuesRef.current.categoryId ||
      values.kind !== initialValuesRef.current.kind ||
      values.dateLabel !== initialValuesRef.current.dateLabel ||
      values.reportOptIn !== initialValuesRef.current.reportOptIn);

  const isTransfer = values.kind === 'transfer';
  const sourceWallet = wallets.find((w) => w.id === values.walletId);
  const destWallet = wallets.find((w) => w.id === values.destinationWalletId);
  const isCrossCurrency =
    isTransfer &&
    Boolean(
      sourceWallet &&
      destWallet &&
      sourceWallet.currency.trim().toUpperCase() !==
        destWallet.currency.trim().toUpperCase()
    );

  const walletOptions = useMemo(
    () =>
      wallets.map((w) => ({ value: w.id, label: `${w.name} (${w.currency})` })),
    [wallets]
  );

  const categoryOptions = useMemo(
    () =>
      categories
        .filter((c) => (values.kind === 'income' ? !c.isExpense : c.isExpense))
        .map((c) => ({ value: c.id, label: c.name })),
    [categories, values.kind]
  );

  const handleBack = () => {
    if (!onBack || isLocked) return;
    if (effectiveDirty) {
      setConfirmDiscard(true);
    } else {
      onBack();
    }
  };

  const handleSave = () => {
    if (isLocked) return;

    if (isTransfer) {
      if (!values.walletId || !values.destinationWalletId) {
        setValidationError(m.financeSelectWalletAndDestinationFirst);
        return;
      }
      if (values.walletId === values.destinationWalletId) {
        setValidationError(m.financeWalletsMustBeDifferent);
        return;
      }
    } else if (!values.walletId || !values.categoryId) {
      setValidationError(m.financeSelectWalletAndCategoryFirst);
      return;
    }

    const sourceCurrency = sourceWallet?.currency ?? 'USD';
    const parsedAmount = parseAmount(values.amount, sourceCurrency, locale);
    if (parsedAmount === null || parsedAmount <= 0) {
      setValidationError(m.financeInvalidAmount);
      return;
    }

    const trimmedDestAmount = values.destinationAmount.trim();
    if (isCrossCurrency && trimmedDestAmount.length > 0) {
      const destCurrency = destWallet?.currency ?? sourceCurrency;
      const parsedDest = parseAmount(trimmedDestAmount, destCurrency, locale);
      if (parsedDest === null || parsedDest <= 0) {
        setValidationError(m.financeInvalidDestinationAmount);
        return;
      }
    }

    setValidationError(null);
    run(() => onSave(values));
  };

  return (
    <Screen
      title={
        mode === 'create' ? m.financeNewTransaction : m.financeEditTransaction
      }
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={wallets.length > 0 || values.amount.trim().length > 0}
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeNoWallets,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['4'],
          }}
        >
          {validationError ? (
            <Banner
              testID="tx-form-validation-error"
              tone="error"
              title={validationError}
            />
          ) : null}

          {mode === 'create' ? (
            <Tabs<TransactionKind>
              testID="tx-form-kind-tabs"
              value={values.kind}
              onChange={(kind) =>
                onChange({
                  ...values,
                  kind,
                  categoryId: null,
                  destinationWalletId: null,
                  destinationAmount: '',
                  reportOptIn: kind !== 'transfer',
                })
              }
              items={[
                { key: 'expense', label: m.financeExpense },
                { key: 'income', label: m.financeIncome },
                { key: 'transfer', label: m.financeTransfer },
              ]}
            />
          ) : null}

          <TextField
            testID="tx-form-amount"
            label={m.financeAmount}
            value={values.amount}
            onChangeText={(amount) => {
              setValidationError(null);
              onChange({ ...values, amount });
            }}
            placeholder={m.placeholderEnterAmount}
            keyboardType="numbers-and-punctuation"
            editable={!isLocked}
          />

          <Select
            testID="tx-form-wallet"
            label={isTransfer ? m.financeSelectSourceWallet : m.financeWallet}
            value={values.walletId}
            options={walletOptions}
            placeholder={
              isTransfer ? m.financeSelectSourceWallet : m.financeSelectWallet
            }
            closeLabel={m.commonClose}
            disabled={isLocked}
            onChange={(walletId) => onChange({ ...values, walletId })}
          />

          {isTransfer ? (
            <Select
              testID="tx-form-destination-wallet"
              label={m.financeSelectDestinationWallet}
              value={values.destinationWalletId}
              options={walletOptions}
              placeholder={m.financeSelectDestinationWallet}
              closeLabel={m.commonClose}
              disabled={isLocked}
              onChange={(destinationWalletId) =>
                onChange({ ...values, destinationWalletId })
              }
            />
          ) : (
            <Select
              testID="tx-form-category"
              label={m.financeCategory}
              value={values.categoryId}
              options={categoryOptions}
              placeholder={m.placeholderSelectCategory}
              closeLabel={m.commonClose}
              disabled={isLocked}
              onChange={(categoryId) => onChange({ ...values, categoryId })}
            />
          )}

          {isCrossCurrency ? (
            <TextField
              testID="tx-form-destination-amount"
              label={m.financeDestinationAmountOptional}
              value={values.destinationAmount}
              onChangeText={(destinationAmount) => {
                setValidationError(null);
                onChange({ ...values, destinationAmount });
              }}
              placeholder={m.placeholderEnterAmount}
              keyboardType="numbers-and-punctuation"
              editable={!isLocked}
            />
          ) : null}

          <DateField
            testID="tx-form-date"
            label={m.financeTransactionDate}
            value={values.dateLabel}
            placeholder={m.placeholderSelectDate}
            disabled={isLocked}
            onPress={onPressDate}
          />

          <TextArea
            testID="tx-form-note"
            label={m.financeTransactionNote}
            value={values.description}
            onChangeText={(description) => onChange({ ...values, description })}
            placeholder={m.placeholderTransactionNote}
            editable={!isLocked}
          />

          <Section>
            <View style={{ paddingHorizontal: theme.space['4'] }}>
              <Switch
                testID="tx-form-report-opt-in"
                label={m.financeReportOptIn}
                value={values.reportOptIn}
                disabled={isLocked}
                onValueChange={(reportOptIn) =>
                  onChange({ ...values, reportOptIn })
                }
              />
            </View>
          </Section>

          <Button
            testID="tx-form-save"
            label={m.commonSave}
            variant="primary"
            loading={isLocked}
            disabled={isLocked}
            onPress={handleSave}
            fullWidth
          />
        </ScrollView>

        <Dialog
          testID="tx-form-discard-dialog"
          visible={confirmDiscard}
          title={m.officeDiscardTitle}
          description={m.officeDiscardMessage}
          confirmLabel={m.officeDiscard}
          cancelLabel={m.commonCancel}
          destructive
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            setConfirmDiscard(false);
            onBack?.();
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}
