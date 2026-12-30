import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, type Locale } from '../../l10n';
import { Badge, Card, IconButton, ListRow, Text, useTheme } from '../../ui';
import {
  formatEducationScore,
  type EducationAttemptSummary,
  type EducationCourse,
  type EducationFlashcard,
  type EducationQuiz,
  type EducationQuizSet,
} from './types';

export interface EducationCourseMeterProps {
  ratio: number | null | undefined;
  locale?: Locale;
  completionTemplate: string;
  testID?: string;
}

export const EducationCourseMeter = React.memo(function EducationCourseMeter({
  ratio,
  locale = 'en',
  completionTemplate,
  testID,
}: EducationCourseMeterProps) {
  const theme = useTheme();
  if (ratio === null || ratio === undefined) return null;
  const clamped = Math.max(0, Math.min(1, ratio));
  const percent = Math.round(clamped * 100);
  const label = formatMessage(completionTemplate, { percent }, locale);

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={{ gap: theme.space['1'], paddingTop: theme.space['2'] }}
    >
      <View
        style={[
          styles.track,
          {
            backgroundColor: theme.colors.surfaceSunken,
            borderRadius: theme.radius.full,
          },
        ]}
      >
        <View
          style={[
            styles.fill,
            {
              width: `${percent}%`,
              backgroundColor: theme.colors.primary,
              borderRadius: theme.radius.full,
            },
          ]}
        />
      </View>
      <Text variant="small" tone="muted">
        {label}
      </Text>
    </View>
  );
});

export interface CourseRowProps {
  course: EducationCourse;
  locale?: Locale;
  modulesTemplate: string;
  completionTemplate: string;
  editLabel: string;
  deleteLabel: string;
  canManage: boolean;
  onPress: (course: EducationCourse) => void;
  onEdit?: (course: EducationCourse) => void;
  onDelete?: (course: EducationCourse) => void;
}

export const CourseRow = React.memo(function CourseRow({
  course,
  locale = 'en',
  modulesTemplate,
  completionTemplate,
  editLabel,
  deleteLabel,
  canManage,
  onPress,
  onEdit,
  onDelete,
}: CourseRowProps) {
  const theme = useTheme();
  const modulesText = formatMessage(
    modulesTemplate,
    { count: course.modulesCount },
    locale
  );

  return (
    <Card
      testID={`education-course-${course.id}`}
      onPress={() => onPress(course)}
      accessibilityLabel={course.name}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={[styles.rowHeader, { gap: theme.space['2'] }]}>
        <View style={[styles.flex, { gap: theme.space['1'] }]}>
          <Text variant="ui" numberOfLines={2}>
            {course.name}
          </Text>
          {course.description ? (
            <Text variant="body-sm" tone="muted" numberOfLines={2}>
              {course.description}
            </Text>
          ) : null}
          <View style={[styles.badgeRow, { gap: theme.space['1.5'] }]}>
            <Badge label={modulesText} tone="blue" calm />
            {course.certTemplate ? (
              <Badge label={course.certTemplate} tone="green" calm />
            ) : null}
          </View>
        </View>
        {canManage && onEdit ? (
          <IconButton
            icon="create-outline"
            accessibilityLabel={`${editLabel} ${course.name}`}
            onPress={() => onEdit(course)}
            testID={`education-course-edit-${course.id}`}
          />
        ) : null}
        {canManage && onDelete ? (
          <IconButton
            icon="trash-outline"
            variant="destructive"
            accessibilityLabel={`${deleteLabel} ${course.name}`}
            onPress={() => onDelete(course)}
            testID={`education-course-delete-${course.id}`}
          />
        ) : null}
      </View>
      <EducationCourseMeter
        ratio={course.completionRatio}
        locale={locale}
        completionTemplate={completionTemplate}
        testID={`education-course-meter-${course.id}`}
      />
    </Card>
  );
});

export interface QuizRowProps {
  quiz: EducationQuiz;
  editLabel: string;
  deleteLabel: string;
  canManage: boolean;
  onEdit?: (quiz: EducationQuiz) => void;
  onDelete?: (quiz: EducationQuiz) => void;
}

export const QuizRow = React.memo(function QuizRow({
  quiz,
  editLabel,
  deleteLabel,
  canManage,
  onEdit,
  onDelete,
}: QuizRowProps) {
  const theme = useTheme();
  return (
    <Card
      testID={`education-quiz-${quiz.id}`}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={[styles.rowHeader, { gap: theme.space['2'] }]}>
        <Text variant="ui" style={styles.flex}>
          {quiz.question}
        </Text>
        {canManage && onEdit ? (
          <IconButton
            icon="create-outline"
            accessibilityLabel={`${editLabel} ${quiz.question}`}
            onPress={() => onEdit(quiz)}
            testID={`education-quiz-edit-${quiz.id}`}
          />
        ) : null}
        {canManage && onDelete ? (
          <IconButton
            icon="trash-outline"
            variant="destructive"
            accessibilityLabel={`${deleteLabel} ${quiz.question}`}
            onPress={() => onDelete(quiz)}
            testID={`education-quiz-delete-${quiz.id}`}
          />
        ) : null}
      </View>
      <View
        style={[
          styles.badgeRow,
          { gap: theme.space['1.5'], marginTop: theme.space['2'] },
        ]}
      >
        {quiz.options.slice(0, 4).map((opt) => (
          <Badge
            key={opt.id}
            label={opt.value}
            tone={opt.isCorrect ? 'green' : 'neutral'}
            calm={!opt.isCorrect}
          />
        ))}
      </View>
    </Card>
  );
});

