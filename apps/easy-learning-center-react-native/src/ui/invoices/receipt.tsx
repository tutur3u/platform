import { Share, StyleSheet, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import type { InvoiceDetails } from '../../data/invoices';
import { useStrings } from '../../l10n/context';
import type { Language, Translate } from '../../l10n/strings';
import { formatCenterDay, formatMoney, formatMonth } from '../format';
import { useBrandTheme } from '../theme';
import { Amounts, Field, InvoiceStatusText } from './parts';

/** The receipt as text, for a parent to keep or send on. */
export function receiptText(
  t: Translate,
  language: Language,
  invoice: InvoiceDetails,
  childName: string
): string {
  const { center, paidAt } = invoice;
  const money = (amount: string) =>
    formatMoney(amount, invoice.currency, language);
  return [
    t('receiptTitle'),
    center.name ?? t('appName'),
    center.address,
    center.phone,
    '',
    `${t('student')}: ${childName}`,
    invoice.description,
    ...invoice.lines.map(
      (line) => `- ${line.name ?? t('invoice')}: ${money(line.total)}`
    ),
    `${t('total')}: ${money(invoice.amount)}`,
    `${t('amountPaid')}: ${money(invoice.paidAmount)}`,
    paidAt && `${t('paidOn')}: ${formatCenterDay(paidAt, language)}`,
    `${t('reference')}: ${invoice.reference}`,
    '',
    t('receiptNote'),
  ]
    .filter((line) => line !== null)
    .join('\n');
}

export function Receipt(props: {
  invoice: InvoiceDetails;
  childName: string;
  /** The sample family: what is shared has to say so itself. */
  demo: boolean;
}) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const { invoice, childName } = props;
  const { center, classes, months, paidAt, description } = invoice;
  const muted = { color: colors.onSurfaceVariant };
  return (
    <View style={styles.page}>
      <View style={styles.head}>
        <Text variant="titleLarge" style={styles.centered}>
          {center.name ?? t('appName')}
        </Text>
        {center.address ? (
          <Text variant="bodyMedium" style={[styles.centered, muted]}>
            {center.address}
          </Text>
        ) : null}
        {center.phone ? (
          <Text variant="bodyMedium" style={[styles.centered, muted]}>
            {`${t('phone')}: ${center.phone}`}
          </Text>
        ) : null}
      </View>
      <View style={[styles.paid, { borderColor: colors.outlineVariant }]}>
        <Text variant="titleMedium" accessibilityRole="header">
          {t('receiptTitle')}
        </Text>
        <Text
          variant="headlineMedium"
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.centered, { color: colors.primary }]}
        >
          {formatMoney(invoice.paidAmount, invoice.currency, language)}
        </Text>
        <InvoiceStatusText invoice={invoice} />
      </View>
      <View style={styles.stack}>
        <Field label={t('student')} value={childName} />
        {classes.length > 0 ? (
          <Field label={t('invoiceClasses')} value={classes.join(', ')} />
        ) : null}
        {months.length > 0 ? (
          <Field
            label={t('invoiceMonths')}
            value={months
              .map((month) => formatMonth(month, language))
              .join(', ')}
          />
        ) : null}
        {paidAt ? (
          <Field
            label={t('paidOn')}
            value={formatCenterDay(paidAt, language)}
          />
        ) : null}
        <Field label={t('reference')} value={invoice.reference} selectable />
        {description ? <Text variant="bodyMedium">{description}</Text> : null}
      </View>
      <View style={[styles.amounts, { borderTopColor: colors.outlineVariant }]}>
        <Amounts invoice={invoice} />
      </View>
      <Text variant="bodySmall" style={[styles.centered, muted]}>
        {t('receiptNote')}
      </Text>
      <Button
        testID="shareReceipt"
        accessibilityLabel={t('shareReceipt')}
        mode="outlined"
        icon="share"
        onPress={() => {
          const text = receiptText(t, language, invoice, childName);
          const message = props.demo ? `${t('sampleNotice')}\n\n${text}` : text;
          void Share.share({ message }).catch(() => undefined);
        }}
      >
        {t('shareReceipt')}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: 20, paddingHorizontal: 16 },
  head: { gap: 4 },
  centered: { textAlign: 'center' },
  paid: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stack: { gap: 12 },
  amounts: {
    paddingTop: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
