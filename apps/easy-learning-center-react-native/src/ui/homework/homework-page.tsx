import { useSyncExternalStore } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import type { ClassDay } from '../../data/class-day';
import { handInStatus, isEmpty, type Missing } from '../../data/hand-in';
import type { Homework, Lesson } from '../../data/reports';
import { useStrings } from '../../l10n/context';
import type { Translate } from '../../l10n/strings';
import type { HomeworkWork } from '../../state/homework-work';
import type { OpenedDay } from '../../state/parent-controller';
import { formatDeadline, formatMoment, formatWeekday } from '../format';
import { Blocks } from '../messages/message-screen';
import { DoneStatus, HandInStatusText, markOf } from '../reports/parts';
import { Section } from '../rows';
import { ErrorView, SkeletonList, useRefresher } from '../state-views';
import { useBrandTheme } from '../theme';
import { QuestionAnswer } from './question-answer';

/** All homework of one class day: the teacher's words, then the child's work. */
export function HomeworkPage(props: {
  lesson: Lesson;
  opened: OpenedDay | null;
  onReload: () => Promise<void>;
  onSignOut: () => void;
}) {
  const { language } = useStrings();
  const { colors } = useBrandTheme();
  const { lesson, onReload, opened } = props;
  const refresher = useRefresher(onReload);
  if (opened?.status === 'failed') {
    return (
      <ErrorView
        failure={opened.failure}
        onRetry={() => void onReload()}
        onSignOut={props.onSignOut}
        refresher={refresher}
      />
    );
  }
  if (opened?.status !== 'ready') return <SkeletonList refresher={refresher} />;
  const { day, work } = opened;
  return (
    <ScrollView
      testID="homeworkPage"
      contentContainerStyle={styles.page}
      refreshControl={refresher}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.heading}>
        <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant }}>
          {[lesson.title, formatWeekday(lesson.date, language)]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {work ? <Standing day={day} work={work} /> : null}
      </View>
      <Given day={day} lesson={lesson} />
      {work ? (
        <Work key={day.version} day={day} work={work} onReload={onReload} />
      ) : null}
    </ScrollView>
  );
}

const useWork = (work: HomeworkWork) =>
  useSyncExternalStore(work.subscribe, work.getSnapshot);

/** When it is due and whether it was handed in. */
function Standing({ day, work }: { day: ClassDay; work: HomeworkWork }) {
  const { t, language } = useStrings();
  const { submittedAt } = useWork(work);
  const { deadline } = day;
  return (
    <>
      {deadline ? (
        <Text variant="titleMedium">
          {t('deadline', { time: formatDeadline(deadline, language) })}
        </Text>
      ) : null}
      <HandInTime deadline={deadline} submittedAt={submittedAt} />
    </>
  );
}

function HandInTime(standing: {
  deadline: ClassDay['deadline'];
  submittedAt: Date | null;
}) {
  const { t, language } = useStrings();
  const { submittedAt } = standing;
  return (
    <HandInStatusText
      work={standing}
      label={
        submittedAt
          ? t(
              handInStatus(standing) === 'handedInLate'
                ? 'handedInLateAt'
                : 'handedInAt',
              { time: formatMoment(submittedAt, language) }
            )
          : undefined
      }
    />
  );
}

/** The checked result of a question; the lesson lists them by title only. */
function resultOf(day: ClassDay, index: number, lesson: Lesson) {
  const title = day.homework[index]?.title;
  const rank = day.homework
    .slice(0, index)
    .filter((question) => question.title === title).length;
  return lesson.homework.filter((item) => item.title === title)[rank];
}

function Given({ day, lesson }: { day: ClassDay; lesson: Lesson }) {
  const { t } = useStrings();
  return (
    <>
      {day.note.length > 0 ? (
        <Section title={t('teacherNote')}>
          <View style={styles.blocks}>
            <Blocks blocks={day.note} />
          </View>
        </Section>
      ) : null}
      <Section title={t('questions')}>
        <View style={styles.questions}>
          {day.homework.map((question, index) => (
            <View key={question.id} style={styles.blocks}>
              <Text variant="titleMedium">
                {`${index + 1}. ${question.title}`}
              </Text>
              <Blocks blocks={question.blocks} />
              <Result homework={resultOf(day, index, lesson)} />
            </View>
          ))}
        </View>
      </Section>
    </>
  );
}

