import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  currencyFractionDigits,
  formatMoney,
  moneyAccessibilityLabel,
  parseDecimalToMinorRounded,
} from '../../logic/finance/decimal';
import {
  Card,
  ListRow,
  Section,
  Select,
  Text,
  useTheme,
  type SelectOption,
} from '../../ui';
import type {
  WalletInterestPendingDepositItem,
  WalletInterestProjectionBucket,
  WalletInterestProjectionPeriod,
  WalletInterestProjectionPoint,
  WalletInterestRateItem,
  WalletInterestSummaryData,
} from './walletTypes';

const MAX_SPARKLINE_BARS = 36;

function downsampleSeries(
  series: readonly WalletInterestProjectionPoint[],
  maxBars: number = MAX_SPARKLINE_BARS
): readonly WalletInterestProjectionPoint[] {
  if (series.length <= maxBars) return series;
  const sampled: WalletInterestProjectionPoint[] = [];
  const lastIndex = series.length - 1;
  for (let i = 0; i < maxBars; i++) {
    const idx = Math.round((i * lastIndex) / (maxBars - 1));
    const point = series[idx];
    if (point) sampled.push(point);
  }
  return sampled;
}

function computeBarPercents(
  series: readonly WalletInterestProjectionPoint[],
  currency: string
): readonly { key: string; pct: number }[] {
  const sampled = downsampleSeries(series);
  const scale = currencyFractionDigits(currency);
  const minors = sampled.map(
    (point) =>
      parseDecimalToMinorRounded(point.projectedCumulativeInterest, scale) ?? 0n
  );
  let maxVal = 0n;
  for (const val of minors) {
    const abs = val < 0n ? -val : val;
    if (abs > maxVal) maxVal = abs;
  }
  if (maxVal === 0n) {
    return sampled.map((point, index) => ({
      key: `${point.date}-${index}`,
      pct: 8,
    }));
  }
  return minors.map((val, index) => {
    const abs = val < 0n ? -val : val;
    const pct = Number((abs * 100n) / maxVal);
    return {
      key: `${sampled[index]?.date ?? String(index)}-${index}`,
      pct: Math.max(8, Math.min(100, pct)),
    };
  });
}

export function WalletInterestMoneyRow({
  testID,
  label,
  amount,
  currency,
  locale,
  showAmounts,
  approximate = false,
  divider = false,
}: {
  testID: string;
  label: string;
  amount: string;
  currency: string;
  locale: Locale;
  showAmounts: boolean;
  approximate?: boolean;
  divider?: boolean;
}) {
  const m = getMessages(locale);
  const formatted = formatMoney(amount, currency, {
    showAmounts,
    approximate,
  });
  const a11yAmount = moneyAccessibilityLabel(formatted, {
    showAmounts,
    hiddenLabel: m.financeHiddenAmount,
    unreadableLabel: m.financeUnreadableAmount,
  });
  return (
    <ListRow
      testID={testID}
      title={label}
      divider={divider}
      accessibilityLabel={`${label}, ${a11yAmount}`}
      trailing={
        <Text
          variant="numeric"
          accessibilityLabel={a11yAmount}
          testID={`${testID}-value`}
        >
          {formatted}
        </Text>
      }
    />
  );
}

export function WalletInterestAccruedCard({
  summary,
  locale,
  showAmounts,
}: {
  summary: WalletInterestSummaryData;
  locale: Locale;
  showAmounts: boolean;
}) {
  const m = getMessages(locale);
  const rows: { testID: string; label: string; amount: string }[] = [];
  if (summary.today !== null) {
    rows.push({
      testID: 'wallet-interest-today',
      label: m.financeToday,
      amount: summary.today,
    });
  }
  if (summary.month !== null) {
    rows.push({
      testID: 'wallet-interest-month',
      label: m.financeInterestMonthToDate,
      amount: summary.month,
    });
  }
  if (summary.year !== null) {
    rows.push({
      testID: 'wallet-interest-year',
      label: m.financeInterestYearToDate,
      amount: summary.year,
    });
  }
  if (summary.total !== null) {
    rows.push({
      testID: 'wallet-interest-total',
      label: m.financeInterestTotal,
      amount: summary.total,
    });
  }
  if (rows.length === 0) return null;

  return (
    <Section grouped>
      {rows.map((row, index) => (
        <WalletInterestMoneyRow
          key={row.testID}
          testID={row.testID}
          label={row.label}
          amount={row.amount}
          currency={summary.currency}
          locale={locale}
          showAmounts={showAmounts}
          divider={index < rows.length - 1}
        />
      ))}
    </Section>
  );
}

