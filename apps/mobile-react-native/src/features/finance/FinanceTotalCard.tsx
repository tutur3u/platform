import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Card, Text, useTheme } from '../../ui';
import { formatMoney, moneyAccessibilityLabel } from './formatMoney';
import type { FinanceCurrencyTotal } from './types';

export function FinanceTotalCard({
  total,
  approximate,
  locale,
  showAmounts,
  testID,
}: {
  readonly total: FinanceCurrencyTotal;
  readonly approximate: boolean;
  readonly locale: Locale;
  readonly showAmounts: boolean;
  readonly testID: string;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { currency, amount, note } = total;
  const formatted =
    amount === null
      ? m.financeBalanceHidden
      : formatMoney(amount, currency, { approximate, showAmounts });
  return (
    <Card
      testID={testID}
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.primary,
          borderColor: theme.colors.primary,
          gap: theme.space['2'],
        },
      ]}
    >
      <View style={styles.top}>
        <Text variant="label" tone="onPrimary">
          {m.financeTotal}
        </Text>
        <Badge label={currency} tone="primary" />
      </View>
      <Text
        variant="title"
        tone="onPrimary"
        accessibilityLabel={
          amount === null
            ? m.financeBalanceHidden
            : moneyAccessibilityLabel(formatted, {
                showAmounts,
                hiddenLabel: m.financeHiddenAmount,
                unreadableLabel: m.financeUnreadableAmount,
              })
        }
      >
        {formatted}
      </Text>
      {note ? (
        <Text variant="small" tone="onPrimary">
          {note}
        </Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { width: 224, justifyContent: 'space-between' },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
