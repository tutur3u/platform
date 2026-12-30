import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Badge, Banner, Card, Section, Text, useTheme } from '../../ui';
import { formatInventoryDateTime, formatInventoryNumber } from './formatters';
import {
  computeSaleLineTotalMinor,
  formatExactMoney,
  formatInventoryQuantity,
} from './partsLogic';
import type { InventorySaleDetail } from './partsTypes';

export interface InventorySaleDetailBodyProps {
  sale: InventorySaleDetail;
  currency: string | null;
  locale: Locale;
  showAmounts: boolean;
  isScheduledReadOnly: boolean;
}

interface StatCardProps {
  label: string;
  value: string;
  accessibilityLabel?: string;
  fullWidth?: boolean;
  testID?: string;
}

function DetailStatCard({
  label,
  value,
  accessibilityLabel,
  fullWidth = false,
  testID,
}: StatCardProps) {
  const theme = useTheme();
  return (
    <Card testID={testID} style={fullWidth ? styles.fullStat : styles.gridStat}>
      <View style={{ gap: theme.space['1'] }}>
        <Text variant="small" tone="muted">
          {label}
        </Text>
        <Text variant="ui-sm" accessibilityLabel={accessibilityLabel ?? value}>
          {value}
        </Text>
      </View>
    </Card>
  );
}

