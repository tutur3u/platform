import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  DateField,
  Select,
  Sheet,
  TextField,
  useTheme,
  type SelectOption,
} from '../../ui';
import { FinanceAmountField } from './FinanceAmountField';
import { parseFinanceRate } from './financeHelpers';
import type {
  FinanceDebtStatus,
  FinanceDebtType,
  FinanceInterestType,
} from './types';

export interface DebtFormDraft {
  name: string;
  type: FinanceDebtType;
  status: FinanceDebtStatus;
  currency: string;
  counterparty: string;
  principalAmount: string;
  interestRate: string;
  interestType: FinanceInterestType;
  startDate: string;
  dueDate: string | null;
  walletId: string;
  description: string;
}

export interface FinanceDebtSheetProps {
  visible: boolean;
  isEditing: boolean;
  locale: Locale;
  showAmounts: boolean;
  values: DebtFormDraft;
  debtTypeOptions: readonly SelectOption<FinanceDebtType>[];
  statusOptions: readonly SelectOption<FinanceDebtStatus>[];
  interestTypeOptions: readonly SelectOption<FinanceInterestType>[];
  walletOptions: readonly SelectOption<string>[];
  nameError: string | null;
  amountError: string | null;
  dueError: string | null;
  rateError: string | null;
  formError: string | null;
  saving: boolean;
  onClose: () => void;
  onUpdateField: <K extends keyof DebtFormDraft>(
    key: K,
    value: DebtFormDraft[K]
  ) => void;
  onClearNameError: () => void;
  onClearAmountError: () => void;
  onClearRateError: () => void;
  onPickStartDate?: (current: string | null) => Promise<string | null> | void;
  onPickDueDate?: (current: string | null) => Promise<string | null> | void;
  onSave: () => void;
}

export function FinanceDebtSheet({
  visible,
  isEditing,
  locale,
  showAmounts,
  values,
  debtTypeOptions,
  statusOptions,
  interestTypeOptions,
  walletOptions,
  nameError,
  amountError,
  dueError,
  rateError,
  formError,
  saving,
  onClose,
  onUpdateField,
  onClearNameError,
  onClearAmountError,
  onClearRateError,
  onPickStartDate,
  onPickDueDate,
  onSave,
}: FinanceDebtSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const parsedRate = parseFinanceRate(values.interestRate, locale, {
    max: 100,
  });
  const showInterestType = parsedRate !== null && !parsedRate.isZero;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      dismissDisabled={saving}
      title={isEditing ? m.financeDebtEditTitle : m.financeDebtNew}
      closeLabel={m.commonClose}
      testID="finance-debt-sheet"
    >
      <View style={{ gap: theme.space['3'] }}>
        {formError ? (
          <Banner
            testID="finance-debt-form-error"
            title={formError}
            tone="error"
          />
        ) : null}

        <Select<FinanceDebtType>
          testID="finance-debt-type-select"
          label={m.financeType}
          placeholder={m.financeDebtTypeDebt}
          closeLabel={m.commonClose}
          disabled={saving}
          value={values.type}
          options={debtTypeOptions}
          onChange={(next) => onUpdateField('type', next)}
        />

        {isEditing ? (
          <Select<FinanceDebtStatus>
            testID="finance-debt-edit-status-select"
            label={m.financeDebtStatus}
            placeholder={m.financeDebtStatusActive}
            closeLabel={m.commonClose}
            disabled={saving}
            value={values.status}
            options={statusOptions}
            onChange={(next) => onUpdateField('status', next)}
          />
        ) : null}

        <TextField
          testID="finance-debt-name-input"
          label={m.financeDebtName}
          placeholder={m.financeDebtNamePlaceholder}
          maxLength={255}
          editable={!saving}
          value={values.name}
          errorText={nameError ?? undefined}
          onChangeText={(next) => {
            onClearNameError();
            onUpdateField('name', next);
          }}
        />

        <TextField
          testID="finance-debt-counterparty-input"
          label={m.financeDebtCounterparty}
          placeholder={m.financeDebtCounterpartyPlaceholder}
          editable={!saving}
          value={values.counterparty}
          onChangeText={(next) => onUpdateField('counterparty', next)}
        />

        <FinanceAmountField
          testID="finance-debt-amount-input"
          label={m.financeDebtPrincipal}
          placeholder={m.financeDebtAmountPlaceholder}
          showAmounts={showAmounts}
          editable={!saving}
          value={values.principalAmount}
          errorText={amountError ?? undefined}
          onChangeText={(next) => {
            onClearAmountError();
            onUpdateField('principalAmount', next);
          }}
        />

        <TextField
          testID="finance-debt-interest-input"
          label={m.financeDebtInterestRate}
          placeholder={m.financeInterestAnnualRatePlaceholder}
          keyboardType="numbers-and-punctuation"
          editable={!saving}
          value={values.interestRate}
          errorText={rateError ?? undefined}
          onChangeText={(next) => {
            onClearRateError();
            onUpdateField('interestRate', next);
          }}
        />

        {showInterestType ? (
          <Select<FinanceInterestType>
            testID="finance-debt-interest-type-select"
            label={m.financeDebtInterestType}
            placeholder={m.financeDebtInterestSimple}
            closeLabel={m.commonClose}
            disabled={saving}
            value={values.interestType}
            options={interestTypeOptions}
            onChange={(next) => onUpdateField('interestType', next)}
          />
        ) : null}

        <Select<string>
          testID="finance-debt-wallet-select"
          label={m.financeWallet}
          placeholder={m.financeSelectWallet}
          closeLabel={m.commonClose}
          disabled={saving}
          value={values.walletId}
          options={walletOptions}
          onChange={(next) => onUpdateField('walletId', next)}
        />

        {onPickStartDate ? (
          <DateField
            testID="finance-debt-start-date"
            label={m.financeStartDate}
            placeholder={m.placeholderSelectDate}
            disabled={saving}
            value={values.startDate}
            onPress={async () => {
              const picked = await onPickStartDate(values.startDate);
              if (typeof picked === 'string' && picked.trim().length > 0) {
                onUpdateField('startDate', picked);
              }
            }}
          />
        ) : null}

        {onPickDueDate ? (
          <View style={{ gap: theme.space['1'] }}>
            <DateField
              testID="finance-debt-due-date"
              label={m.financeDebtDueDate}
              placeholder={m.placeholderSelectDate}
              disabled={saving}
              errorText={dueError ?? undefined}
              value={values.dueDate}
              onPress={async () => {
                const picked = await onPickDueDate(values.dueDate);
                if (typeof picked === 'string' && picked.trim().length > 0) {
                  onUpdateField('dueDate', picked);
                }
              }}
            />
            {values.dueDate ? (
              <Button
                testID="finance-debt-clear-due-date"
                label={m.commonClear}
                size="sm"
                variant="ghost"
                disabled={saving}
                onPress={() => onUpdateField('dueDate', null)}
              />
            ) : null}
          </View>
        ) : null}

        <TextField
          testID="finance-debt-description-input"
          label={m.financeDescription}
          placeholder={m.financeDebtDescriptionPlaceholder}
          maxLength={500}
          editable={!saving}
          value={values.description}
          onChangeText={(next) => onUpdateField('description', next)}
        />

        <Button
          testID="finance-debt-save"
          label={m.commonSave}
          variant="primary"
          loading={saving}
          disabled={saving}
          onPress={onSave}
          fullWidth
        />
      </View>
    </Sheet>
  );
}
