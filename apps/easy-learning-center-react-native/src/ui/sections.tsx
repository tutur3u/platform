import { FlatList, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import type { ChildDetail, Invoice, LearningResult } from '../data/models';
import { useStrings } from '../l10n/context';
import { formatDate } from './format';
import type { IconName } from './icon';
import { InvoiceRow } from './invoices/invoice-row';
import { Row, spoken, useLead } from './rows';
import { MessageView, type Refresher } from './state-views';
import { useBrandTheme } from './theme';

export type Section = 'reports' | 'grades' | 'invoices' | 'notifications';

export const sections: { key: Section; icon: IconName }[] = [
  { key: 'reports', icon: 'assignment' },
  { key: 'grades', icon: 'star-outline' },
  { key: 'invoices', icon: 'receipt-long' },
  { key: 'notifications', icon: 'notifications-none' },
];

/** Every exam with its mark, the teacher's feedback on it, or both. */
export function GradeList(props: {
  detail: ChildDetail;
  refresher: Refresher;
}) {
  const { t } = useStrings();
  const { detail, refresher } = props;
  const results = detail.results.filter(
    ({ grade, feedback }) => grade !== null || feedback !== null
  );
  if (results.length === 0) {
    return (
      <MessageView
        icon="star-outline"
        title={t('noGrades')}
        refresher={refresher}
      />
    );
  }
  return (
    <FlatList
      key={detail.child.id}
      data={results}
      keyExtractor={({ id }) => id}
      renderItem={({ item }) => <GradeRow result={item} />}
      refreshControl={refresher}
    />
  );
}

/** All text is rendered as plain text with no links. */
function GradeRow({ result }: { result: LearningResult }) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const lead = useLead();
  const { title, grade, feedback } = result;
  const published = t('published', {
    date: formatDate(result.publishedAt, language),
  });
  return (
    <Row label={spoken(title, grade, published, feedback)}>
      <View style={styles.stack}>
        <View style={styles.line}>
          <View style={lead}>
            <Text variant="titleMedium" style={{ color: colors.primary }}>
              {title}
            </Text>
            <Text
              variant="bodySmall"
              style={{ color: colors.onSurfaceVariant }}
            >
              {published}
            </Text>
          </View>
          {grade ? (
            <Text
              variant="titleLarge"
              style={[styles.grade, { color: colors.primary }]}
            >
              {grade}
            </Text>
          ) : null}
        </View>
        {feedback ? <Text variant="bodyLarge">{feedback}</Text> : null}
      </View>
    </Row>
  );
}

export function InvoiceList(props: {
  detail: ChildDetail;
  onInvoice: (invoice: Invoice) => void;
  refresher: Refresher;
}) {
  const { t } = useStrings();
  const { detail, refresher } = props;
  const { invoices, invoicesIncomplete } = detail;
  if (invoices.length === 0) {
    return (
      <MessageView
        icon={invoicesIncomplete ? 'info-outline' : 'receipt-long'}
        title={t(invoicesIncomplete ? 'invoicesIncomplete' : 'noInvoices')}
        body={invoicesIncomplete ? t('checkInvoices') : undefined}
        refresher={refresher}
      />
    );
  }
  return (
    <FlatList
      key={detail.child.id}
      data={invoices}
      keyExtractor={({ id }) => id}
      renderItem={({ item }) => (
        <InvoiceRow invoice={item} onOpen={() => props.onInvoice(item)} />
      )}
      refreshControl={refresher}
      ListHeaderComponent={
        invoicesIncomplete ? (
          <Text accessibilityLiveRegion="polite" style={styles.incomplete}>
            {`${t('invoicesIncomplete')} ${t('checkInvoices')}`}
          </Text>
        ) : null
      }
    />
  );
}

const styles = StyleSheet.create({
  incomplete: { padding: 16 },
  stack: { gap: 8 },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
  },
  grade: { fontVariant: ['tabular-nums'] },
});
