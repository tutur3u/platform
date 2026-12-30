import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import type { Homework, Lesson } from '../../data/reports';
import { useStrings } from '../../l10n/context';
import { formatWeekday } from '../format';
import { Row, Section, spoken, useLead } from '../rows';
import type { Refresher } from '../state-views';
import { useBrandTheme } from '../theme';
import {
  AttendanceStatusText,
  DoneStatus,
  doneKey,
  homeworkCount,
  markOf,
} from './parts';

/** One lesson: what was taught, the teacher's words and the homework. */
export function LessonScreen(props: {
  /** Named where no report above it does. */
  className?: string | null;
  lesson: Lesson;
  onHomework: (homework: Homework) => void;
  refresher: Refresher;
}) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const { lesson } = props;
  const { homework, homeworkCompleted } = lesson;
  const count = homeworkCount(homework);
  return (
    <ScrollView
      testID="lessonScreen"
      contentContainerStyle={styles.page}
      refreshControl={props.refresher}
    >
      <View style={styles.heading}>
        <Text
          variant="titleLarge"
          accessibilityRole="header"
          style={{ color: colors.primary }}
        >
          {lesson.title ?? t('lesson')}
        </Text>
        <View style={styles.line}>
          <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant }}>
            {[props.className, formatWeekday(lesson.date, language)]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {lesson.status ? (
            <AttendanceStatusText status={lesson.status} />
          ) : null}
        </View>
      </View>
      <Section title={t('lessonSummary')}>
        <Written text={lesson.summary} empty={t('noSummary')} />
      </Section>
      <Section title={t('lessonFeedback')}>
        <Written text={lesson.feedback} empty={t('noLessonFeedback')} />
      </Section>
      <Section
        title={t('homework')}
        value={count ? t('homeworkDone', count) : undefined}
        rows={homework.length > 0}
      >
        {homework.length > 0 ? (
          homework.map((item, index) => (
            <HomeworkRow
              key={index}
              testID={`homework-${index}`}
              homework={item}
              onPress={() => props.onHomework(item)}
            />
          ))
        ) : homeworkCompleted === null ? (
          <Written text={null} empty={t('noHomework')} />
        ) : (
          <DoneStatus completed={homeworkCompleted} />
        )}
      </Section>
    </ScrollView>
  );
}

function Written({ text, empty }: { text: string | null; empty: string }) {
  const { colors } = useBrandTheme();
  return text ? (
    <Text variant="bodyLarge">{text}</Text>
  ) : (
    <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant }}>
      {empty}
    </Text>
  );
}

function HomeworkRow(props: {
  testID: string;
  homework: Homework;
  onPress: () => void;
}) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const lead = useLead();
  const { homework } = props;
  const mark = markOf(homework);
  return (
    <Row
      testID={props.testID}
      label={spoken(
        homework.title,
        t(doneKey(homework.completed)),
        mark && `${t('mark')}: ${mark}`
      )}
      onPress={props.onPress}
    >
      <View style={styles.line}>
        <View style={[lead, styles.item]}>
          <Text variant="bodyLarge">{homework.title}</Text>
          <DoneStatus completed={homework.completed} />
        </View>
        {mark ? (
          <Text
            variant="titleMedium"
            style={[styles.mark, { color: colors.primary }]}
          >
            {mark}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

/** One homework item in full. */
export function HomeworkScreen(props: {
  homework: Homework;
  lesson: Lesson;
  refresher: Refresher;
}) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const { homework, lesson } = props;
  const mark = markOf(homework);
  return (
    <ScrollView
      testID="homeworkScreen"
      contentContainerStyle={styles.page}
      refreshControl={props.refresher}
    >
      <View style={styles.heading}>
        <Text
          variant="titleLarge"
          accessibilityRole="header"
          style={{ color: colors.primary }}
        >
          {homework.title}
        </Text>
        <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant }}>
          {[lesson.title, formatWeekday(lesson.date, language)]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <DoneStatus completed={homework.completed} />
      </View>
      {/* An item without a highest mark is never marked. */}
      {mark || homework.maxScore ? (
        <Section title={t('mark')}>
          {mark ? (
            <Text
              variant="headlineSmall"
              style={[styles.mark, { color: colors.primary }]}
            >
              {mark}
            </Text>
          ) : (
            <Written text={null} empty={t('notMarked')} />
          )}
        </Section>
      ) : null}
      {homework.description ? (
        <Section title={t('homeworkInstructions')}>
          <Text variant="bodyLarge">{homework.description}</Text>
        </Section>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: 20, paddingBottom: 32, gap: 28 },
  heading: { gap: 6, paddingHorizontal: 16 },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 16,
    rowGap: 4,
  },
  item: { gap: 4 },
  mark: { fontVariant: ['tabular-nums'] },
});