export function InventorySaleDetailBody({
  sale,
  currency,
  locale,
  showAmounts,
  isScheduledReadOnly,
}: InventorySaleDetailBodyProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const paidFormatted = sale.pendingCreate
    ? { text: m.offlineEditQueued, accessibilityLabel: m.offlineEditQueued }
    : formatExactMoney(sale.paidAmount, currency, {
        locale,
        showAmounts,
        hiddenLabel: m.financeHiddenAmount,
        unreadableLabel: m.financeUnreadableAmount,
        unknownCurrencyLabel: m.inventoryStockHealthUnknown,
      });

  const creatorName = sale.creatorName?.trim() ?? '';
  const customerName = sale.customerName?.trim() ?? '';
  const note = sale.note?.trim() ?? '';
  const owners = sale.owners
    .map((owner) => owner.trim())
    .filter((owner) => owner.length > 0);
  const createdLabel = sale.createdAt
    ? formatInventoryDateTime(sale.createdAt, locale)
    : '—';

  return (
    <View style={{ gap: theme.space['4'] }}>
      <View style={{ gap: theme.space['2'] }}>
        <Text
          variant="title"
          accessibilityLabel={paidFormatted.accessibilityLabel}
          testID="inventory-sale-detail-paid-amount"
        >
          {paidFormatted.text}
        </Text>

        {creatorName.length > 0 ||
        owners.length > 0 ||
        customerName.length > 0 ||
        sale.period?.name ? (
          <View style={[styles.chipRow, { gap: theme.space['1.5'] }]}>
            {creatorName.length > 0 ? (
              <Badge
                label={formatMessage(
                  m.inventorySalesCreatorBadge,
                  { name: creatorName },
                  locale
                )}
                tone="blue"
                calm
                testID="inventory-sale-detail-creator"
              />
            ) : null}
            {owners.map((owner) => (
              <Badge key={owner} label={owner} tone="neutral" calm />
            ))}
            {customerName.length > 0 ? (
              <Badge label={customerName} tone="teal" calm />
            ) : null}
            {sale.period?.name ? (
              <Badge label={sale.period.name} tone="purple" calm />
            ) : null}
          </View>
        ) : null}
      </View>

      {isScheduledReadOnly ? (
        <Banner
          tone="info"
          title={m.inventorySeasonHistoricalReadOnly}
          testID="inventory-sale-detail-scheduled-readonly"
        />
      ) : null}

      <View style={[styles.statGrid, { gap: theme.space['2'] }]}>
        <DetailStatCard
          label={m.inventoryCheckoutWallet}
          value={sale.walletName?.trim() || '—'}
          testID="inventory-sale-detail-wallet"
        />
        <DetailStatCard
          label={m.inventoryCheckoutCategoryOverride}
          value={sale.categoryName?.trim() || '—'}
          testID="inventory-sale-detail-category"
        />
        <DetailStatCard
          label={m.inventoryCheckoutSelectedItems}
          value={formatInventoryNumber(sale.itemsCount, locale)}
          testID="inventory-sale-detail-items-count"
        />
        <DetailStatCard
          label={m.inventoryCheckoutCartTotal}
          value={paidFormatted.text}
          accessibilityLabel={paidFormatted.accessibilityLabel}
          testID="inventory-sale-detail-cart-total"
        />
        {note.length > 0 ? (
          <DetailStatCard
            label={m.inventorySalesNote}
            value={note}
            fullWidth
            testID="inventory-sale-detail-note"
          />
        ) : null}
        <DetailStatCard
          label={m.inventoryAuditRecentTitle}
          value={createdLabel}
          fullWidth
          testID="inventory-sale-detail-created-at"
        />
      </View>

      {sale.lines.length > 0 ? (
        <Section title={m.inventorySalesLineItems} grouped={false}>
          <View style={{ gap: theme.space['2'] }}>
            {sale.lines.map((line, index) => {
              const lineTotalMinor = computeSaleLineTotalMinor(line, currency);
              const lineTotalFormatted = formatExactMoney(
                lineTotalMinor,
                currency,
                {
                  locale,
                  showAmounts,
                  hiddenLabel: m.financeHiddenAmount,
                  unreadableLabel: m.financeUnreadableAmount,
                }
              );
              const unitPriceFormatted = formatExactMoney(
                line.price,
                line.currency ?? currency,
                {
                  locale,
                  showAmounts,
                  hiddenLabel: m.financeHiddenAmount,
                  unreadableLabel: m.financeUnreadableAmount,
                  unknownCurrencyLabel: m.inventoryStockHealthUnknown,
                }
              );
              const qtyText = formatInventoryQuantity(line.quantity, locale);
              const breakdownText = `${unitPriceFormatted.text} × ${qtyText}`;
              const breakdownA11y = `${unitPriceFormatted.accessibilityLabel} × ${qtyText}`;
              const lineKey = `${line.productId}-${line.unitId}-${line.warehouseId}-${index}`;

              return (
                <Card key={lineKey} testID={`inventory-sale-line-${index}`}>
                  <View style={{ gap: theme.space['1.5'] }}>
                    <View
                      style={[styles.rowBetween, { gap: theme.space['2'] }]}
                    >
                      <Text variant="ui-sm" style={styles.flex}>
                        {line.productName}
                      </Text>
                      <Text
                        variant="ui-sm"
                        accessibilityLabel={
                          lineTotalFormatted.accessibilityLabel
                        }
                        testID={`inventory-sale-line-total-${index}`}
                      >
                        {lineTotalFormatted.text}
                      </Text>
                    </View>

                    {line.ownerName?.trim() ||
                    line.warehouseName?.trim() ||
                    line.unitName?.trim() ? (
                      <View
                        style={[styles.chipRow, { gap: theme.space['1.5'] }]}
                      >
                        {line.ownerName?.trim() ? (
                          <Badge
                            label={line.ownerName.trim()}
                            tone="neutral"
                            calm
                          />
                        ) : null}
                        {line.warehouseName?.trim() ? (
                          <Badge
                            label={line.warehouseName.trim()}
                            tone="blue"
                            calm
                          />
                        ) : null}
                        {line.unitName?.trim() ? (
                          <Badge
                            label={line.unitName.trim()}
                            tone="neutral"
                            calm
                          />
                        ) : null}
                      </View>
                    ) : null}

                    <Text
                      variant="body-sm"
                      tone="muted"
                      accessibilityLabel={breakdownA11y}
                      testID={`inventory-sale-line-breakdown-${index}`}
                    >
                      {breakdownText}
                    </Text>
                  </View>
                </Card>
              );
            })}
          </View>
        </Section>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  gridStat: {
    flexBasis: '47%',
    flexGrow: 1,
  },
  fullStat: {
    width: '100%',
  },
});
