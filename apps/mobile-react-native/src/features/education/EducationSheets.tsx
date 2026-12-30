import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  Select,
  Sheet,
  Text,
  useTheme,
  type SelectOption,
} from '../../ui';
import { EducationCourseMeter } from './EducationRows';
import {
  formatAttemptDuration,
  formatEducationScore,
  type EducationAttemptDetail,
  type EducationAttemptFilterSet,
  type EducationAttemptStatusFilter,
  type EducationCourse,
} from './types';

export interface CourseDetailSheetProps {
  course: EducationCourse | null;
  locale?: Locale;
  onClose: () => void;
  onPractice?: (course: EducationCourse) => void;
}

export function CourseDetailSheet({
  course,
  locale = 'en',
  onClose,
  onPractice,
}: CourseDetailSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const canPractice = Boolean(
    course && course.canPractice && onPractice !== undefined
  );
  const description = course?.description?.trim() ?? '';

  return (
    <Sheet
      visible={course !== null}
      onClose={onClose}
      title={
        course && course.name.trim().length > 0
          ? course.name
          : m.educationCoursesLabel
      }
      closeLabel={m.commonClose}
      testID="education-course-detail-sheet"
    >
      {course ? (
        <View style={{ gap: theme.space['3'] }}>
          <Badge
            label={formatMessage(
              m.educationCourseModules,
              { count: course.modulesCount },
              locale
            )}
            tone="blue"
            calm
          />
          <EducationCourseMeter
            ratio={course.completionRatio}
            locale={locale}
            completionTemplate={m.educationCourseCompletion}
            testID="education-detail-course-meter"
          />
          {description.length > 0 ? (
            <Text variant="body">{description}</Text>
          ) : null}
          {canPractice && onPractice ? (
            <Button
              label={m.educationPracticeTitle}
              onPress={() => onPractice(course)}
              fullWidth
              testID="education-course-practice-button"
            />
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}

export interface AttemptsFilterSheetProps {
  visible: boolean;
  locale?: Locale;
  sets: readonly EducationAttemptFilterSet[];
  selectedStatus: EducationAttemptStatusFilter;
  selectedSetId: string | null;
  onClose: () => void;
  onApply: (status: EducationAttemptStatusFilter, setId: string | null) => void;
}

export function AttemptsFilterSheet({
  visible,
  locale = 'en',
  sets,
  selectedStatus,
  selectedSetId,
  onClose,
  onApply,
}: AttemptsFilterSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [status, setStatus] =
    useState<EducationAttemptStatusFilter>(selectedStatus);
  const [setId, setSetId] = useState<string>(selectedSetId ?? '');

  useEffect(() => {
    if (visible) {
      setStatus(selectedStatus);
      setSetId(selectedSetId ?? '');
    }
  }, [selectedSetId, selectedStatus, visible]);

  const statusOptions = useMemo<
    readonly SelectOption<EducationAttemptStatusFilter>[]
  >(
    () => [
      { value: 'all', label: m.commonAll },
      { value: 'completed', label: m.educationAttemptStatusCompleted },
      { value: 'incomplete', label: m.educationAttemptStatusIncomplete },
    ],
    [
      m.commonAll,
      m.educationAttemptStatusCompleted,
      m.educationAttemptStatusIncomplete,
    ]
  );

  const setOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: '', label: m.commonAll },
      ...sets.map((s) => ({ value: s.id, label: s.name })),
    ],
    [m.commonAll, sets]
  );

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.commonFilters}
      closeLabel={m.commonClose}
      testID="education-attempts-filter-sheet"
      footer={
        <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
          <Button
            label={m.educationClearFilters}
            variant="outline"
            onPress={() => {
              onApply('all', null);
              onClose();
            }}
            style={styles.flex}
            testID="education-attempts-clear-filters"
          />
          <Button
            label={m.commonApply}
            onPress={() => {
              onApply(status, setId.length > 0 ? setId : null);
              onClose();
            }}
            style={styles.flex}
            testID="education-attempts-apply-filters"
          />
        </View>
      }
    >
      <View style={{ gap: theme.space['3'] }}>
        <Select<EducationAttemptStatusFilter>
          label={m.educationAttemptStatusLabel}
          value={status}
          options={statusOptions}
          placeholder={m.educationAttemptStatusLabel}
          closeLabel={m.commonClose}
          onChange={setStatus}
          testID="education-filter-status"
        />
        <Select<string>
          label={m.educationAttemptQuizSetLabel}
          value={setId}
          options={setOptions}
          placeholder={m.educationAttemptQuizSetLabel}
          closeLabel={m.commonClose}
          onChange={setSetId}
          testID="education-filter-quiz-set"
        />
      </View>
    </Sheet>
  );
}

export interface AttemptDetailSheetProps {
  detail: EducationAttemptDetail | null;
  locale?: Locale;
  onClose: () => void;
}

export function AttemptDetailSheet({
  detail,
  locale = 'en',
  onClose,
}: AttemptDetailSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Sheet
      visible={detail !== null}
      onClose={onClose}
      title={detail?.attempt.setName ?? m.educationAttemptsLabel}
      closeLabel={m.commonClose}
      testID="education-attempt-detail-sheet"
    >
      {detail ? (
        <View style={{ gap: theme.space['3'] }}>
          <View style={[styles.badgeRow, { gap: theme.space['2'] }]}>
            <Badge
              label={formatEducationScore(detail.attempt.totalScore, locale)}
              tone="primary"
            />
            <Badge
              label={formatAttemptDuration(detail.attempt.durationSeconds)}
              tone="neutral"
              calm
            />
          </View>
          {detail.answers.map((answer) => (
            <Card
              key={answer.quizId}
              testID={`attempt-answer-${answer.quizId}`}
            >
              <View style={{ gap: theme.space['2'] }}>
                <Text variant="ui">{answer.question ?? answer.quizId}</Text>
                {answer.selectedOptionValue ? (
                  <Text variant="body-sm" tone="muted">
                    {answer.selectedOptionValue}
                  </Text>
                ) : null}
                <View style={[styles.badgeRow, { gap: theme.space['1.5'] }]}>
                  {answer.options.map((opt) => (
                    <Badge
                      key={opt.id}
                      label={opt.value}
                      tone={
                        opt.id === answer.selectedOptionId
                          ? opt.isCorrect
                            ? 'green'
                            : 'red'
                          : opt.isCorrect
                            ? 'blue'
                            : 'neutral'
                      }
                      calm={opt.id !== answer.selectedOptionId}
                    />
                  ))}
                </View>
              </View>
            </Card>
          ))}
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', alignItems: 'center' },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
});