/** Nothing until the teacher has checked it. */
function Result({ homework }: { homework: Homework | undefined }) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  if (!homework || homework.completed === null) return null;
  const mark = markOf(homework);
  return (
    <View style={styles.line}>
      <DoneStatus completed={homework.completed} />
      {mark ? (
        <Text
          variant="titleMedium"
          style={[styles.mark, { color: colors.primary }]}
        >
          {`${t('mark')}: ${mark}`}
        </Text>
      ) : null}
    </View>
  );
}

const missingKeys = {
  image: 'missingImage',
  video: 'missingVideo',
  audio: 'missingAudio',
  pdf: 'missingPdf',
  text: 'missingText',
} as const;
const listMissing = (missing: Missing[], t: Translate) =>
  missing
    .map(({ count, number, part }) =>
      t(missingKeys[part], { count: `${count}`, number: `${number}` })
    )
    .join(', ');

function Work(props: {
  day: ClassDay;
  work: HomeworkWork;
  onReload: () => Promise<void>;
}) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const { day, work } = props;
  const state = useWork(work);
  const { answers, edited, failure, handingIn, sending, submittedAt } = state;
  const { missing } = work;
  const muted = { color: colors.onSurfaceVariant };
  const upToDate = submittedAt !== null && !edited;
  return (
    <Section title={t('handIn')}>
      <View style={styles.questions}>
        {day.homework.map((question, index) => (
          <QuestionAnswer
            key={question.id}
            number={index + 1}
            question={question}
            state={state}
            work={work}
          />
        ))}
        <View style={styles.end}>
          {failure === 'changed' ? (
            <>
              <Text role="alert" style={{ color: colors.error }}>
                {t('homeworkChanged')}
              </Text>
              <Button
                testID="loadAgain"
                mode="outlined"
                onPress={() => void props.onReload()}
              >
                {t('loadAgain')}
              </Button>
            </>
          ) : (
            <>
              {failure ? (
                <View style={styles.line}>
                  <Text role="alert" style={{ color: colors.error }}>
                    {t('notSaved')}
                  </Text>
                  <Button
                    testID="saveAgain"
                    compact
                    onPress={() => void work.flush()}
                  >
                    {t('retry')}
                  </Button>
                </View>
              ) : null}
              {upToDate ? (
                // The button was here: its place says that it worked.
                <View testID="handedIn" accessibilityLiveRegion="polite">
                  <HandInTime
                    deadline={day.deadline}
                    submittedAt={submittedAt}
                  />
                </View>
              ) : (
                <>
                  <Text testID="handInHint" variant="bodyMedium" style={muted}>
                    {[
                      submittedAt && t('handedInEdited'),
                      missing.length > 0
                        ? t('stillMissing', { list: listMissing(missing, t) })
                        : sending.length > 0 && t('waitForFiles'),
                      !submittedAt && !failure && t('savedAlong'),
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  </Text>
                  <Button
                    testID="handIn"
                    mode="contained"
                    loading={handingIn}
                    disabled={
                      handingIn ||
                      sending.length > 0 ||
                      missing.length > 0 ||
                      isEmpty(answers)
                    }
                    onPress={() => void work.handIn()}
                  >
                    {t(
                      handingIn
                        ? 'handingIn'
                        : submittedAt
                          ? 'handInAgain'
                          : 'handIn'
                    )}
                  </Button>
                </>
              )}
            </>
          )}
        </View>
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: 20, paddingBottom: 48, gap: 28 },
  heading: { gap: 6, paddingHorizontal: 16 },
  blocks: { gap: 8 },
  questions: { gap: 28 },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 16,
    rowGap: 4,
  },
  end: { gap: 12 },
  mark: { fontVariant: ['tabular-nums'] },
});
