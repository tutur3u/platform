import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Card, Text, useTheme } from '../../ui';
import { computeSalesTotalsByCurrency, formatExactMoney } from './partsLogic';
import type { InventorySaleSummary } from './partsTypes';

export interface InventorySalesTotalsCardProps {
  sales: readonly InventorySaleSummary[];
  isPending?: (saleId: string) => boolean;
  showAmounts?: boolean;
  locale?: Locale;
  testID?: string;
}

export function InventorySalesTotalsCard({
  sales,
  isPending,
  showAmounts = true,
  locale = 'en',
  testID = 'inventory-sales-totals-card',
}: InventorySalesTotalsCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const totals = useMemo(
    () => computeSalesTotalsByCurrency(sales, isPending),
    [isPending, sales]
  );

  return (
    <Card testID={testID}>
      <View style={{ gap: theme.space['2'] }}>
        <Text variant="ui-sm" tone="muted">
          {m.inventoryRedesignLoadedRevenue}
        </Text>

        {totals.byCurrency.length > 0 ? (
          <View style={[styles.totalsList, { gap: theme.space['1.5'] }]}>
            {totals.byCurrency.map((entry) => {
              const formatted = formatExactMoney(
                entry.totalMinor,
                entry.currency,
                {
                  locale,
                  showAmounts,
                  hiddenLabel: m.financeHiddenAmount,
                  unreadableLabel: m.financeUnreadableAmount,
                }
              );
              return (
                <Text
                  key={entry.currency}
                  variant="heading"
                  accessibilityLabel={formatted.accessibilityLabel}
                  testID={`inventory-sales-total-${entry.currency}`}
                >
                  {formatted.text}
                </Text>
              );
            })}
          </View>
        ) : null}

        {totals.unknownCurrencyCount > 0 ? (
          <Text
            variant="small"
            tone="orange"
            testID="inventory-sales-unknown-currencies"
          >
            {formatMessage(
              m.inventoryRedesignUnknownCurrencies,
              { count: totals.unknownCurrencyCount },
              locale
            )}
          </Text>
        ) : null}

        {totals.unreadableAmountCount > 0 ? (
          <Text
            variant="small"
            tone="orange"
            testID="inventory-sales-unreadable-amounts"
          >
            {formatMessage(
              m.inventorySalesUnreadableAmounts,
              { count: totals.unreadableAmountCount },
              locale
            )}
          </Text>
        ) : null}

        <Text
          variant="small"
          tone="muted"
          testID="inventory-sales-sample-count"
        >
          {formatMessage(
            m.inventoryRedesignRecentSample,
            { count: totals.sampleCount },
            locale
          )}
        </Text>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  totalsList: {
    flexDirection: 'column',
  },
});