export interface QuizSetRowProps {
  quizSet: EducationQuizSet;
  editLabel: string;
  deleteLabel: string;
  canManage: boolean;
  onEdit?: (quizSet: EducationQuizSet) => void;
  onDelete?: (quizSet: EducationQuizSet) => void;
}

export const QuizSetRow = React.memo(function QuizSetRow({
  quizSet,
  editLabel,
  deleteLabel,
  canManage,
  onEdit,
  onDelete,
}: QuizSetRowProps) {
  const theme = useTheme();
  return (
    <Card
      padded={false}
      testID={`education-quiz-set-${quizSet.id}`}
      style={{ marginBottom: theme.space['2'] }}
    >
      <ListRow
        title={quizSet.name}
        leadingIcon="layers-outline"
        leadingTone="purple"
        trailing={
          canManage ? (
            <View style={styles.actions}>
              {onEdit ? (
                <IconButton
                  icon="create-outline"
                  accessibilityLabel={`${editLabel} ${quizSet.name}`}
                  onPress={() => onEdit(quizSet)}
                  testID={`education-quiz-set-edit-${quizSet.id}`}
                />
              ) : null}
              {onDelete ? (
                <IconButton
                  icon="trash-outline"
                  variant="destructive"
                  accessibilityLabel={`${deleteLabel} ${quizSet.name}`}
                  onPress={() => onDelete(quizSet)}
                  testID={`education-quiz-set-delete-${quizSet.id}`}
                />
              ) : null}
            </View>
          ) : null
        }
      />
    </Card>
  );
});

export interface FlashcardRowProps {
  flashcard: EducationFlashcard;
  editLabel: string;
  deleteLabel: string;
  canManage: boolean;
  onEdit?: (flashcard: EducationFlashcard) => void;
  onDelete?: (flashcard: EducationFlashcard) => void;
}

export const FlashcardRow = React.memo(function FlashcardRow({
  flashcard,
  editLabel,
  deleteLabel,
  canManage,
  onEdit,
  onDelete,
}: FlashcardRowProps) {
  const theme = useTheme();
  return (
    <Card
      padded={false}
      testID={`education-flashcard-${flashcard.id}`}
      style={{ marginBottom: theme.space['2'] }}
    >
      <ListRow
        title={flashcard.front}
        subtitle={flashcard.back}
        leadingIcon="albums-outline"
        leadingTone="orange"
        trailing={
          canManage ? (
            <View style={styles.actions}>
              {onEdit ? (
                <IconButton
                  icon="create-outline"
                  accessibilityLabel={`${editLabel} ${flashcard.front}`}
                  onPress={() => onEdit(flashcard)}
                  testID={`education-flashcard-edit-${flashcard.id}`}
                />
              ) : null}
              {onDelete ? (
                <IconButton
                  icon="trash-outline"
                  variant="destructive"
                  accessibilityLabel={`${deleteLabel} ${flashcard.front}`}
                  onPress={() => onDelete(flashcard)}
                  testID={`education-flashcard-delete-${flashcard.id}`}
                />
              ) : null}
            </View>
          ) : null
        }
      />
    </Card>
  );
});

export interface AttemptRowProps {
  attempt: EducationAttemptSummary;
  locale?: Locale;
  fallbackSubtitle: string;
  completedLabel: string;
  incompleteLabel: string;
  onPress: (attempt: EducationAttemptSummary) => void;
}

export const AttemptRow = React.memo(function AttemptRow({
  attempt,
  locale = 'en',
  fallbackSubtitle,
  completedLabel,
  incompleteLabel,
  onPress,
}: AttemptRowProps) {
  const theme = useTheme();
  const title = attempt.learnerName?.trim() || attempt.id;
  return (
    <Card
      padded={false}
      testID={`education-attempt-${attempt.id}`}
      style={{ marginBottom: theme.space['2'] }}
    >
      <ListRow
        title={title}
        subtitle={attempt.setName ?? fallbackSubtitle}
        leadingIcon="checkmark-done-outline"
        leadingTone={attempt.completed ? 'green' : 'gray'}
        value={formatEducationScore(attempt.totalScore, locale)}
        trailing={
          <Badge
            label={attempt.completed ? completedLabel : incompleteLabel}
            tone={attempt.completed ? 'green' : 'gray'}
            calm
          />
        }
        onPress={() => onPress(attempt)}
      />
    </Card>
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowHeader: { flexDirection: 'row', alignItems: 'flex-start' },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  actions: { flexDirection: 'row', alignItems: 'center' },
  track: { height: 6, width: '100%', overflow: 'hidden' },
  fill: { height: '100%' },
});
