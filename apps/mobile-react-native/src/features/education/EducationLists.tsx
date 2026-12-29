import React, { useCallback } from 'react';
import {
  FlatList,
  RefreshControl,
  type ListRenderItemInfo,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, EmptyState, useTheme } from '../../ui';
import {
  AttemptRow,
  CourseRow,
  FlashcardRow,
  QuizRow,
  QuizSetRow,
} from './EducationRows';
import type {
  EducationAttemptSummary,
  EducationCourse,
  EducationFlashcard,
  EducationLibraryTab,
  EducationQuiz,
  EducationQuizSet,
  EducationTab,
} from './types';

export interface EducationDeleteTarget {
  kind: 'course' | 'quiz' | 'quizSet' | 'flashcard';
  id: string;
  label: string;
}

export interface EducationTabListsProps {
  locale?: Locale;
  activeTab: Exclude<EducationTab, 'overview'>;
  libraryTab: EducationLibraryTab;
  courses: readonly EducationCourse[];
  quizzes: readonly EducationQuiz[];
  quizSets: readonly EducationQuizSet[];
  flashcards: readonly EducationFlashcard[];
  attempts: readonly EducationAttemptSummary[];
  canManage: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onLoadMore?: () => void;
  onOpenCourse: (course: EducationCourse) => void;
  onEditCourse?: (course: EducationCourse) => void;
  onEditQuiz?: (quiz: EducationQuiz) => void;
  onEditQuizSet?: (quizSet: EducationQuizSet) => void;
  onEditFlashcard?: (flashcard: EducationFlashcard) => void;
  onRequestDelete?: (target: EducationDeleteTarget) => void;
  onSelectAttempt?: (attempt: EducationAttemptSummary) => void;
}

