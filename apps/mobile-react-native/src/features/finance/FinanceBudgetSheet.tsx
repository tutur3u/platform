import React from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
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
import type { FinanceBudgetPeriod } from './types';

export interface BudgetFormDraft {
  name: string;
  description: string;
  limitAmount: string;
  period: FinanceBudgetPeriod;
  walletId: string;
  categoryId: string;
  startDate: string;
  endDate: string | null;
  alertThreshold: string;
}

export interface FinanceBudgetSheetProps {
  visible: boolean;
  isEditing: boolean;
  locale: Locale;
  currency: string;
  showAmounts: boolean;
  values: BudgetFormDraft;
  periodOptions: readonly SelectOption<FinanceBudgetPeriod>[];
  walletOptions: readonly SelectOption<string>[];
  categoryOptions: readonly SelectOption<string>[];
  nameError: string | null;
  amountError: string | null;
  endDateError: string | null;
  thresholdError: string | null;
  formError: string | null;
  saving: boolean;
  onClose: () => void;
  onUpdateField: <K extends keyof BudgetFormDraft>(
    key: K,
    value: BudgetFormDraft[K]
  ) => void;
  onClearNameError: () => void;
  onClearAmountError: () => void;
  onClearEndDateError: () => void;
  onClearThresholdError: () => void;
  onPickStartDate?: (current: string | null) => Promise<string | null> | void;
  onPickEndDate?: (current: string | null) => Promise<string | null> | void;
  onSave: () => void;
}

export function FinanceBudgetSheet({
  visible,
  isEditing,
  locale,
  currency,
  showAmounts,
  values,
  periodOptions,
  walletOptions,
  categoryOptions,
  nameError,
  amountError,
  endDateError,
  thresholdError,
  formError,
  saving,
  onClose,
  onUpdateField,
  onClearNameError,
  onClearAmountError,
  onClearEndDateError,
  onClearThresholdError,
  onPickStartDate,
  onPickEndDate,
  onSave,
}: FinanceBudgetSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const parsedThreshold = parseFinanceRate(values.alertThreshold, locale, {
    max: 100,
  });
  const thresholdPreview = parsedThreshold
    ? Math.round(Number(parsedThreshold.canonical))
    : 80;
  const thresholdLabel = formatMessage(
    m.financeBudgetAlertAt,
    { percent: Number.isFinite(thresholdPreview) ? thresholdPreview : 80 },
    locale
  );

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      dismissDisabled={saving}
      title={isEditing ? m.financeEditBudget : m.financeNewBudget}
      closeLabel={m.commonClose}
      testID="finance-budget-sheet"
    >
      <View style={{ gap: theme.space['3'] }}>
        {formError ? (
          <Banner
            testID="finance-budget-form-error"
            title={formError}
            tone="error"
          />
        ) : null}

        <TextField
          testID="finance-budget-name-input"
          label={m.financeBudgetName}
          placeholder={m.financeBudgetNamePlaceholder}
          value={values.name}
          editable={!saving}
          errorText={nameError ?? undefined}
          onChangeText={(next) => {
            onClearNameError();
            onUpdateField('name', next);
          }}
        />

        <FinanceAmountField
          testID="finance-budget-limit-input"
          label={formatMessage(m.financeBudgetLimit, { currency }, locale)}
          placeholder={m.placeholderEnterAmount}
          showAmounts={showAmounts}
          editable={!saving}
          value={values.limitAmount}
          errorText={amountError ?? undefined}
          onChangeText={(next) => {
            onClearAmountError();
            onUpdateField('limitAmount', next);
          }}
        />

        <Select<FinanceBudgetPeriod>
          testID="finance-budget-period-select"
          label={m.financeBudgetPeriod}
          placeholder={m.financeBudgetPeriod}
          closeLabel={m.commonClose}
          disabled={saving}
          value={values.period}
          options={periodOptions}
          onChange={(next) => {
            onClearEndDateError();
            onUpdateField('period', next);
            if (next !== 'custom') {
              onUpdateField('endDate', null);
            }
          }}
        />

        <Select<string>
          testID="finance-budget-wallet-select"
          label={m.financeWallet}
          placeholder={m.financeSelectWallet}
          closeLabel={m.commonClose}
          disabled={saving}
          value={values.walletId}
          options={walletOptions}
          onChange={(next) => onUpdateField('walletId', next)}
        />

        <Select<string>
          testID="finance-budget-category-select"
          label={m.financeCategory}
          placeholder={m.financeSelectCategory}
          closeLabel={m.commonClose}
          disabled={saving}
          value={values.categoryId}
          options={categoryOptions}
          onChange={(next) => onUpdateField('categoryId', next)}
        />

        {onPickStartDate ? (
          <DateField
            testID="finance-budget-start-date"
            label={m.financeBudgetStart}
            placeholder={m.placeholderSelectDate}
            disabled={saving}
            value={values.startDate}
            onPress={async () => {
              const picked = await onPickStartDate(values.startDate);
              if (typeof picked === 'string' && picked.trim().length > 0) {
                onClearEndDateError();
                onUpdateField('startDate', picked);
              }
            }}
          />
        ) : null}

        {values.period === 'custom' && onPickEndDate ? (
          <DateField
            testID="finance-budget-end-date"
            label={m.financeBudgetEnd}
            placeholder={m.placeholderSelectDate}
            disabled={saving}
            value={values.endDate}
            errorText={endDateError ?? undefined}
            onPress={async () => {
              const picked = await onPickEndDate(values.endDate);
              if (typeof picked === 'string' && picked.trim().length > 0) {
                onClearEndDateError();
                onUpdateField('endDate', picked);
              }
            }}
          />
        ) : null}

        <TextField
          testID="finance-budget-threshold-input"
          label={thresholdLabel}
          placeholder="80"
          keyboardType="number-pad"
          editable={!saving}
          value={values.alertThreshold}
          errorText={thresholdError ?? undefined}
          onChangeText={(next) => {
            onClearThresholdError();
            onUpdateField('alertThreshold', next);
          }}
        />

        <TextField
          testID="finance-budget-description-input"
          label={m.financeDescription}
          placeholder={m.financeBudgetDescriptionPlaceholder}
          editable={!saving}
          value={values.description}
          onChangeText={(next) => onUpdateField('description', next)}
        />

        <Button
          testID="finance-budget-save"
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
