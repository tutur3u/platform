import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Card, Text, useTheme } from '../../ui';
import {
  formatExpenseTotal,
  formatMoney,
  moneyAccessibilityLabel,
} from './formatMoney';
import type { FinanceFlowTotals } from './types';

export interface FinanceFlowCardsProps {
  totals: FinanceFlowTotals;
  locale: Locale;
  showAmounts: boolean;
  incomeLabel: string;
  expenseLabel: string;
  /** Which of the two to show; both when left out. */
  only?: 'income' | 'expense';
}

/** Money in and money out, with what the totals leave out. */
export function FinanceFlowCards({
  totals,
  locale,
  showAmounts,
  incomeLabel,
  expenseLabel,
  only,
}: FinanceFlowCardsProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const options = { approximate: totals.approximate, showAmounts };
  const card = (label: string, text: string, tone: 'green' | 'destructive') => (
    <Card style={[styles.flex, { gap: theme.space['1'] }]}>
      <Text variant="label" tone="muted">
        {label}
      </Text>
      <Text
        variant="numeric"
        tone={tone}
        accessibilityLabel={moneyAccessibilityLabel(text, {
          showAmounts,
          hiddenLabel: m.financeHiddenAmount,
          unreadableLabel: m.financeUnreadableAmount,
        })}
      >
        {text}
      </Text>
    </Card>
  );

  return (
    <View style={{ gap: theme.space['2'] }}>
      <View style={[styles.row, { gap: theme.space['3'] }]}>
        {only !== 'expense'
          ? card(
              incomeLabel,
              formatMoney(totals.income, totals.currency, {
                ...options,
                signed: true,
              }),
              'green'
            )
          : null}
        {only !== 'income'
          ? card(
              expenseLabel,
              formatExpenseTotal(totals.expense, totals.currency, options),
              'destructive'
            )
          : null}
      </View>
      {totals.note ? (
        <Text variant="small" tone="muted">
          {totals.note}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row' },
});
