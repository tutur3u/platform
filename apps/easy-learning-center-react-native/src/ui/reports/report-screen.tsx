import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import {
  type Homework,
  type Lesson,
  type Mark,
  type Report,
  type ReportSummary,
  scoreChange,
} from '../../data/reports';
import { useStrings } from '../../l10n/context';
import type { OpenedReport } from '../../state/parent-controller';
import { formatDate, formatPeriod, formatShortDay } from '../format';
import { Row, Section, spoken, useLead } from '../rows';
import {
  ErrorView,
  MessageView,
  type Refresher,
  SkeletonList,
} from '../state-views';
import { useBrandTheme } from '../theme';
import { AttendanceSection, attendanceTotal } from './attendance';
import { HomeworkScreen, LessonScreen } from './lesson-screen';
import { attendanceLook, AttendanceStatusText, homeworkCount } from './parts';

/** One monthly report. All text is rendered as plain text with no links. */
export function ReportScreen(props: {
  opened: OpenedReport;
  reports: ReportSummary[];
  onLesson: (lesson: Lesson) => void;
  onHomework: (homework: Homework) => void;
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
        title={t('reportGone')}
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
  const { report, place } = opened;
  if (!report) return <SkeletonList refresher={refresher} />;
  return (
    <>
      {/* Stays mounted under a lesson, so Back returns to the same scroll. */}
      <View style={place ? styles.hidden : styles.fill}>
        <ScrollView
          testID="reportScreen"
          contentContainerStyle={styles.page}
          refreshControl={refresher}
        >
          <Heading report={report} reports={props.reports} />
          {report.summary ? (
            <Section title={t('overview')}>
              <Text variant="bodyLarge">{report.summary}</Text>
            </Section>
          ) : null}
          {report.feedback ? (
            <Section title={t('teacherComment')}>
              <Text variant="bodyLarge">{report.feedback}</Text>
            </Section>
          ) : null}
          <Records report={report} onLesson={props.onLesson} />
        </ScrollView>
      </View>
      {place ? (
        <View style={place.homework ? styles.hidden : styles.fill}>
          <LessonScreen
            lesson={place.lesson}
            onHomework={props.onHomework}
            refresher={refresher}
          />
        </View>
      ) : null}
      {place?.homework ? (
        <HomeworkScreen
          homework={place.homework}
          lesson={place.lesson}
          refresher={refresher}
        />
      ) : null}
    </>
  );
}

function Heading(props: { report: Report; reports: ReportSummary[] }) {
  const { t, language } = useStrings();
  const lead = useLead();
  const { colors } = useBrandTheme();
  const { report } = props;
  const change = scoreChange(props.reports, report);
  const muted = { color: colors.onSurfaceVariant };
  return (
    <View style={styles.heading}>
      <View style={[lead, styles.stack]}>
        <Text
          variant="titleLarge"
          accessibilityRole="header"
          style={{ color: colors.primary }}
        >
          {report.title}
        </Text>
        <Text variant="bodyMedium" style={muted}>
          {[
            report.className,
            t('published', { date: formatDate(report.publishedAt, language) }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>
      {report.score ? (
        <View accessible style={styles.score}>
          <Text
            variant="headlineMedium"
            style={[styles.number, { color: colors.primary }]}
          >
            {report.score}
          </Text>
          <Text variant="bodySmall" style={muted}>
            {t('overallScore')}
          </Text>
          {change ? (
            <Text variant="bodySmall" style={[styles.change, muted]}>
              {t(
                change.by > 0
                  ? 'scoreUp'
                  : change.by < 0
                    ? 'scoreDown'
                    : 'scoreSame',
                {
                  by: `${Math.abs(change.by)}`,
                  month: formatPeriod(
                    change.from.periodStart,
                    change.from.periodEnd,
                    language,
                    'inline'
                  ),
                }
              )}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Records(props: {
  report: Report;
  onLesson: (lesson: Lesson) => void;
}) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const { report, onLesson } = props;
  const { records, attendance } = report;
  const empty =
    !records ||
    ((!attendance || attendanceTotal(attendance) === 0) &&
      records.lessons.length === 0 &&
      !records.marks?.length);
  if (empty) {
    return (
      <Text
        variant="bodyMedium"
        style={[styles.note, { color: colors.onSurfaceVariant }]}
      >
        {t('noRecords')}
      </Text>
    );
  }
  return (
    <>
      <AttendanceSection
        attendance={attendance}
        lessons={records.lessons}
        periodStart={report.periodStart}
        periodEnd={report.periodEnd}
        onLesson={onLesson}
      />
      {records.lessons.length > 0 ? (
        <Section title={t('lessons')} rows>
          {records.lessons.map((lesson, index) => (
            <LessonRow
              key={index}
              testID={`lesson-${index}`}
              lesson={lesson}
              onPress={() => onLesson(lesson)}
            />
          ))}
        </Section>
      ) : null}
      {records.marks?.length ? (
        <Section title={t('marks')} rows>
          {records.marks.map((mark, index) => (
            <MarkRow key={index} mark={mark} />
          ))}
        </Section>
      ) : null}
    </>
  );
}

function LessonRow(props: {
  testID: string;
  lesson: Lesson;
  onPress: () => void;
}) {
  const { t, language } = useStrings();
  const lead = useLead();
  const { colors } = useBrandTheme();
  const { lesson } = props;
  const { status } = lesson;
  const title = lesson.title ?? t('lesson');
  const day = formatShortDay(lesson.date, language);
  const count = homeworkCount(lesson.homework);
  const homework =
    count && `${t('homework')}: ${t('homeworkDone', count).toLowerCase()}`;
  const muted = { color: colors.onSurfaceVariant };
  return (
    <Row
      testID={props.testID}
      label={spoken(
        day,
        status && t(attendanceLook[status].key),
        title,
        homework
      )}
      onPress={props.onPress}
    >
      <View style={styles.stack}>
        <View style={styles.line}>
          <Text variant="bodySmall" style={[lead, muted]}>
            {day}
          </Text>
          {status ? <AttendanceStatusText status={status} /> : null}
        </View>
        <Text variant="bodyLarge">{title}</Text>
        {homework ? (
          <Text variant="bodySmall" style={muted}>
            {homework}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

function MarkRow({ mark }: { mark: Mark }) {
  const { t, language } = useStrings();
  const lead = useLead();
  const { colors } = useBrandTheme();
  const date = formatShortDay(mark.date, language);
  const day = mark.kind === 'test' ? `${t('test')} · ${date}` : date;
  // A unit such as "/10" belongs to the number; a word does not.
  const unit = mark.unit && (/^[/%]/.test(mark.unit) ? '' : ' ') + mark.unit;
  return (
    <Row
      label={spoken(
        mark.name,
        day,
        `${mark.value}${unit ?? ''}`,
        mark.feedback
      )}
    >
      <View style={styles.stack}>
        <View style={styles.line}>
          <View style={lead}>
            <Text variant="bodyLarge">{mark.name}</Text>
            <Text
              variant="bodySmall"
              style={{ color: colors.onSurfaceVariant }}
            >
              {day}
            </Text>
          </View>
          <Text
            variant="titleLarge"
            style={[styles.number, { color: colors.primary }]}
          >
            {mark.value}
            {unit ? <Text variant="bodyMedium">{unit}</Text> : null}
          </Text>
        </View>
        {mark.feedback ? (
          <Text variant="bodyMedium">{mark.feedback}</Text>
        ) : null}
      </View>
    </Row>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  page: { paddingTop: 20, paddingBottom: 32, gap: 28 },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
    paddingHorizontal: 16,
  },
  score: { alignItems: 'flex-end', marginLeft: 'auto' },
  number: { fontVariant: ['tabular-nums'] },
  change: { maxWidth: 180, textAlign: 'right' },
  note: { paddingHorizontal: 16 },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
  },
  stack: { gap: 4 },
});
