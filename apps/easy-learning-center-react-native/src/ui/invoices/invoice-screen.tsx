import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import { hasReceipt, type InvoiceDetails } from '../../data/invoices';
import { useStrings } from '../../l10n/context';
import type { OpenedInvoice } from '../../state/parent-controller';
import { formatCenterDay, formatMoney, formatMonth } from '../format';
import { Section } from '../rows';
import {
  ErrorView,
  MessageView,
  type Refresher,
  SkeletonList,
} from '../state-views';
import { useBrandTheme } from '../theme';
import { Amounts, Field, InvoiceStatusText } from './parts';
import { Receipt } from './receipt';

/** One invoice, or its receipt. All text is plain text with no links. */
export function InvoiceScreen(props: {
  opened: OpenedInvoice;
  childName: string;
  demo: boolean;
  onReceipt: () => void;
  onRetry: () => void;
  onSignOut: () => void;
  refresher: Refresher;
}) {
  const { t } = useStrings();
  const { opened, refresher } = props;
  if (opened.status === 'failed') {
    return opened.failure === 'notFound' ? (
      <MessageView
        icon="info-outline"
        title={t('invoiceGone')}
        refresher={refresher}
      />
    ) : (
      <ErrorView
        failure={opened.failure}
        onRetry={props.onRetry}
        onSignOut={props.onSignOut}
        refresher={refresher}
      />
    );
  }
  if (!opened.details) return <SkeletonList refresher={refresher} />;
  return (
    <ScrollView
      // A new view, so the receipt starts at its top.
      key={opened.receipt ? 'receipt' : 'invoice'}
      testID={opened.receipt ? 'receiptScreen' : 'invoiceScreen'}
      contentContainerStyle={styles.page}
      refreshControl={refresher}
    >
      {opened.receipt ? (
        <Receipt
          invoice={opened.details}
          childName={props.childName}
          demo={props.demo}
        />
      ) : (
        <Details invoice={opened.details} onReceipt={props.onReceipt} />
      )}
    </ScrollView>
  );
}

function Details(props: { invoice: InvoiceDetails; onReceipt: () => void }) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const { invoice } = props;
  const { classes, months, description } = invoice;
  return (
    <>
      <View style={[styles.stack, styles.margin]}>
        <Text
          variant="headlineMedium"
          numberOfLines={1}
          adjustsFontSizeToFit
          style={{ color: colors.primary }}
        >
          {formatMoney(invoice.amount, invoice.currency, language)}
        </Text>
        <InvoiceStatusText invoice={invoice} />
        {hasReceipt(invoice) ? (
          <Button
            testID="viewReceipt"
            accessibilityLabel={t('viewReceipt')}
            mode="contained"
            icon="receipt-long"
            buttonColor={colors.accent}
            textColor={colors.onAccent}
            onPress={props.onReceipt}
            style={styles.action}
          >
            {t('viewReceipt')}
          </Button>
        ) : null}
      </View>
      {description || classes.length > 0 || months.length > 0 ? (
        <Section title={t('invoiceFor')}>
          <View style={styles.stack}>
            {description ? (
              <Text variant="bodyLarge">{description}</Text>
            ) : null}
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
          </View>
        </Section>
      ) : null}
      <Section title={t('invoiceItems')}>
        <Amounts invoice={invoice} />
      </Section>
      <View
        style={[
          styles.stack,
          styles.margin,
          styles.rule,
          { borderTopColor: colors.outlineVariant },
        ]}
      >
        <Field
          label={t('issued')}
          value={formatCenterDay(invoice.issuedAt, language)}
        />
        {invoice.paidAt ? (
          <Field
            label={t('paidOn')}
            value={formatCenterDay(invoice.paidAt, language)}
          />
        ) : null}
        <Field label={t('reference')} value={invoice.reference} selectable />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: 20, paddingBottom: 32, gap: 28 },
  margin: { marginHorizontal: 16 },
  rule: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 16 },
  stack: { gap: 12 },
  action: { alignSelf: 'stretch', marginTop: 4 },
});
