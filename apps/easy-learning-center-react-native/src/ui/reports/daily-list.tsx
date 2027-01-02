import { FlatList, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { handInStatus } from '../../data/hand-in';
import type { DailyReport } from '../../data/reports';
import { useStrings } from '../../l10n/context';
import { formatListDay } from '../format';
import { Row, spoken, useLead } from '../rows';
import type { Refresher } from '../state-views';
import { useBrandTheme } from '../theme';
import { DoneStatus, HandInStatusText } from './parts';

type Open = (report: DailyReport) => void;

/** One line for each class day, newest first. */
export function DailyList(props: {
  reports: DailyReport[];
  onOpen: Open;
  refresher: Refresher;
}) {
  return (
    <FlatList
      testID="dailyList"
      data={props.reports}
      keyExtractor={({ id }) => id}
      renderItem={({ item }) => (
        <DailyRow report={item} onOpen={props.onOpen} />
      )}
      refreshControl={props.refresher}
    />
  );
}

function DailyRow({ report, onOpen }: { report: DailyReport; onOpen: Open }) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const lead = useLead();
  const { className, lesson } = report;
  const { homeworkCompleted: completed } = lesson;
  // Once the teacher has checked it, the result says more.
  const handIn = completed === null && report.more?.handIn ? report.more : null;
  const day = formatListDay(lesson.date, language);
  const done = handIn
    ? t(handInStatus(handIn))
    : completed === null
      ? null
      : t(completed ? 'homeworkIsDone' : 'homeworkIsNotDone');
  const detail = [className, lesson.title].filter(Boolean).join(' · ');
  return (
    <Row
      testID={`daily-${report.id}`}
      label={spoken(day, className, lesson.title, done)}
      onPress={() => onOpen(report)}
    >
      <View style={styles.line}>
        <View style={lead}>
          <Text variant="titleMedium" style={{ color: colors.primary }}>
            {day}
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
        {handIn ? (
          <HandInStatusText work={handIn} />
        ) : done ? (
          <DoneStatus completed={completed} label={done} />
        ) : null}
      </View>
    </Row>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
    rowGap: 4,
  },
});
