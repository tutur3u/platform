import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, Text } from 'react-native-paper';
import type { Attendance, Day, Lesson } from '../../data/reports';
import { useStrings } from '../../l10n/context';
import { formatShortDay, isWholeMonth, weekdayLetters } from '../format';
import { Section, spoken, Status } from '../rows';
import { useBrandTheme } from '../theme';
import { attendanceLook, attendanceOrder, useAttendanceColors } from './parts';

type Open = (lesson: Lesson) => void;

export const attendanceTotal = (a: Attendance) => a.present + a.late + a.absent;

/** Attendance counts over the month's calendar, whose class days open. */
export function AttendanceSection(props: {
  attendance: Attendance | null;
  lessons: readonly Lesson[];
  periodStart: Day;
  periodEnd: Day;
  onLesson: Open;
}) {
  const { t } = useStrings();
  const palette = useAttendanceColors();
  const { attendance, lessons, periodStart, periodEnd } = props;
  const total = attendance ? attendanceTotal(attendance) : 0;
  const calendar = lessons.length > 0 && isWholeMonth(periodStart, periodEnd);
  if (total === 0 && !calendar) return null;
  return (
    <Section
      title={t('attendance')}
      value={
        attendance && total > 0
          ? t('attendedOf', {
              attended: `${attendance.present + attendance.late}`,
              total: `${total}`,
            })
          : undefined
      }
    >
      {attendance && total > 0 ? (
        <View style={styles.legend}>
          {attendanceOrder.map((status) => {
            const { icon, key } = attendanceLook[status];
            return (
              <Status
                key={status}
                icon={icon}
                label={`${t(key)}: ${attendance[key]}`}
                color={palette[status]}
              />
            );
          })}
        </View>
      ) : null}
      {calendar ? (
        <Calendar
          month={periodStart}
          lessons={lessons}
          onLesson={props.onLesson}
        />
      ) : null}
    </Section>
  );
}

/** The month from Monday, as Vietnamese school calendars run. */
function weeksOf(month: Day): (Day | null)[][] {
  const [year = 0, number = 1] = month.split('-').map(Number);
  const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(year, number - 1, 1)).getUTCDay() + 6) % 7;
  const cells = [
    ...Array<null>(lead).fill(null),
    ...Array.from(
      { length },
      (_, index) =>
        `${month.slice(0, 8)}${String(index + 1).padStart(2, '0')}` as Day
    ),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, index) =>
    cells.slice(index * 7, index * 7 + 7)
  );
}

function Calendar(props: {
  month: Day;
  lessons: readonly Lesson[];
  onLesson: Open;
}) {
  const { language } = useStrings();
  const { colors } = useBrandTheme();
  return (
    <View testID="lessonCalendar" style={styles.calendar}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.week}
      >
        {weekdayLetters(language).map((letter, index) => (
          <Text
            key={index}
            variant="labelSmall"
            maxFontSizeMultiplier={1.3}
            style={[styles.weekday, { color: colors.onSurfaceVariant }]}
          >
            {letter}
          </Text>
        ))}
      </View>
      {weeksOf(props.month).map((week, index) => (
        <View key={index} style={styles.week}>
          {week.map((day, column) => {
            const lessons = props.lessons.filter(({ date }) => date === day);
            return lessons[0] ? (
              <LessonDay
                key={column}
                lessons={lessons}
                onLesson={props.onLesson}
              />
            ) : (
              <View
                key={column}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={styles.day}
              >
                <Text
                  variant="bodyMedium"
                  maxFontSizeMultiplier={1.3}
                  style={{ color: colors.onSurfaceVariant }}
                >
                  {day ? Number(day.slice(8)) : ''}
                </Text>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

/** A class day. With two classes it shows the worse attendance and opens it. */
function LessonDay(props: { lessons: Lesson[]; onLesson: Open }) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const palette = useAttendanceColors();
  const rank = ({ status }: Lesson) =>
    status ? attendanceOrder.indexOf(status) : -1;
  const lesson = props.lessons.reduce((worst, other) =>
    rank(other) > rank(worst) ? other : worst
  );
  const { date, status } = lesson;
  return (
    <Pressable
      testID={`day-${date}`}
      accessibilityRole="button"
      accessibilityLabel={spoken(
        formatShortDay(date, language),
        status && t(attendanceLook[status].key),
        lesson.title ?? t('lesson')
      )}
      onPress={() => props.onLesson(lesson)}
      android_ripple={{ color: colors.outlineVariant }}
      style={({ pressed }) => [
        styles.day,
        pressed && { backgroundColor: colors.surfaceVariant },
      ]}
    >
      <Text
        variant="titleSmall"
        maxFontSizeMultiplier={1.3}
        style={{ color: colors.primary }}
      >
        {Number(date.slice(8))}
      </Text>
      <Icon
        source={status ? attendanceLook[status].icon : 'circle'}
        size={status ? 16 : 8}
        color={status ? palette[status] : colors.onSurfaceVariant}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 16,
    rowGap: 4,
  },
  calendar: { marginTop: 12 },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', marginBottom: 4 },
  day: { flex: 1, alignItems: 'center', minHeight: 44, paddingTop: 2 },
});
