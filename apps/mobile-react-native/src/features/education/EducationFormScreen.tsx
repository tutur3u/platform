import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  Screen,
  ScreenStateGate,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { QuizOptionsEditor, type OptionDraftState } from './QuizOptionsEditor';
import type {
  EducationCourse,
  EducationCourseDraft,
  EducationFlashcard,
  EducationFlashcardDraft,
  EducationQuiz,
  EducationQuizDraft,
  EducationQuizSet,
  EducationQuizSetDraft,
} from './types';

export type EducationFormKind = 'course' | 'quizSet' | 'flashcard' | 'quiz';

export interface EducationFormScreenProps {
  kind: EducationFormKind;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it resets all typed input and errors. */
  scopeKey?: string;
  canManage?: boolean;
  saving?: boolean;
  initialCourse?: EducationCourse | null;
  initialQuizSet?: EducationQuizSet | null;
  initialFlashcard?: EducationFlashcard | null;
  initialQuiz?: EducationQuiz | null;
  onSaveCourse?: (draft: EducationCourseDraft) => void | Promise<void>;
  onSaveQuizSet?: (draft: EducationQuizSetDraft) => void | Promise<void>;
  onSaveFlashcard?: (draft: EducationFlashcardDraft) => void | Promise<void>;
  onSaveQuiz?: (draft: EducationQuizDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface EducationFormDraftState {
  courseName: string;
  courseDescription: string;
  quizSetName: string;
  front: string;
  back: string;
  question: string;
  options: OptionDraftState[];
}

function areEducationFormDraftsEqual(
  a: EducationFormDraftState,
  b: EducationFormDraftState
): boolean {
  if (
    a.courseName !== b.courseName ||
    a.courseDescription !== b.courseDescription ||
    a.quizSetName !== b.quizSetName ||
    a.front !== b.front ||
    a.back !== b.back ||
    a.question !== b.question ||
    a.options.length !== b.options.length
  ) {
    return false;
  }
  for (let i = 0; i < a.options.length; i += 1) {
    const left = a.options[i];
    const right = b.options[i];
    if (
      !left ||
      !right ||
      left.id !== right.id ||
      left.value !== right.value ||
      left.isCorrect !== right.isCorrect ||
      left.explanation !== right.explanation
    ) {
      return false;
    }
  }
  return true;
}

function createInitialOptions(
  initialQuiz?: EducationQuiz | null
): OptionDraftState[] {
  const existing = initialQuiz?.options ?? [];
  if (existing.length >= 2) {
    return existing.map((opt, idx) => ({
      key: `opt-${idx}`,
      id: opt.id,
      value: opt.value,
      isCorrect: opt.isCorrect,
      explanation: opt.explanation ?? '',
    }));
  }
  return [
    { key: 'opt-0', value: '', isCorrect: true, explanation: '' },
    { key: 'opt-1', value: '', isCorrect: false, explanation: '' },
  ];
}

function extractHiddenFields(
  record: Record<string, unknown> | null | undefined,
  knownKeys: ReadonlySet<string>
): Record<string, unknown> {
  if (!record) return {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!knownKeys.has(key) && value !== undefined) {
      extra[key] = value;
    }
  }
  return extra;
}

const KNOWN_COURSE_KEYS = new Set([
  'id',
  'name',
  'description',
  'modulesCount',
  'completionRatio',
  'canPractice',
  'pendingSync',
]);
const KNOWN_QUIZ_SET_KEYS = new Set(['id', 'name', 'pendingSync']);
const KNOWN_FLASHCARD_KEYS = new Set(['id', 'front', 'back', 'pendingSync']);
const KNOWN_QUIZ_KEYS = new Set(['id', 'question', 'options', 'pendingSync']);

export function EducationFormScreen({
  kind,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey = 'default',
  canManage = true,
  saving = false,
  initialCourse,
  initialQuizSet,
  initialFlashcard,
  initialQuiz,
  onSaveCourse,
  onSaveQuizSet,
  onSaveFlashcard,
  onSaveQuiz,
  onSaveError,
  onRetry,
  onBack,
}: EducationFormScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const entityId =
    kind === 'course'
      ? (initialCourse?.id ?? 'new')
      : kind === 'quizSet'
        ? (initialQuizSet?.id ?? 'new')
        : kind === 'flashcard'
          ? (initialFlashcard?.id ?? 'new')
          : (initialQuiz?.id ?? 'new');

  const sourceDraft = useMemo<EducationFormDraftState>(
    () => ({
      courseName: initialCourse?.name ?? '',
      courseDescription: initialCourse?.description ?? '',
      quizSetName: initialQuizSet?.name ?? '',
      front: initialFlashcard?.front ?? '',
      back: initialFlashcard?.back ?? '',
      question: initialQuiz?.question ?? '',
      options: createInitialOptions(initialQuiz),
    }),
    [initialCourse, initialFlashcard, initialQuiz, initialQuizSet]
  );

  const identity = `${scopeKey}::${kind}::${entityId}`;

  const { values, isDirty, setValues, updateField, reset } =
    useHydratedDraft<EducationFormDraftState>({
      source: sourceDraft,
      ready: status !== 'loading',
      identity,
      isEqual: areEducationFormDraftsEqual,
    });

  const nextKeyRef = useRef(Math.max(2, initialQuiz?.options.length ?? 2));
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const latestValuesRef = useRef(values);
  latestValuesRef.current = values;

  const [validationError, setValidationError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    courseName?: string;
    quizSetName?: string;
    front?: string;
    back?: string;
  }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const hasUnsavedChanges = canManage && !isNoPermission && isDirty;

  useEffect(() => {
    setValidationError(null);
    setFieldErrors({});
    setSubmitError(null);
    setConfirmDiscardOpen(false);
    nextKeyRef.current = Math.max(2, initialQuiz?.options.length ?? 2);
  }, [identity, initialQuiz?.options.length]);

  useEffect(() => {
    if (!hasUnsavedChanges) {
      setConfirmDiscardOpen(false);
    }
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (
      !hasUnsavedChanges ||
      !onBack ||
      confirmDiscardOpen ||
      typeof BackHandler?.addEventListener !== 'function'
    ) {
      return;
    }
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        setConfirmDiscardOpen(true);
        return true;
      }
    );
    return () => subscription.remove();
  }, [confirmDiscardOpen, hasUnsavedChanges, onBack]);

  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: (error) => {
      setSubmitError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onSaveError?.(error);
    },
  });

  const formTitle =
    kind === 'course'
      ? initialCourse
        ? m.educationEditCourse
        : m.educationCreateCourse
      : kind === 'quizSet'
        ? initialQuizSet
          ? m.educationEditQuizSet
          : m.educationCreateQuizSet
        : kind === 'flashcard'
          ? initialFlashcard
            ? m.educationEditFlashcard
            : m.educationCreateFlashcard
          : initialQuiz
            ? m.educationEditQuiz
            : m.educationCreateQuiz;

  const title = isNoPermission ? m.educationTitle : formTitle;

  const handleBack = () => {
    if (!onBack) return;
    if (hasUnsavedChanges) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  };

  const handleSave = () => {
    if (!canManage || isNoPermission) return;
    setValidationError(null);
    setFieldErrors({});
    setSubmitError(null);

    const submittedValues = latestValuesRef.current;
    const submittedIdentity = identityRef.current;

    if (kind === 'course') {
      const trimmedName = submittedValues.courseName.trim();
      if (!trimmedName) {
        setFieldErrors({ courseName: m.commonRequired });
        setValidationError(m.commonRequired);
        return;
      }
      if (!onSaveCourse) return;
      const trimmedDesc = submittedValues.courseDescription.trim();
      const extra = extractHiddenFields(initialCourse, KNOWN_COURSE_KEYS);
      run(async () => {
        await onSaveCourse({
          ...extra,
          id: initialCourse?.id,
          name: trimmedName,
          description: trimmedDesc.length > 0 ? trimmedDesc : null,
        });
        if (
          identityRef.current === submittedIdentity &&
          latestValuesRef.current === submittedValues
        ) {
          reset(submittedValues);
        }
      });
      return;
    }

    if (kind === 'quizSet') {
      const trimmedName = submittedValues.quizSetName.trim();
      if (!trimmedName) {
        setFieldErrors({ quizSetName: m.commonRequired });
        setValidationError(m.commonRequired);
        return;
      }
      if (!onSaveQuizSet) return;
      const extra = extractHiddenFields(initialQuizSet, KNOWN_QUIZ_SET_KEYS);
      run(async () => {
        await onSaveQuizSet({
          ...extra,
          id: initialQuizSet?.id,
          name: trimmedName,
        });
        if (
          identityRef.current === submittedIdentity &&
          latestValuesRef.current === submittedValues
        ) {
          reset(submittedValues);
        }
      });
      return;
    }

    if (kind === 'flashcard') {
      const trimmedFront = submittedValues.front.trim();
      const trimmedBack = submittedValues.back.trim();
      if (!trimmedFront || !trimmedBack) {
        setFieldErrors({
          front: !trimmedFront ? m.commonRequired : undefined,
          back: !trimmedBack ? m.commonRequired : undefined,
        });
        setValidationError(m.commonRequired);
        return;
      }
      if (!onSaveFlashcard) return;
      const extra = extractHiddenFields(initialFlashcard, KNOWN_FLASHCARD_KEYS);
      run(async () => {
        await onSaveFlashcard({
          ...extra,
          id: initialFlashcard?.id,
          front: trimmedFront,
          back: trimmedBack,
        });
        if (
          identityRef.current === submittedIdentity &&
          latestValuesRef.current === submittedValues
        ) {
          reset(submittedValues);
        }
      });
      return;
    }

    const trimmedQuestion = submittedValues.question.trim();
    const cleanedOptions = submittedValues.options
      .map((opt) => ({
        ...(opt.id ? { id: opt.id } : {}),
        value: opt.value.trim(),
        isCorrect: opt.isCorrect,
        explanation:
          opt.explanation.trim().length > 0 ? opt.explanation.trim() : null,
      }))
      .filter((opt) => opt.value.length > 0);
    if (
      !trimmedQuestion ||
      cleanedOptions.length < 2 ||
      !cleanedOptions.some((opt) => opt.isCorrect)
    ) {
      setValidationError(m.commonSomethingWentWrong);
      return;
    }
    if (!onSaveQuiz) return;
    const extra = extractHiddenFields(initialQuiz, KNOWN_QUIZ_KEYS);
    run(async () => {
      await onSaveQuiz({
        ...extra,
        id: initialQuiz?.id,
        question: trimmedQuestion,
        options: cleanedOptions,
      });
      if (
        identityRef.current === submittedIdentity &&
        latestValuesRef.current === submittedValues
      ) {
        reset(submittedValues);
      }
    });
  };

  const hasSavedContent = Boolean(
    initialCourse || initialQuizSet || initialFlashcard || initialQuiz
  );

  return (
    <Screen
      title={title}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={submitError ?? errorBanner}
        emptyIcon="school-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.educationEmptyCourses,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['3'],
          }}
        >
          {validationError ? (
            <Banner
              tone="error"
              title={validationError}
              testID="education-form-validation-error"
            />
          ) : null}

          {kind === 'course' ? (
            <>
              <TextField
                label={m.educationCourseNameLabel}
                value={values.courseName}
                editable={canManage}
                onChangeText={(next) => {
                  updateField('courseName', next);
                  if (fieldErrors.courseName) {
                    setFieldErrors((prev) => ({
                      ...prev,
                      courseName: undefined,
                    }));
                  }
                }}
                placeholder={m.inputPlaceholderCourseName}
                errorText={fieldErrors.courseName}
                testID="course-name-input"
              />
              <TextArea
                label={m.educationCourseDescriptionLabel}
                value={values.courseDescription}
                editable={canManage}
                onChangeText={(next) => updateField('courseDescription', next)}
                placeholder={m.inputPlaceholderCourseDescription}
                testID="course-description-input"
              />
            </>
          ) : null}

          {kind === 'quizSet' ? (
            <TextField
              label={m.educationQuizSetNameLabel}
              value={values.quizSetName}
              editable={canManage}
              onChangeText={(next) => {
                updateField('quizSetName', next);
                if (fieldErrors.quizSetName) {
                  setFieldErrors((prev) => ({
                    ...prev,
                    quizSetName: undefined,
                  }));
                }
              }}
              placeholder={m.inputPlaceholderQuizSetName}
              errorText={fieldErrors.quizSetName}
              testID="quiz-set-name-input"
            />
          ) : null}

          {kind === 'flashcard' ? (
            <>
              <TextArea
                label={m.educationFlashcardFrontLabel}
                value={values.front}
                editable={canManage}
                onChangeText={(next) => {
                  updateField('front', next);
                  if (fieldErrors.front) {
                    setFieldErrors((prev) => ({ ...prev, front: undefined }));
                  }
                }}
                placeholder={m.inputPlaceholderFlashcardFront}
                errorText={fieldErrors.front}
                testID="flashcard-front-input"
              />
              <TextArea
                label={m.educationFlashcardBackLabel}
                value={values.back}
                editable={canManage}
                onChangeText={(next) => {
                  updateField('back', next);
                  if (fieldErrors.back) {
                    setFieldErrors((prev) => ({ ...prev, back: undefined }));
                  }
                }}
                placeholder={m.inputPlaceholderFlashcardBack}
                errorText={fieldErrors.back}
                testID="flashcard-back-input"
              />
            </>
          ) : null}

          {kind === 'quiz' ? (
            <>
              <TextArea
                label={m.educationQuizQuestionLabel}
                value={values.question}
                editable={canManage}
                onChangeText={(next) => updateField('question', next)}
                placeholder={m.inputPlaceholderQuizQuestion}
                testID="quiz-question-input"
              />
              <QuizOptionsEditor
                locale={locale}
                editable={canManage}
                options={values.options}
                onToggleCorrect={(key, next) =>
                  setValues((prev) => ({
                    ...prev,
                    options: prev.options.map((item) =>
                      item.key === key ? { ...item, isCorrect: next } : item
                    ),
                  }))
                }
                onChangeValue={(key, text) =>
                  setValues((prev) => ({
                    ...prev,
                    options: prev.options.map((item) =>
                      item.key === key ? { ...item, value: text } : item
                    ),
                  }))
                }
                onChangeExplanation={(key, text) =>
                  setValues((prev) => ({
                    ...prev,
                    options: prev.options.map((item) =>
                      item.key === key ? { ...item, explanation: text } : item
                    ),
                  }))
                }
                onRemoveOption={(key) =>
                  setValues((prev) => ({
                    ...prev,
                    options: prev.options.filter((item) => item.key !== key),
                  }))
                }
                onAddOption={() => {
                  const k = `opt-${nextKeyRef.current}`;
                  nextKeyRef.current += 1;
                  setValues((prev) => ({
                    ...prev,
                    options: [
                      ...prev.options,
                      { key: k, value: '', isCorrect: false, explanation: '' },
                    ],
                  }));
                }}
              />
            </>
          ) : null}

          {canManage ? (
            <Button
              label={m.commonSave}
              loading={isLocked}
              disabled={isLocked}
              onPress={handleSave}
              fullWidth
              testID="education-form-save"
            />
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="education-form-discard-dialog"
      />
    </Screen>
  );
}
