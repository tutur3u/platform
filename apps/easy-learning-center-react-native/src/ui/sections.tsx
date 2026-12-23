import type { ReactNode } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import {
  type ChildDetail,
  type Invoice,
  invoiceStatus,
  type LearningResult,
} from '../data/models';
import { useStrings } from '../l10n/context';
import type { StringKey } from '../l10n/strings';
import { formatDate, formatMoney } from './format';
import type { IconName } from './icon';
import { MessageView, type Refresher } from './state-views';

type LearningSection = 'results' | 'grades' | 'feedback';
export type Section = LearningSection | 'invoices';

export const sections: { key: Section; icon: IconName; empty: StringKey }[] = [
  { key: 'results', icon: 'task-alt', empty: 'noResults' },
  { key: 'grades', icon: 'star-outline', empty: 'noGrades' },
  { key: 'feedback', icon: 'forum', empty: 'noFeedback' },
  { key: 'invoices', icon: 'receipt-long', empty: 'noInvoices' },
];

const learningField = {
  results: 'result',
  grades: 'grade',
  feedback: 'feedback',
} as const;

/**
 * One tab of the selected child's detail. All text is rendered as plain text
 * with no links.
 */
export function SectionList(props: {
  section: Section;
  detail: ChildDetail;
  refresher: Refresher;
}) {
  const { t } = useStrings();
  const { section, detail, refresher } = props;
  const meta = sections.find(({ key }) => key === section);
  const cards: { id: string; card: ReactNode }[] =
    section === 'invoices'
      ? detail.invoices.map((invoice) => ({
          id: invoice.id,
          card: <InvoiceCard invoice={invoice} />,
        }))
      : detail.results
          .filter((result) => result[learningField[section]] !== null)
          .map((result) => ({
            id: result.id,
            card: <ResultCard result={result} section={section} />,
          }));
  const incomplete = section === 'invoices' && detail.invoicesIncomplete;
  if (cards.length === 0) {
    return incomplete ? (
      <MessageView
        icon="info-outline"
        title={t('invoicesIncomplete')}
        body={t('checkInvoices')}
        refresher={refresher}
      />
    ) : (
      <MessageView
        icon={meta?.icon ?? 'task-alt'}
        title={t(meta?.empty ?? 'noResults')}
        refresher={refresher}
      />
    );
  }
  return (
    <FlatList
      key={`${detail.child.id}-${section}`}
      data={cards}
      keyExtractor={({ id }) => id}
      renderItem={({ item }) => <>{item.card}</>}
      contentContainerStyle={styles.list}
      refreshControl={refresher}
      ListHeaderComponent={
        incomplete ? (
          <Text accessibilityLiveRegion="polite">
            {`${t('invoicesIncomplete')} ${t('checkInvoices')}`}
          </Text>
        ) : null
      }
    />
  );
}

function Card({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.elevation.level1 }]}>
      {children}
    </View>
  );
}

function Published({ date }: { date: Date }) {
  const { t, language } = useStrings();
  return (
    <Text variant="bodySmall" style={styles.gap}>
      {t('published', { date: formatDate(date, language) })}
    </Text>
  );
}

function ResultCard({
  result,
  section,
}: {
  result: LearningResult;
  section: LearningSection;
}) {
  const { t } = useStrings();
  const { colors } = useTheme();
  const field = learningField[section];
  const value = result[field] ?? '';
  const grade = section === 'grades';
  return (
    <Card>
      <Text variant="titleMedium">{result.title}</Text>
      <Published date={result.publishedAt} />
      <Text
        variant={grade ? 'headlineSmall' : 'bodyLarge'}
        accessibilityLabel={`${t(field)}\n${value}`}
        style={[styles.value, grade && { color: colors.primary }]}
      >
        {value}
      </Text>
    </Card>
  );
}

function InvoiceCard({ invoice }: { invoice: Invoice }) {
  const { t, language } = useStrings();
  const { colors } = useTheme();
  const status = invoiceStatus(invoice);
  const color = {
    paid: colors.primary,
    partial: colors.tertiary,
    unpaid: colors.error,
  }[status];
  const amount = formatMoney(invoice.amount, invoice.currency, language);
  const paid = formatMoney(invoice.paidAmount, invoice.currency, language);
  return (
    <Card>
      <View style={styles.amount}>
        <Text variant="titleLarge">{amount}</Text>
        <View style={[styles.chip, { borderColor: color }]}>
          <Text variant="labelLarge" style={{ color }}>
            {t(status)}
          </Text>
        </View>
      </View>
      <Text variant="bodyMedium" style={styles.gap}>
        {t('paidOf', { paid, amount })}
      </Text>
      <Published date={invoice.publishedAt} />
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, gap: 12 },
  card: {
    padding: 16,
    borderRadius: 12,
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.3)',
  },
  gap: { marginTop: 4 },
  value: { marginTop: 12 },
  amount: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
});
