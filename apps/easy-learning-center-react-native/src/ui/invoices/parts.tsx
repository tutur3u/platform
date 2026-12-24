import { StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import type { InvoiceDetails } from '../../data/invoices';
import {
  addAmounts,
  type Invoice,
  type InvoiceStatus,
  invoiceStatus,
  isZero,
  negate,
} from '../../data/models';
import { useStrings } from '../../l10n/context';
import { formatMoney } from '../format';
import type { IconName } from '../icon';
import { Status, useLead } from '../rows';

const icons: Record<InvoiceStatus, IconName> = {
  paid: 'check-circle',
  partial: 'schedule',
  unpaid: 'radio-button-unchecked',
};

export function InvoiceStatusText({ invoice }: { invoice: Invoice }) {
  const { t } = useStrings();
  const { colors } = useTheme();
  const status = invoiceStatus(invoice);
  const palette: Record<InvoiceStatus, string> = {
    paid: colors.primary,
    partial: colors.tertiary,
    unpaid: colors.error,
  };
  return (
    <Status icon={icons[status]} label={t(status)} color={palette[status]} />
  );
}

/** A label with its value, wrapping instead of cutting either off. */
export function Field(props: {
  label: string;
  value: string;
  strong?: boolean;
  selectable?: boolean;
}) {
  const { colors } = useTheme();
  const lead = useLead();
  const { strong } = props;
  return (
    <View accessible={!props.selectable} style={styles.field}>
      <Text
        variant={strong ? 'titleMedium' : 'bodyMedium'}
        style={[
          lead,
          { color: strong ? colors.onSurface : colors.onSurfaceVariant },
        ]}
      >
        {props.label}
      </Text>
      <Text
        selectable={props.selectable}
        variant={strong ? 'titleMedium' : 'bodyMedium'}
        style={styles.value}
      >
        {props.value}
      </Text>
    </View>
  );
}

/** A quantity as people write it: `2 month`, or `2` without a unit. */
const quantityOf = (line: InvoiceDetails['lines'][number]) =>
  [line.quantity, line.unit].filter(Boolean).join(' ');

/** What was charged and how it adds up to the total. */
export function Amounts({ invoice }: { invoice: InvoiceDetails }) {
  const { t, language } = useStrings();
  const { colors } = useTheme();
  const lead = useLead();
  const { lines, currency } = invoice;
  const money = (amount: string) => formatMoney(amount, currency, language);
  const subtotal = addAmounts(...lines.map(({ total }) => total));
  const adjusted = !isZero(invoice.discount) || !isZero(invoice.rounding);
  const rule = { borderTopColor: colors.outlineVariant };
  return (
    <View style={styles.stack}>
      {lines.map((line, index) => (
        <View key={index} accessible style={styles.field}>
          <View style={lead}>
            <Text variant="bodyLarge">{line.name ?? t('invoice')}</Text>
            <Text
              variant="bodySmall"
              style={{ color: colors.onSurfaceVariant }}
            >
              {`${quantityOf(line)} × ${money(line.price)}`}
            </Text>
          </View>
          <Text variant="bodyLarge" style={styles.value}>
            {money(line.total)}
          </Text>
        </View>
      ))}
      <View style={[styles.stack, lines.length > 0 && [styles.rule, rule]]}>
        {adjusted && lines.length > 0 ? (
          <Field label={t('subtotal')} value={money(subtotal)} />
        ) : null}
        {isZero(invoice.discount) ? null : (
          <Field
            label={t('discount')}
            value={money(negate(invoice.discount))}
          />
        )}
        {isZero(invoice.rounding) ? null : (
          <Field label={t('rounding')} value={money(invoice.rounding)} />
        )}
        <Field label={t('total')} value={money(invoice.amount)} strong />
        <Field label={t('amountPaid')} value={money(invoice.paidAmount)} />
        {invoiceStatus(invoice) === 'paid' ? null : (
          <Field
            label={t('remaining')}
            value={money(
              addAmounts(invoice.amount, negate(invoice.paidAmount))
            )}
            strong
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 12,
  },
  value: {
    flexShrink: 1,
    marginLeft: 'auto',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  stack: { gap: 12 },
  rule: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
});
