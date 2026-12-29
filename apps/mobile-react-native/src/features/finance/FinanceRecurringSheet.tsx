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
import { isEndDateValid, normalizeIsoDate } from './financeHelpers';
import type { FinanceRecurringFrequency } from './types';

export interface RecurringDraft {
  name: string;
  description: string;
  signedAmount: string;
  frequency: FinanceRecurringFrequency;
  walletId: string;
  categoryId: string;
  startDate: string;
  endDate: string | null;
}

export interface FinanceRecurringSheetProps {
  visible: boolean;
  isEditing: boolean;
  locale: Locale;
  showAmounts: boolean;
  values: RecurringDraft;
  frequencyOptions: readonly SelectOption<FinanceRecurringFrequency>[];
  walletOptions: readonly SelectOption<string>[];
  categoryOptions: readonly SelectOption<string>[];
  nameError: string | null;
  amountError: string | null;
  walletError: string | null;
  endDateError: string | null;
  formError: string | null;
  saving: boolean;
  onClose: () => void;
  onUpdateField: <K extends keyof RecurringDraft>(
    key: K,
    value: RecurringDraft[K]
  ) => void;
  onClearNameError: () => void;
  onClearAmountError: () => void;
  onClearWalletError: () => void;
  onClearEndDateError: () => void;
  onPickStartDate?: (current: string | null) => Promise<string | null> | void;
  onPickEndDate?: (current: string | null) => Promise<string | null> | void;
  onSave: () => void;
}

export function FinanceRecurringSheet({
  visible,
  isEditing,
  locale,
  showAmounts,
  values,
  frequencyOptions,
  walletOptions,
  categoryOptions,
  nameError,
  amountError,
  walletError,
  endDateError,
  formError,
  saving,
  onClose,
  onUpdateField,
  onClearNameError,
  onClearAmountError,
  onClearWalletError,
  onClearEndDateError,
  onPickStartDate,
  onPickEndDate,
  onSave,
}: FinanceRecurringSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      dismissDisabled={saving}
      title={isEditing ? m.commonEdit : m.financeRecurringNew}
      closeLabel={m.commonClose}
      testID="finance-recurring-sheet"
    >
      <View style={{ gap: theme.space['3'] }}>
        {formError ? (
          <Banner
            testID="finance-recurring-form-error"
            title={formError}
            tone="error"
          />
        ) : null}

        <TextField
          testID="finance-recurring-name-input"
          label={m.financeRecurringName}
          placeholder={m.financeRecurringName}
          editable={!saving}
          value={values.name}
          errorText={nameError ?? undefined}
          onChangeText={(next) => {
            onClearNameError();
            onUpdateField('name', next);
          }}
        />

        <FinanceAmountField
          testID="finance-recurring-amount-input"
          label={m.financeRecurringSignedAmount}
          placeholder={m.placeholderEnterAmount}
          showAmounts={showAmounts}
          editable={!saving}
          value={values.signedAmount}
          errorText={amountError ?? undefined}
          onChangeText={(next) => {
            onClearAmountError();
            onUpdateField('signedAmount', next);
          }}
        />

        <Select<FinanceRecurringFrequency>
          testID="finance-recurring-frequency-select"
          label={m.financeRecurringFrequency}
          placeholder={m.financeRecurringFrequency}
          closeLabel={m.commonClose}
          disabled={saving}
          value={values.frequency}
          options={frequencyOptions}
          onChange={(next) => onUpdateField('frequency', next)}
        />

        <Select<string>
          testID="finance-recurring-wallet-select"
          label={m.financeWallet}
          placeholder={m.financeSelectWallet}
          closeLabel={m.commonClose}
          disabled={saving}
          value={values.walletId}
          options={walletOptions}
          errorText={walletError ?? undefined}
          onChange={(next) => {
            onClearWalletError();
            onUpdateField('walletId', next);
          }}
        />

        <Select<string>
          testID="finance-recurring-category-select"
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
            testID="finance-recurring-start-date"
            label={m.financeStartDate}
            placeholder={m.placeholderSelectDate}
            disabled={saving}
            value={values.startDate}
            onPress={async () => {
              const picked = await onPickStartDate(values.startDate);
              if (typeof picked === 'string') {
                const startIso = normalizeIsoDate(picked);
                if (startIso) {
                  onClearEndDateError();
                  onUpdateField('startDate', startIso);
                  if (
                    values.endDate &&
                    !isEndDateValid(startIso, values.endDate)
                  ) {
                    onUpdateField('endDate', null);
                  }
                }
              }
            }}
          />
        ) : null}

        {onPickEndDate ? (
          <View style={{ gap: theme.space['1'] }}>
            <DateField
              testID="finance-recurring-end-date"
              label={m.financeEndDate}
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
            {values.endDate ? (
              <Button
                testID="finance-recurring-clear-end"
                label={m.financeRecurringClearEnd}
                size="sm"
                variant="ghost"
                disabled={saving}
                onPress={() => {
                  onClearEndDateError();
                  onUpdateField('endDate', null);
                }}
              />
            ) : null}
          </View>
        ) : null}

        <TextField
          testID="finance-recurring-description-input"
          label={m.financeDescription}
          placeholder={m.financeDescription}
          editable={!saving}
          value={values.description}
          onChangeText={(next) => onUpdateField('description', next)}
        />

        <Button
          testID="finance-recurring-save"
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
