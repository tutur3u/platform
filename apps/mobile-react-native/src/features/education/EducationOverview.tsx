import React from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  EmptyState,
  ListRow,
  Section,
  Text,
  useTheme,
} from '../../ui';
import { AttemptRow, CourseRow } from './EducationRows';
import {
  formatEducationCount,
  type EducationAttemptSummary,
  type EducationCourse,
  type EducationLibraryTab,
  type EducationTab,
} from './types';

export interface EducationOverviewProps {
  locale?: Locale;
  courseCount: number;
  quizCount: number;
  quizSetCount: number;
  flashcardCount: number;
  attemptCount: number;
  courses: readonly EducationCourse[];
  attempts: readonly EducationAttemptSummary[];
  refreshing?: boolean;
  onRefresh?: () => void;
  onTabChange: (tab: EducationTab) => void;
  onLibraryTabChange: (tab: EducationLibraryTab) => void;
  onOpenCourse: (course: EducationCourse) => void;
  onOpenQuizzesPractice?: () => void;
  onOpenFlashcardsStudy?: () => void;
  onSelectAttempt?: (attempt: EducationAttemptSummary) => void;
}

export function EducationOverview({
  locale = 'en',
  courseCount,
  quizCount,
  quizSetCount,
  flashcardCount,
  attemptCount,
  courses,
  attempts,
  refreshing = false,
  onRefresh,
  onTabChange,
  onLibraryTabChange,
  onOpenCourse,
  onOpenQuizzesPractice,
  onOpenFlashcardsStudy,
  onSelectAttempt,
}: EducationOverviewProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const firstCourse = courses[0];
  const moreCourses = courses.slice(1);

  const courseCountText = formatEducationCount(courseCount, locale);
  const quizCountText = formatEducationCount(quizCount, locale);
  const quizSetCountText = formatEducationCount(quizSetCount, locale);
  const flashcardCountText = formatEducationCount(flashcardCount, locale);
  const attemptCountText = formatEducationCount(attemptCount, locale);

  return (
    <ScrollView
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        ) : undefined
      }
      contentContainerStyle={{
        paddingHorizontal: theme.mobile.gutter,
        paddingBottom: theme.space['8'],
        gap: theme.space['4'],
      }}
    >
      <View style={[styles.statGrid, { gap: theme.space['2'] }]}>
        <Card
          onPress={() => onTabChange('courses')}
          accessibilityLabel={`${m.educationCoursesLabel}: ${courseCountText}`}
          style={styles.statCard}
          testID="education-stat-courses"
        >
          <Text variant="heading">{courseCountText}</Text>
          <Text variant="small" tone="muted">
            {m.educationCoursesLabel}
          </Text>
        </Card>
        <Card
          onPress={onOpenQuizzesPractice}
          accessibilityLabel={`${m.educationLibraryQuizzesLabel}: ${quizCountText}`}
          style={styles.statCard}
          testID="education-stat-quizzes"
        >
          <Text variant="heading">{quizCountText}</Text>
          <Text variant="small" tone="muted">
            {m.educationLibraryQuizzesLabel}
          </Text>
        </Card>
        <Card
          onPress={onOpenFlashcardsStudy}
          accessibilityLabel={`${m.educationLibraryFlashcardsLabel}: ${flashcardCountText}`}
          style={styles.statCard}
          testID="education-stat-flashcards"
        >
          <Text variant="heading">{flashcardCountText}</Text>
          <Text variant="small" tone="muted">
            {m.educationLibraryFlashcardsLabel}
          </Text>
        </Card>
        <Card
          onPress={() => onTabChange('attempts')}
          accessibilityLabel={`${m.educationAttemptsLabel}: ${attemptCountText}`}
          style={styles.statCard}
          testID="education-stat-attempts"
        >
          <Text variant="heading">{attemptCountText}</Text>
          <Text variant="small" tone="muted">
            {m.educationAttemptsLabel}
          </Text>
        </Card>
      </View>

      {firstCourse ? (
        <Section title={m.educationContinueLearning} grouped={false}>
          <CourseRow
            course={firstCourse}
            locale={locale}
            modulesTemplate={m.educationCourseModules}
            completionTemplate={m.educationCourseCompletion}
            editLabel={m.commonEdit}
            deleteLabel={m.commonDelete}
            canManage={false}
            onPress={onOpenCourse}
          />
        </Section>
      ) : (
        <EmptyState
          icon="school-outline"
          title={m.educationCoursesLabel}
          description={m.educationEmptyCourses}
        />
      )}

      {moreCourses.length > 0 ? (
        <Section
          title={m.educationOverviewRecentCoursesTitle}
          grouped={false}
          trailing={
            <Button
              label={m.homeSeeAll}
              variant="ghost"
              size="sm"
              onPress={() => onTabChange('courses')}
            />
          }
        >
          {moreCourses.map((course) => (
            <CourseRow
              key={course.id}
              course={course}
              locale={locale}
              modulesTemplate={m.educationCourseModules}
              completionTemplate={m.educationCourseCompletion}
              editLabel={m.commonEdit}
              deleteLabel={m.commonDelete}
              canManage={false}
              onPress={onOpenCourse}
            />
          ))}
        </Section>
      ) : null}

      <Section title={m.educationPracticeTitle}>
        <ListRow
          title={m.educationLibraryQuizzesLabel}
          subtitle={quizCount === 0 ? m.educationEmptyQuizzes : undefined}
          leadingIcon="checkbox-outline"
          leadingTone="blue"
          value={quizCountText}
          showChevron
          divider
          onPress={onOpenQuizzesPractice}
          testID="education-practice-quizzes"
        />
        <ListRow
          title={m.educationLibraryQuizSetsLabel}
          subtitle={quizSetCount === 0 ? m.educationEmptyQuizSets : undefined}
          leadingIcon="layers-outline"
          leadingTone="purple"
          value={quizSetCountText}
          showChevron
          divider
          onPress={() => {
            onLibraryTabChange('quizSets');
            onTabChange('library');
          }}
          testID="education-practice-quiz-sets"
        />
        <ListRow
          title={m.educationLibraryFlashcardsLabel}
          subtitle={
            flashcardCount === 0 ? m.educationEmptyFlashcards : undefined
          }
          leadingIcon="albums-outline"
          leadingTone="orange"
          value={flashcardCountText}
          showChevron
          onPress={onOpenFlashcardsStudy}
          testID="education-practice-flashcards"
        />
      </Section>

      <Section
        title={m.educationOverviewRecentAttemptsTitle}
        grouped={false}
        trailing={
          attempts.length > 0 ? (
            <Button
              label={m.homeSeeAll}
              variant="ghost"
              size="sm"
              onPress={() => onTabChange('attempts')}
            />
          ) : null
        }
      >
        {attempts.length === 0 ? (
          <EmptyState
            icon="checkmark-done-outline"
            title={m.educationAttemptsLabel}
            description={m.educationEmptyAttempts}
          />
        ) : (
          attempts
            .slice(0, 3)
            .map((attempt) => (
              <AttemptRow
                key={attempt.id}
                attempt={attempt}
                locale={locale}
                fallbackSubtitle={m.educationAttemptsLabel}
                completedLabel={m.educationAttemptStatusCompleted}
                incompleteLabel={m.educationAttemptStatusIncomplete}
                onPress={(a) => onSelectAttempt?.(a)}
              />
            ))
        )}
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  statGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  statCard: { flexBasis: '47%', flexGrow: 1 },
});
