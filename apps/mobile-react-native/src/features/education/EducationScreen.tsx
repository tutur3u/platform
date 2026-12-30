import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Dialog,
  IconButton,
  Screen,
  ScreenStateGate,
  SearchField,
  Tabs,
  useSubmitLock,
  useTheme,
  type IconName,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import {
  EducationTabLists,
  type EducationDeleteTarget,
} from './EducationLists';
import { EducationOverview } from './EducationOverview';
import {
  AttemptDetailSheet,
  AttemptsFilterSheet,
  CourseDetailSheet,
} from './EducationSheets';
import type {
  EducationAttemptDetail,
  EducationAttemptFilterSet,
  EducationAttemptStatusFilter,
  EducationAttemptSummary,
  EducationCourse,
  EducationFlashcard,
  EducationLibraryTab,
  EducationQuiz,
  EducationQuizSet,
  EducationTab,
} from './types';

export type { EducationDeleteTarget };

export interface EducationScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  scopeKey?: string;
  activeTab: EducationTab;
  onTabChange: (tab: EducationTab) => void;
  libraryTab: EducationLibraryTab;
  onLibraryTabChange: (tab: EducationLibraryTab) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  attemptStatus: EducationAttemptStatusFilter;
  attemptSetId: string | null;
  attemptFilterSets: readonly EducationAttemptFilterSet[];
  onAttemptFiltersChange: (
    status: EducationAttemptStatusFilter,
    setId: string | null
  ) => void;
  courseCount: number;
  quizCount: number;
  quizSetCount: number;
  flashcardCount: number;
  attemptCount: number;
  courses: readonly EducationCourse[];
  quizzes: readonly EducationQuiz[];
  quizSets: readonly EducationQuizSet[];
  flashcards: readonly EducationFlashcard[];
  attempts: readonly EducationAttemptSummary[];
  selectedAttemptDetail?: EducationAttemptDetail | null;
  onCloseAttemptDetail?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onLoadMore?: () => void;
  canManage?: boolean;
  onCreate?: (kind: 'course' | 'quiz' | 'quizSet' | 'flashcard') => void;
  onEditCourse?: (course: EducationCourse) => void;
  onEditQuiz?: (quiz: EducationQuiz) => void;
  onEditQuizSet?: (quizSet: EducationQuizSet) => void;
  onEditFlashcard?: (flashcard: EducationFlashcard) => void;
  onDelete?: (target: EducationDeleteTarget) => void | Promise<void>;
  onDeleteError?: (error: unknown) => void;
  onPracticeCourse?: (course: EducationCourse) => void;
  onOpenQuizzesPractice?: () => void;
  onOpenFlashcardsStudy?: () => void;
  onSelectAttempt?: (attempt: EducationAttemptSummary) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

