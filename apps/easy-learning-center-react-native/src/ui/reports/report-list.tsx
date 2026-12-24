import { FlatList, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { type ReportSummary, scoreHistory } from '../../data/reports';
import { useStrings } from '../../l10n/context';
import { formatPeriod } from '../format';
import { Row, spoken, useLead } from '../rows';
import type { Refresher } from '../state-views';
import { useBrandTheme } from '../theme';
import { attendanceTotal } from './attendance';

type Open = (report: ReportSummary) => void;

/** Published reports, newest first. The newest one is shown in full. */
export function ReportList(props: {
  reports: ReportSummary[];
  onOpen: Open;
  refresher: Refresher;
}) {
  const [latest, ...earlier] = props.reports;
  if (!latest) return null;
  return (
    <FlatList
      data={earlier}
      keyExtractor={({ id }) => id}
      renderItem={({ item }) => (
        <ReportRow report={item} onOpen={props.onOpen} />
      )}
      refreshControl={props.refresher}
      ListHeaderComponent={
        <>
          <ReportRow report={latest} onOpen={props.onOpen} latest />
          <Trend reports={props.reports} latest={latest} />
        </>
      }
    />
  );
}

function useReportLabels(report: ReportSummary) {
  const { t, language } = useStrings();
  const { attendance } = report;
  const total = attendance ? attendanceTotal(attendance) : 0;
  return {
    period: formatPeriod(report.periodStart, report.periodEnd, language),
    attended:
      attendance && total > 0
        ? t('attendedOf', {
            attended: `${attendance.present + attendance.late}`,
            total: `${total}`,
          })
        : null,
    score: report.score && `${t('overallScore')}: ${report.score}`,
  };
}

function ReportRow(props: {
  report: ReportSummary;
  onOpen: Open;
  /** The newest report is larger and shows how its summary starts. */
  latest?: boolean;
}) {
  const lead = useLead();
  const { colors } = useBrandTheme();
  const { report, onOpen, latest = false } = props;
  const { period, attended, score } = useReportLabels(report);
  const detail = [report.className, attended].filter(Boolean).join(' · ');
  const summary = latest ? report.summary : null;
  return (
    <Row
      testID={`report-${report.id}`}
      label={spoken(period, report.className, score, attended, summary)}
      onPress={() => onOpen(report)}
    >
      <View style={styles.stack}>
        <View style={styles.line}>
          <View style={lead}>
            <Text
              variant={latest ? 'titleLarge' : 'titleMedium'}
              style={{ color: colors.primary }}
            >
              {period}
            </Text>
            {detail ? (
              <Text
                variant="bodyMedium"
                style={{ color: colors.onSurfaceVariant }}
              >
                {detail}
              </Text>
            ) : null}
          </View>
          {report.score ? (
            <Text
              variant={latest ? 'headlineMedium' : 'titleLarge'}
              style={[styles.score, { color: colors.primary }]}
            >
              {report.score}
            </Text>
          ) : null}
        </View>
        {summary ? (
          <Text variant="bodyLarge" numberOfLines={3}>
            {summary}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

const SHOWN = 6;
const BAR = 72;

/** Overall scores of the newest report's class, once there are two to compare. */
function Trend(props: { reports: ReportSummary[]; latest: ReportSummary }) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const history = scoreHistory(props.reports, props.latest).slice(-SHOWN);
  const top = Math.max(...history.map(({ score }) => score));
  if (history.length < 2 || top <= 0) return null;
  const month = ({ report }: (typeof history)[number]) =>
    formatPeriod(report.periodStart, report.periodEnd, language, 'short');
  return (
    <View
      testID="scoreTrend"
      accessible
      accessibilityLabel={`${t('scoreTrend')}. ${history
        .map((entry) => `${month(entry)}: ${entry.report.score}`)
        .join(', ')}`}
      style={[styles.trend, { borderBottomColor: colors.outlineVariant }]}
    >
      <Text variant="titleSmall" style={{ color: colors.primary }}>
        {t('scoreTrend')}
      </Text>
      <View style={styles.bars}>
        {history.map((entry, index) => {
          const current = index === history.length - 1;
          return (
            <View key={entry.report.id} style={styles.column}>
              <Text
                variant="labelLarge"
                maxFontSizeMultiplier={1.3}
                style={styles.score}
              >
                {entry.report.score}
              </Text>
              <View
                style={[
                  styles.bar,
                  {
                    // From zero, so heights compare fairly.
                    height: Math.max(4, (entry.score / top) * BAR),
                    backgroundColor: current ? colors.primary : colors.chart,
                  },
                ]}
              />
              <Text
                variant="labelSmall"
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
                style={{ color: colors.onSurfaceVariant }}
              >
                {month(entry)}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
  },
  score: { fontVariant: ['tabular-nums'] },
  trend: {
    gap: 12,
    padding: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  column: { flex: 1, alignItems: 'center', gap: 4 },
  bar: { width: '100%', maxWidth: 40 },
});