export function EducationTabLists({
  locale = 'en',
  activeTab,
  libraryTab,
  courses,
  quizzes,
  quizSets,
  flashcards,
  attempts,
  canManage,
  hasMore,
  loadingMore,
  refreshing = false,
  onRefresh,
  onLoadMore,
  onOpenCourse,
  onEditCourse,
  onEditQuiz,
  onEditQuizSet,
  onEditFlashcard,
  onRequestDelete,
  onSelectAttempt,
}: EducationTabListsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const listPadding = {
    paddingHorizontal: theme.mobile.gutter,
    paddingBottom: theme.space['8'],
  };

  const refreshControl = onRefresh ? (
    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
  ) : undefined;

  const footer =
    hasMore && onLoadMore ? (
      <Button
        label={m.commonLoadMore}
        variant="outline"
        loading={loadingMore}
        onPress={onLoadMore}
        style={{ marginTop: theme.space['2'] }}
        testID="education-load-more"
      />
    ) : null;

  const renderCourse = useCallback(
    ({ item }: ListRenderItemInfo<EducationCourse>) => (
      <CourseRow
        course={item}
        locale={locale}
        modulesTemplate={m.educationCourseModules}
        completionTemplate={m.educationCourseCompletion}
        editLabel={m.commonEdit}
        deleteLabel={m.commonDelete}
        canManage={canManage}
        onPress={onOpenCourse}
        onEdit={onEditCourse}
        onDelete={
          onRequestDelete
            ? (c) =>
                onRequestDelete({ kind: 'course', id: c.id, label: c.name })
            : undefined
        }
      />
    ),
    [
      canManage,
      locale,
      m.commonDelete,
      m.commonEdit,
      m.educationCourseCompletion,
      m.educationCourseModules,
      onEditCourse,
      onOpenCourse,
      onRequestDelete,
    ]
  );

  const renderQuiz = useCallback(
    ({ item }: ListRenderItemInfo<EducationQuiz>) => (
      <QuizRow
        quiz={item}
        editLabel={m.commonEdit}
        deleteLabel={m.commonDelete}
        canManage={canManage}
        onEdit={onEditQuiz}
        onDelete={
          onRequestDelete
            ? (q) =>
                onRequestDelete({ kind: 'quiz', id: q.id, label: q.question })
            : undefined
        }
      />
    ),
    [canManage, m.commonDelete, m.commonEdit, onEditQuiz, onRequestDelete]
  );

  const renderQuizSet = useCallback(
    ({ item }: ListRenderItemInfo<EducationQuizSet>) => (
      <QuizSetRow
        quizSet={item}
        editLabel={m.commonEdit}
        deleteLabel={m.commonDelete}
        canManage={canManage}
        onEdit={onEditQuizSet}
        onDelete={
          onRequestDelete
            ? (s) =>
                onRequestDelete({ kind: 'quizSet', id: s.id, label: s.name })
            : undefined
        }
      />
    ),
    [canManage, m.commonDelete, m.commonEdit, onEditQuizSet, onRequestDelete]
  );

  const renderFlashcard = useCallback(
    ({ item }: ListRenderItemInfo<EducationFlashcard>) => (
      <FlashcardRow
        flashcard={item}
        editLabel={m.commonEdit}
        deleteLabel={m.commonDelete}
        canManage={canManage}
        onEdit={onEditFlashcard}
        onDelete={
          onRequestDelete
            ? (f) =>
                onRequestDelete({ kind: 'flashcard', id: f.id, label: f.front })
            : undefined
        }
      />
    ),
    [canManage, m.commonDelete, m.commonEdit, onEditFlashcard, onRequestDelete]
  );

  const renderAttempt = useCallback(
    ({ item }: ListRenderItemInfo<EducationAttemptSummary>) => (
      <AttemptRow
        attempt={item}
        locale={locale}
        fallbackSubtitle={m.educationAttemptsLabel}
        completedLabel={m.educationAttemptStatusCompleted}
        incompleteLabel={m.educationAttemptStatusIncomplete}
        onPress={(a) => onSelectAttempt?.(a)}
      />
    ),
    [
      locale,
      m.educationAttemptStatusCompleted,
      m.educationAttemptStatusIncomplete,
      m.educationAttemptsLabel,
      onSelectAttempt,
    ]
  );

  if (activeTab === 'courses') {
    return (
      <FlatList
        data={courses}
        keyExtractor={(item) => item.id}
        renderItem={renderCourse}
        refreshControl={refreshControl}
        ListEmptyComponent={
          <EmptyState
            icon="school-outline"
            title={m.educationCoursesLabel}
            description={m.educationEmptyCourses}
          />
        }
        ListFooterComponent={footer}
        contentContainerStyle={listPadding}
      />
    );
  }

  if (activeTab === 'library' && libraryTab === 'quizzes') {
    return (
      <FlatList
        data={quizzes}
        keyExtractor={(item) => item.id}
        renderItem={renderQuiz}
        refreshControl={refreshControl}
        ListEmptyComponent={
          <EmptyState
            icon="checkbox-outline"
            title={m.educationLibraryQuizzesLabel}
            description={m.educationEmptyQuizzes}
          />
        }
        ListFooterComponent={footer}
        contentContainerStyle={listPadding}
      />
    );
  }

  if (activeTab === 'library' && libraryTab === 'quizSets') {
    return (
      <FlatList
        data={quizSets}
        keyExtractor={(item) => item.id}
        renderItem={renderQuizSet}
        refreshControl={refreshControl}
        ListEmptyComponent={
          <EmptyState
            icon="layers-outline"
            title={m.educationLibraryQuizSetsLabel}
            description={m.educationEmptyQuizSets}
          />
        }
        ListFooterComponent={footer}
        contentContainerStyle={listPadding}
      />
    );
  }

  if (activeTab === 'library') {
    return (
      <FlatList
        data={flashcards}
        keyExtractor={(item) => item.id}
        renderItem={renderFlashcard}
        refreshControl={refreshControl}
        ListEmptyComponent={
          <EmptyState
            icon="albums-outline"
            title={m.educationLibraryFlashcardsLabel}
            description={m.educationEmptyFlashcards}
          />
        }
        ListFooterComponent={footer}
        contentContainerStyle={listPadding}
      />
    );
  }

  return (
    <FlatList
      data={attempts}
      keyExtractor={(item) => item.id}
      renderItem={renderAttempt}
      refreshControl={refreshControl}
      ListEmptyComponent={
        <EmptyState
          icon="checkmark-done-outline"
          title={m.educationAttemptsLabel}
          description={m.educationEmptyAttempts}
        />
      }
      ListFooterComponent={footer}
      contentContainerStyle={listPadding}
    />
  );
}
