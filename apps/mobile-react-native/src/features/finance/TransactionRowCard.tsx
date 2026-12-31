import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { ListRow, Text } from '../../ui';
import { formatMoney, moneyAccessibilityLabel } from './formatMoney';
import { transferTitle } from './transferTitle';
import type { FinanceTransaction } from './types';

export interface TransactionRowCardProps {
  transaction: FinanceTransaction;
  locale: Locale;
  showAmounts: boolean;
  divider?: boolean;
  onPress: () => void;
}

export function TransactionRowCard({
  transaction,
  locale,
  showAmounts,
  divider = false,
  onPress,
}: TransactionRowCardProps) {
  const m = getMessages(locale);
  const isTransfer = transaction.kind === 'transfer';
  const title = isTransfer
    ? transferTitle(transaction, m.financeWallet)
    : transaction.categoryName || transaction.walletName;
  const subtitle = transaction.description || transaction.takenAtLabel;

  // Income or expense is part of what is hidden.
  const isHidden = transaction.amount === null;
  const formatted = isHidden
    ? m.financeHiddenAmount
    : formatMoney(transaction.amount, transaction.currency, {
        signed: !isTransfer,
        showAmounts,
      });

  const amountTone = isTransfer
    ? 'primary'
    : isHidden
      ? 'muted'
      : transaction.kind === 'income'
        ? 'green'
        : 'destructive';

  const amountLabel = moneyAccessibilityLabel(formatted, {
    showAmounts,
    hiddenLabel: m.financeHiddenAmount,
    unreadableLabel: m.financeUnreadableAmount,
  });

  return (
    <ListRow
      testID={`finance-tx-${transaction.id}`}
      title={title}
      subtitle={subtitle}
      leadingIcon={
        isTransfer
          ? 'swap-horizontal-outline'
          : isHidden
            ? 'lock-closed-outline'
            : transaction.kind === 'income'
              ? 'arrow-down-outline'
              : 'arrow-up-outline'
      }
      leadingTone={
        isTransfer
          ? 'blue'
          : isHidden
            ? 'gray'
            : transaction.kind === 'income'
              ? 'green'
              : 'red'
      }
      divider={divider}
      accessibilityLabel={`${title}, ${amountLabel}`}
      trailing={
        <View style={styles.trailing}>
          <Text variant="numeric" tone={amountTone} numberOfLines={1}>
            {formatted}
          </Text>
        </View>
      }
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  trailing: {
    alignItems: 'flex-end',
  },
});
