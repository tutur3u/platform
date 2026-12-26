import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Button,
  EmptyState,
  ErrorState,
  Screen,
  ScreenStateGate,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  MAX_QUIZ_DURATION_SECONDS,
  type EducationQuiz,
  type EducationQuizAnswer,
  type EducationQuizSubmission,
} from './types';

export interface EducationQuizPracticeScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  scopeKey?: string;
  quizzes: readonly EducationQuiz[];
  /** Present for course-scored attempts (hides per-question feedback and submits online). */
  onSubmitAttempt?: (
    answers: readonly EducationQuizAnswer[],
    durationSeconds: number
  ) => Promise<EducationQuizSubmission>;
  /** Injectable clock for deterministic duration calculation and testing. */
  nowMs?: () => number;
  onRetry?: () => void;
  onBack?: () => void;
}

export function EducationQuizPracticeScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey = 'default',
  quizzes,
  onSubmitAttempt,
  nowMs = Date.now,
  onRetry,
  onBack,
}: EducationQuizPracticeScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const startedAtRef = useRef<number | null>(
    status === 'ready' && quizzes.length > 0 ? nowMs() : null
  );
  const [index, setIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [localCorrect, setLocalCorrect] = useState(0);
  const [answers, setAnswers] = useState<readonly EducationQuizAnswer[]>([]);
  const [finished, setFinished] = useState(false);
  const [saved, setSaved] = useState(false);
  const [score, setScore] = useState<EducationQuizSubmission>({
    correctCount: 0,
    questionCount: 0,
  });
  const [submitFailed, setSubmitFailed] = useState(false);

  const prevScopeRef = useRef(scopeKey);
  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    startedAtRef.current =
      status === 'ready' && quizzes.length > 0 ? nowMs() : null;
    setIndex(0);
    setSelectedId(null);
    setChecked(false);
    setLocalCorrect(0);
    setAnswers([]);
    setFinished(false);
    setSaved(false);
    setScore({ correctCount: 0, questionCount: 0 });
    setSubmitFailed(false);
  }, [nowMs, quizzes.length, scopeKey, status]);

  // Begin timing once quizzes actually load so loading duration is never counted.
  useEffect(() => {
    if (
      startedAtRef.current === null &&
      status === 'ready' &&
      quizzes.length > 0
    ) {
      startedAtRef.current = nowMs();
    }
  }, [nowMs, quizzes.length, status]);

  const { isLocked, run } = useSubmitLock({
    onError: () => setSubmitFailed(true),
  });

  const showFeedback = onSubmitAttempt === undefined;
  const safeIndex =
    quizzes.length > 0 ? Math.min(index, quizzes.length - 1) : 0;
  const currentQuiz = quizzes[safeIndex];
  const optionsDisabled = checked || isLocked;

  const finishWithAnswers = (
    nextAnswers: readonly EducationQuizAnswer[],
    nextLocalCorrect: number
  ) => {
    if (!onSubmitAttempt) {
      setScore({
        correctCount: nextLocalCorrect,
        questionCount: quizzes.length,
      });
      setSaved(false);
      setSubmitFailed(false);
      setFinished(true);
      return;
    }

    setSubmitFailed(false);
    const startMs = startedAtRef.current ?? nowMs();
    const rawElapsed = Math.max(0, Math.floor((nowMs() - startMs) / 1000));
    const clampedSeconds = Math.min(MAX_QUIZ_DURATION_SECONDS, rawElapsed);

    run(async () => {
      const result = await onSubmitAttempt(nextAnswers, clampedSeconds);
      setScore(result);
      setSaved(true);
      setFinished(true);
    });
  };

  const handlePrimaryAction = () => {
    if (!currentQuiz) return;

    if (showFeedback) {
      if (!checked) {
        if (!selectedId) return;
        const isCorrect = currentQuiz.options.some(
          (opt) => opt.id === selectedId && opt.isCorrect
        );
        setChecked(true);
        if (isCorrect) setLocalCorrect((prev) => prev + 1);
        setAnswers((prev) => [
          ...prev,
          { quizId: currentQuiz.id, optionId: selectedId },
        ]);
        return;
      }

      if (safeIndex + 1 >= quizzes.length) {
        finishWithAnswers(answers, localCorrect);
        return;
      }
      setIndex(safeIndex + 1);
      setSelectedId(null);
      setChecked(false);
      return;
    }

    if (!selectedId) return;
    const nextAnswers: readonly EducationQuizAnswer[] = [
      ...answers,
      { quizId: currentQuiz.id, optionId: selectedId },
    ];
    setAnswers(nextAnswers);
    if (safeIndex + 1 >= quizzes.length) {
      finishWithAnswers(nextAnswers, localCorrect);
      return;
    }
    setIndex(safeIndex + 1);
    setSelectedId(null);
  };

  const effectiveStatus: ScreenStatus =
    status === 'ready' && quizzes.length === 0 ? 'empty' : status;

  return (
    <Screen
      title={m.educationLibraryQuizzesLabel}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={quizzes.length > 0}
        errorBanner={errorBanner}
        emptyIcon="checkbox-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.educationLibraryQuizzesLabel,
          emptyDescription: m.educationEmptyQuizzes,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {submitFailed ? (
          <View style={styles.center}>
            <ErrorState
              title={m.commonSomethingWentWrong}
              retryLabel={m.commonRetry}
              onRetry={() => finishWithAnswers(answers, localCorrect)}
              testID="quiz-practice-submit-error"
            />
          </View>
        ) : finished ? (
          <View style={styles.center}>
            <EmptyState
              icon="checkmark-circle-outline"
              tone="green"
              title={formatMessage(
                m.educationQuizScore,
                {
                  correct: score.correctCount,
                  total: score.questionCount,
                },
                locale
              )}
              description={
                saved ? m.educationQuizSaved : m.educationQuizLocalNote
              }
              testID="quiz-practice-result"
            />
          </View>
        ) : currentQuiz ? (
          <ScrollView
            contentContainerStyle={{
              padding: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
              gap: theme.space['3'],
            }}
          >
            <Text variant="small" tone="muted" testID="quiz-practice-position">
              {formatMessage(
                m.educationQuizScore,
                {
                  correct: safeIndex + 1,
                  total: quizzes.length,
                },
                locale
              )}
            </Text>
            <Text variant="heading">{currentQuiz.question}</Text>
            <View style={{ gap: theme.space['2'] }}>
              {currentQuiz.options.map((option) => {
                const isSelected = option.id === selectedId;
                const feedback =
                  !checked || !showFeedback
                    ? null
                    : option.isCorrect
                      ? m.educationQuizCorrect
                      : isSelected
                        ? m.educationQuizIncorrect
                        : null;

                return (
                  <Pressable
                    key={option.id}
                    testID={`quiz-option-${option.id}`}
                    disabled={optionsDisabled}
                    accessibilityRole="radio"
                    accessibilityLabel={
                      feedback ? `${option.value}, ${feedback}` : option.value
                    }
                    accessibilityState={{
                      checked: isSelected,
                      selected: isSelected,
                      disabled: optionsDisabled,
                    }}
                    onPress={() => {
                      if (!optionsDisabled) setSelectedId(option.id);
                    }}
                    style={[
                      styles.option,
                      {
                        minHeight: theme.mobile.listRowMinHeight,
                        padding: theme.space['3'],
                        borderRadius: theme.radius.lg,
                        borderColor: isSelected
                          ? theme.colors.primary
                          : theme.colors.border,
                        backgroundColor: isSelected
                          ? theme.colors.accent
                          : theme.colors.surface,
                      },
                    ]}
                  >
                    <Text variant="ui">{option.value}</Text>
                    {feedback ? (
                      <Text
                        variant="small"
                        tone={option.isCorrect ? 'green' : 'destructive'}
                      >
                        {feedback}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
            <Button
              label={
                showFeedback && !checked ? m.educationQuizCheck : m.commonNext
              }
              disabled={(!checked && !selectedId) || isLocked}
              loading={isLocked}
              onPress={handlePrimaryAction}
              fullWidth
              testID="quiz-practice-action"
            />
          </ScrollView>
        ) : null}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center' },
  option: { borderWidth: 1, justifyContent: 'center', gap: 4 },
});
