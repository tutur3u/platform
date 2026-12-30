import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  IconButton,
  ListRow,
  Section,
  Tabs,
  Text,
  TextArea,
  TextField,
  useTheme,
  type IconName,
} from '../../ui';
import { FinanceAmountField } from './FinanceAmountField';
import type { WalletType } from './types';
import {
  findWalletImageBySrc,
  getSupportedCurrency,
  resolveWalletIconOption,
} from './walletCatalog';
import {
  WALLET_DESCRIPTION_MAX_LENGTH,
  WALLET_NAME_MAX_LENGTH,
} from './walletValidation';
import type { WalletFieldErrors, WalletFormDraft } from './walletTypes';

export interface WalletFormFieldsProps {
  locale: Locale;
  values: WalletFormDraft;
  errors: WalletFieldErrors;
  showAmounts: boolean;
  saving: boolean;
  onUpdateField: <K extends keyof WalletFormDraft>(
    key: K,
    value: WalletFormDraft[K]
  ) => void;
  onChangeType: (next: WalletType) => void;
  onClearFieldError: (field: keyof WalletFieldErrors) => void;
  onOpenCurrencyPicker: () => void;
  onOpenImagePicker: () => void;
  onOpenIconPicker: () => void;
}

export function WalletFormFields({
  locale,
  values,
  errors,
  showAmounts,
  saving,
  onUpdateField,
  onChangeType,
  onClearFieldError,
  onOpenCurrencyPicker,
  onOpenImagePicker,
  onOpenIconPicker,
}: WalletFormFieldsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const currencyOption = getSupportedCurrency(values.currency);
  const currencyDisplay = currencyOption
    ? `${currencyOption.name} (${currencyOption.code})`
    : values.currency;
  const imageOption = findWalletImageBySrc(values.imageSrc);
  const iconOption = resolveWalletIconOption(values.icon);
  const visualIcon: IconName =
    iconOption?.iconName ??
    (values.type === 'CREDIT' ? 'card-outline' : 'wallet-outline');
  const visualLabel =
    imageOption?.name ??
    iconOption?.label ??
    values.icon ??
    m.financeWalletNoVisual;
  const previewName =
    values.name.trim().length > 0 ? values.name.trim() : m.financeCreateWallet;
  const typeLabel =
    values.type === 'CREDIT'
      ? m.financeWalletTypeCredit
      : m.financeWalletTypeStandard;

  return (
    <View style={{ gap: theme.space['4'] }}>
      {errors.form ? (
        <Banner testID="wallet-form-error" title={errors.form} tone="error" />
      ) : null}

      <Card testID="wallet-form-preview">
        <View style={[styles.previewRow, { gap: theme.space['3'] }]}>
          <View
            style={[
              styles.previewAvatar,
              {
                backgroundColor: theme.colors.accent,
                borderRadius: theme.radius.md,
              },
            ]}
            accessible={false}
          >
            <Ionicons
              name={visualIcon}
              size={20}
              color={theme.colors.primary}
              accessible={false}
              importantForAccessibility="no"
            />
          </View>
          <View style={styles.flex}>
            <Text variant="heading" numberOfLines={1}>
              {previewName}
            </Text>
            <Text variant="small" tone="muted" numberOfLines={1}>
              {currencyDisplay}
            </Text>
          </View>
          <Badge
            label={typeLabel}
            tone={values.type === 'CREDIT' ? 'purple' : 'blue'}
            calm
          />
        </View>
      </Card>

      <Section title={m.financeWalletName} grouped={false}>
        <View style={{ gap: theme.space['3'] }}>
          <TextField
            testID="wallet-form-name"
            label={m.financeWalletName}
            placeholder={m.financeWalletName}
            value={values.name}
            editable={!saving}
            errorText={errors.name ?? undefined}
            helperText={
              values.name.length > WALLET_NAME_MAX_LENGTH
                ? m.financeWalletNameTooLong
                : undefined
            }
            onChangeText={(next) => {
              onClearFieldError('name');
              onUpdateField('name', next);
            }}
          />
          <TextArea
            testID="wallet-form-description"
            label={m.financeDescription}
            placeholder={m.financeDescription}
            value={values.description}
            editable={!saving}
            errorText={errors.description ?? undefined}
            helperText={
              values.description.length > WALLET_DESCRIPTION_MAX_LENGTH
                ? m.financeWalletDescriptionTooLong
                : undefined
            }
            onChangeText={(next) => {
              onClearFieldError('description');
              onUpdateField('description', next);
            }}
          />
        </View>
      </Section>

      <Section title={m.financeType} grouped={false}>
        <View style={{ gap: theme.space['3'] }}>
          <Tabs<WalletType>
            testID="wallet-form-type-tabs"
            value={values.type}
            onChange={onChangeType}
            items={[
              { key: 'STANDARD', label: m.financeWalletTypeStandard },
              { key: 'CREDIT', label: m.financeWalletTypeCredit },
            ]}
          />
          <Section grouped>
            <ListRow
              testID="wallet-form-currency-trigger"
              title={m.financeWalletCurrency}
              subtitle={currencyDisplay}
              leadingIcon="cash-outline"
              showChevron
              disabled={saving}
              onPress={onOpenCurrencyPicker}
            />
          </Section>
          {errors.currency ? (
            <Text
              testID="wallet-form-currency-error"
              variant="small"
              tone="destructive"
              accessibilityRole="alert"
            >
              {errors.currency}
            </Text>
          ) : null}
        </View>
      </Section>

      <Section title={m.financeWalletIconOrImage} grouped={false}>
        <Card>
          <View style={{ gap: theme.space['3'] }}>
            <View style={[styles.previewRow, { gap: theme.space['3'] }]}>
              <Ionicons
                name={visualIcon}
                size={20}
                color={theme.colors.foreground}
                accessible={false}
                importantForAccessibility="no"
              />
              <Text
                testID="wallet-form-visual-label"
                variant="ui-sm"
                style={styles.flex}
                numberOfLines={1}
              >
                {visualLabel}
              </Text>
              {values.icon || values.imageSrc ? (
                <IconButton
                  testID="wallet-form-clear-visual"
                  icon="close"
                  accessibilityLabel={m.financeWalletClearVisual}
                  disabled={saving}
                  onPress={() => {
                    onUpdateField('icon', null);
                    onUpdateField('imageSrc', null);
                  }}
                />
              ) : null}
            </View>
            <View style={[styles.buttonRow, { gap: theme.space['2'] }]}>
              <Button
                testID="wallet-form-pick-image"
                label={m.financeWalletPickImage}
                variant="outline"
                size="sm"
                disabled={saving}
                onPress={onOpenImagePicker}
                style={styles.flex}
              />
              <Button
                testID="wallet-form-pick-icon"
                label={m.financeSelectIcon}
                variant="outline"
                size="sm"
                disabled={saving}
                onPress={onOpenIconPicker}
                style={styles.flex}
              />
            </View>
          </View>
        </Card>
      </Section>

      {values.type === 'CREDIT' ? (
        <Section title={m.financeWalletCreditDetails} grouped={false}>
          <View style={{ gap: theme.space['3'] }}>
            <FinanceAmountField
              testID="wallet-form-credit-limit"
              label={m.financeWalletCreditLimit}
              placeholder={m.financeWalletCreditLimitPlaceholder}
              showAmounts={showAmounts}
              editable={!saving}
              value={values.limit}
              errorText={errors.limit ?? undefined}
              accessibilityLabel={
                showAmounts
                  ? m.financeWalletCreditLimit
                  : `${m.financeWalletCreditLimit}, ${m.financeHiddenAmount}`
              }
              onChangeText={(next) => {
                onClearFieldError('limit');
                onUpdateField('limit', next);
              }}
            />
            <View style={[styles.buttonRow, { gap: theme.space['3'] }]}>
              <View style={styles.flex}>
                <TextField
                  testID="wallet-form-statement-date"
                  label={m.financeWalletStatementDate}
                  placeholder={m.financeWalletDayOfMonthPlaceholder}
                  keyboardType="number-pad"
                  editable={!saving}
                  value={values.statementDate}
                  errorText={errors.statementDate ?? undefined}
                  onChangeText={(next) => {
                    onClearFieldError('statementDate');
                    onUpdateField('statementDate', next);
                  }}
                />
              </View>
              <View style={styles.flex}>
                <TextField
                  testID="wallet-form-payment-date"
                  label={m.financeWalletPaymentDate}
                  placeholder={m.financeWalletDayOfMonthPlaceholder}
                  keyboardType="number-pad"
                  editable={!saving}
                  value={values.paymentDate}
                  errorText={errors.paymentDate ?? undefined}
                  onChangeText={(next) => {
                    onClearFieldError('paymentDate');
                    onUpdateField('paymentDate', next);
                  }}
                />
              </View>
            </View>
          </View>
        </Section>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  previewRow: { flexDirection: 'row', alignItems: 'center' },
  previewAvatar: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonRow: { flexDirection: 'row', alignItems: 'flex-start' },
});