export function WalletInterestProjectionSection({
  period,
  bucket,
  currency,
  locale,
  showAmounts,
  onPeriodChange,
}: {
  period: WalletInterestProjectionPeriod;
  bucket: WalletInterestProjectionBucket | null;
  currency: string;
  locale: Locale;
  showAmounts: boolean;
  onPeriodChange: (next: WalletInterestProjectionPeriod) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const periodOptions: readonly SelectOption<WalletInterestProjectionPeriod>[] =
    [
      {
        value: 'week',
        label: formatMessage(m.financeInterestDays, { count: 7 }, locale),
      },
      {
        value: 'month',
        label: formatMessage(m.financeInterestDays, { count: 30 }, locale),
      },
      {
        value: 'quarter',
        label: formatMessage(m.financeInterestDays, { count: 90 }, locale),
      },
      {
        value: 'year',
        label: formatMessage(m.financeInterestDays, { count: 365 }, locale),
      },
    ];

  const bars = useMemo(
    () => (bucket ? computeBarPercents(bucket.series, currency) : []),
    [bucket, currency]
  );

  return (
    <View style={{ gap: theme.space['3'] }}>
      <Select<WalletInterestProjectionPeriod>
        testID="wallet-interest-period-select"
        label={m.financeInterestProjection}
        placeholder={m.financeInterestProjection}
        closeLabel={m.commonClose}
        value={period}
        options={periodOptions}
        onChange={onPeriodChange}
      />
      {bucket ? (
        <Section grouped>
          <WalletInterestMoneyRow
            testID="wallet-interest-projected"
            label={m.financeInterestProjection}
            amount={bucket.total}
            currency={currency}
            locale={locale}
            showAmounts={showAmounts}
          />
        </Section>
      ) : null}
      {showAmounts && bucket && bucket.series.length >= 2 ? (
        <Card testID="wallet-interest-projection-chart">
          <View style={{ gap: theme.space['2'] }}>
            <Text variant="small" tone="muted">
              {m.financeInterestProjectionChart}
            </Text>
            <View
              testID="wallet-interest-projection-bars"
              accessibilityRole="image"
              accessibilityLabel={m.financeInterestProjectionChart}
              style={styles.sparklineRow}
            >
              {bars.map((bar) => (
                <View
                  key={bar.key}
                  testID="wallet-interest-projection-bar"
                  style={[
                    styles.sparklineBar,
                    {
                      height: `${bar.pct}%`,
                      backgroundColor: theme.colors.primary,
                      borderRadius: theme.radius.sm,
                    },
                  ]}
                />
              ))}
            </View>
          </View>
        </Card>
      ) : null}
    </View>
  );
}

export function WalletInterestPendingDepositsSection({
  deposits,
  currency,
  locale,
  showAmounts,
}: {
  deposits: readonly WalletInterestPendingDepositItem[];
  currency: string;
  locale: Locale;
  showAmounts: boolean;
}) {
  const m = getMessages(locale);
  if (deposits.length === 0) return null;

  return (
    <Section
      title={`${m.financeInterestPendingDeposits} (${deposits.length})`}
      grouped
    >
      {deposits.map((deposit, index) => {
        const formatted = formatMoney(deposit.amount, currency, {
          showAmounts,
        });
        const a11yAmount = moneyAccessibilityLabel(formatted, {
          showAmounts,
          hiddenLabel: m.financeHiddenAmount,
          unreadableLabel: m.financeUnreadableAmount,
        });
        const title = formatMessage(
          m.financeInterestDepositedOn,
          { date: deposit.depositDateLabel },
          locale
        );
        const subtitle = formatMessage(
          m.financeInterestStartsIn,
          { count: deposit.daysUntilInterest },
          locale
        );
        return (
          <ListRow
            key={deposit.id ?? `${deposit.depositDate}-${index}`}
            testID={`wallet-interest-pending-${index}`}
            title={title}
            subtitle={subtitle}
            leadingIcon="hourglass-outline"
            leadingTone="blue"
            divider={index < deposits.length - 1}
            accessibilityLabel={`${title}, ${subtitle}, ${a11yAmount}`}
            trailing={
              <Text variant="numeric" accessibilityLabel={a11yAmount}>
                {formatted}
              </Text>
            }
          />
        );
      })}
    </Section>
  );
}

export function WalletInterestRateHistorySection({
  rates,
  locale,
}: {
  rates: readonly WalletInterestRateItem[];
  locale: Locale;
}) {
  const m = getMessages(locale);
  if (rates.length === 0) return null;

  return (
    <Section title={m.financeInterestRateHistory} grouped>
      {rates.map((rate, index) => (
        <ListRow
          key={rate.id ?? `${rate.effectiveFrom}-${index}`}
          testID={`wallet-interest-rate-row-${index}`}
          title={formatMessage(
            m.financeInterestPercent,
            { rate: rate.annualRate },
            locale
          )}
          subtitle={
            rate.effectiveToLabel
              ? `${rate.effectiveFromLabel} – ${rate.effectiveToLabel}`
              : rate.effectiveFromLabel
          }
          divider={index < rates.length - 1}
        />
      ))}
    </Section>
  );
}

const styles = StyleSheet.create({
  sparklineRow: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
    overflow: 'hidden',
  },
  sparklineBar: {
    flex: 1,
  },
});