export function EducationScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey = 'default',
  activeTab,
  onTabChange,
  libraryTab,
  onLibraryTabChange,
  searchQuery,
  onSearchChange,
  attemptStatus,
  attemptSetId,
  attemptFilterSets,
  onAttemptFiltersChange,
  courseCount,
  quizCount,
  quizSetCount,
  flashcardCount,
  attemptCount,
  courses,
  quizzes,
  quizSets,
  flashcards,
  attempts,
  selectedAttemptDetail = null,
  onCloseAttemptDetail,
  hasMore = false,
  loadingMore = false,
  refreshing = false,
  onRefresh,
  onLoadMore,
  canManage = false,
  onCreate,
  onEditCourse,
  onEditQuiz,
  onEditQuizSet,
  onEditFlashcard,
  onDelete,
  onDeleteError,
  onPracticeCourse,
  onOpenQuizzesPractice,
  onOpenFlashcardsStudy,
  onSelectAttempt,
  onRetry,
  onBack,
}: EducationScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [selectedCourse, setSelectedCourse] = useState<EducationCourse | null>(
    null
  );
  const [filterOpen, setFilterOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] =
    useState<EducationDeleteTarget | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedCourse(null);
    setFilterOpen(false);
    setDeleteTarget(null);
    setDeleteError(null);
  }, [scopeKey]);

  useEffect(() => {
    if (!isNoPermission) return;
    setSelectedCourse(null);
    setFilterOpen(false);
    setDeleteTarget(null);
    setDeleteError(null);
  }, [isNoPermission]);

  const { isLocked: isDeleting, run: runDelete } = useSubmitLock({
    onError: (error) => {
      setDeleteError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onDeleteError?.(error);
    },
  });

  const mainTabs = useMemo<readonly TabItem<EducationTab>[]>(
    () => [
      { key: 'overview', label: m.educationOverviewLabel },
      { key: 'courses', label: m.educationCoursesLabel },
      { key: 'library', label: m.educationLibraryLabel },
      { key: 'attempts', label: m.educationAttemptsLabel },
    ],
    [
      m.educationAttemptsLabel,
      m.educationCoursesLabel,
      m.educationLibraryLabel,
      m.educationOverviewLabel,
    ]
  );

  const libraryTabs = useMemo<readonly TabItem<EducationLibraryTab>[]>(
    () => [
      { key: 'quizzes', label: m.educationLibraryQuizzesLabel },
      { key: 'quizSets', label: m.educationLibraryQuizSetsLabel },
      { key: 'flashcards', label: m.educationLibraryFlashcardsLabel },
    ],
    [
      m.educationLibraryFlashcardsLabel,
      m.educationLibraryQuizSetsLabel,
      m.educationLibraryQuizzesLabel,
    ]
  );

  const searchPlaceholder =
    activeTab === 'courses'
      ? m.educationSearchCoursesHint
      : libraryTab === 'quizzes'
        ? m.educationSearchQuizzesHint
        : libraryTab === 'quizSets'
          ? m.educationSearchQuizSetsHint
          : m.educationSearchFlashcardsHint;

  const createKind: 'course' | 'quiz' | 'quizSet' | 'flashcard' =
    activeTab === 'courses'
      ? 'course'
      : libraryTab === 'quizzes'
        ? 'quiz'
        : libraryTab === 'quizSets'
          ? 'quizSet'
          : 'flashcard';

  const createLabel =
    createKind === 'course'
      ? m.educationCreateCourse
      : createKind === 'quiz'
        ? m.educationCreateQuiz
        : createKind === 'quizSet'
          ? m.educationCreateQuizSet
          : m.educationCreateFlashcard;

  const showCreate =
    canManage &&
    onCreate !== undefined &&
    (activeTab === 'courses' || activeTab === 'library');
  const activeFilterCount =
    (attemptStatus !== 'all' ? 1 : 0) + (attemptSetId ? 1 : 0);

  const emptyConfig: { icon: IconName; title: string } =
    activeTab === 'attempts'
      ? { icon: 'checkmark-done-outline', title: m.educationEmptyAttempts }
      : activeTab === 'library'
        ? libraryTab === 'quizzes'
          ? { icon: 'checkbox-outline', title: m.educationEmptyQuizzes }
          : libraryTab === 'quizSets'
            ? { icon: 'layers-outline', title: m.educationEmptyQuizSets }
            : { icon: 'albums-outline', title: m.educationEmptyFlashcards }
        : { icon: 'school-outline', title: m.educationEmptyCourses };

  const hasSavedContent =
    activeTab === 'overview'
      ? courseCount > 0 ||
        quizCount > 0 ||
        flashcardCount > 0 ||
        attemptCount > 0
      : activeTab === 'courses'
        ? courses.length > 0
        : activeTab === 'attempts'
          ? attempts.length > 0
          : libraryTab === 'quizzes'
            ? quizzes.length > 0
            : libraryTab === 'quizSets'
              ? quizSets.length > 0
              : flashcards.length > 0;

  const deleteConfirmText = deleteTarget
    ? deleteTarget.kind === 'course'
      ? formatMessage(
          m.educationDeleteCourseConfirm,
          { name: deleteTarget.label },
          locale
        )
      : deleteTarget.kind === 'quizSet'
        ? formatMessage(
            m.educationDeleteQuizSetConfirm,
            { name: deleteTarget.label },
            locale
          )
        : deleteTarget.kind === 'quiz'
          ? m.educationDeleteQuizConfirm
          : m.educationDeleteFlashcardConfirm
    : '';

  return (
    <Screen
      title={m.educationTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission ? undefined : (
          <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
            {activeTab === 'attempts' ? (
              <IconButton
                icon="options-outline"
                selected={activeFilterCount > 0}
                accessibilityLabel={m.commonFilters}
                onPress={() => setFilterOpen(true)}
                testID="education-attempts-filter-button"
              />
            ) : null}
            {showCreate ? (
              <IconButton
                icon="add"
                variant="primary"
                accessibilityLabel={createLabel}
                onPress={() => onCreate(createKind)}
                testID="education-create-button"
              />
            ) : null}
          </View>
        )
      }
    >
      {!isNoPermission ? (
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['2'],
            gap: theme.space['2'],
          }}
        >
          <Tabs<EducationTab>
            items={mainTabs}
            value={activeTab}
            onChange={onTabChange}
            scrollable
            testID="education-tabs"
          />
          {activeTab === 'library' ? (
            <Tabs<EducationLibraryTab>
              items={libraryTabs}
              value={libraryTab}
              onChange={onLibraryTabChange}
              testID="education-library-tabs"
            />
          ) : null}
          {activeTab === 'courses' || activeTab === 'library' ? (
            <SearchField
              value={searchQuery}
              onChangeText={onSearchChange}
              placeholder={searchPlaceholder}
              clearLabel={m.commonClearSearch}
              testID="education-search"
            />
          ) : null}
        </View>
      ) : null}

      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={deleteError ?? errorBanner}
        emptyIcon={emptyConfig.icon}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: emptyConfig.title,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {activeTab === 'overview' ? (
          <EducationOverview
            locale={locale}
            courseCount={courseCount}
            quizCount={quizCount}
            quizSetCount={quizSetCount}
            flashcardCount={flashcardCount}
            attemptCount={attemptCount}
            courses={courses}
            attempts={attempts}
            refreshing={refreshing}
            onRefresh={onRefresh}
            onTabChange={onTabChange}
            onLibraryTabChange={onLibraryTabChange}
            onOpenCourse={setSelectedCourse}
            onOpenQuizzesPractice={onOpenQuizzesPractice}
            onOpenFlashcardsStudy={onOpenFlashcardsStudy}
            onSelectAttempt={onSelectAttempt}
          />
        ) : (
          <EducationTabLists
            locale={locale}
            activeTab={activeTab}
            libraryTab={libraryTab}
            courses={courses}
            quizzes={quizzes}
            quizSets={quizSets}
            flashcards={flashcards}
            attempts={attempts}
            canManage={canManage}
            hasMore={hasMore}
            loadingMore={loadingMore}
            refreshing={refreshing}
            onRefresh={onRefresh}
            onLoadMore={onLoadMore}
            onOpenCourse={setSelectedCourse}
            onEditCourse={onEditCourse}
            onEditQuiz={onEditQuiz}
            onEditQuizSet={onEditQuizSet}
            onEditFlashcard={onEditFlashcard}
            onRequestDelete={
              onDelete
                ? (target) => {
                    setDeleteError(null);
                    setDeleteTarget(target);
                  }
                : undefined
            }
            onSelectAttempt={onSelectAttempt}
          />
        )}
      </ScreenStateGate>

      <CourseDetailSheet
        course={isNoPermission ? null : selectedCourse}
        locale={locale}
        onClose={() => setSelectedCourse(null)}
        onPractice={
          onPracticeCourse
            ? (course) => {
                setSelectedCourse(null);
                onPracticeCourse(course);
              }
            : undefined
        }
      />

      <AttemptsFilterSheet
        visible={filterOpen && !isNoPermission}
        locale={locale}
        sets={attemptFilterSets}
        selectedStatus={attemptStatus}
        selectedSetId={attemptSetId}
        onClose={() => setFilterOpen(false)}
        onApply={onAttemptFiltersChange}
      />

      <AttemptDetailSheet
        detail={isNoPermission ? null : selectedAttemptDetail}
        locale={locale}
        onClose={() => onCloseAttemptDetail?.()}
      />

      <Dialog
        visible={deleteTarget !== null && canManage && !isNoPermission}
        title={m.commonDelete}
        description={deleteConfirmText}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={isDeleting}
        onCancel={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        onConfirm={() => {
          const target = deleteTarget;
          if (!target || !onDelete) return;
          setDeleteError(null);
          runDelete(async () => {
            await onDelete(target);
            setDeleteTarget(null);
          });
        }}
        testID="education-delete-dialog"
      >
        {deleteError ? (
          <Banner
            tone="error"
            title={deleteError}
            testID="education-delete-error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center' },
});
