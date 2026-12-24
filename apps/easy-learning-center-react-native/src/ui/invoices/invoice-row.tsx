import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { type Invoice, invoiceStatus } from '../../data/models';
import { useStrings } from '../../l10n/context';
import { formatDate, formatMoney } from '../format';
import { Row, spoken, useLead } from '../rows';
import { useBrandTheme } from '../theme';
import { InvoiceStatusText } from './parts';

export function InvoiceRow(props: { invoice: Invoice; onOpen: () => void }) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const lead = useLead();
  const { invoice } = props;
  const status = invoiceStatus(invoice);
  const money = (amount: string) =>
    formatMoney(amount, invoice.currency, language);
  const amount = money(invoice.amount);
  // The status alone says the rest: all of it, or none.
  const paid =
    status === 'partial'
      ? t('paidOf', { paid: money(invoice.paidAmount), amount })
      : null;
  const published = t('published', {
    date: formatDate(invoice.publishedAt, language),
  });
  const muted = { color: colors.onSurfaceVariant };
  return (
    <Row
      testID={`invoice-${invoice.id}`}
      label={spoken(t('invoice'), amount, t(status), paid, published)}
      onPress={props.onOpen}
    >
      <View style={styles.line}>
        <Text variant="titleMedium" style={[lead, { color: colors.primary }]}>
          {amount}
        </Text>
        <InvoiceStatusText invoice={invoice} />
      </View>
      {paid ? <Text variant="bodyMedium">{paid}</Text> : null}
      <Text variant="bodySmall" style={muted}>
        {published}
      </Text>
    </Row>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 12,
  },
});
