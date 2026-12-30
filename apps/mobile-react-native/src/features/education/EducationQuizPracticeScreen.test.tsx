import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { EducationQuizPracticeScreen } from './EducationQuizPracticeScreen';
import type { EducationQuiz } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const QUIZZES: readonly EducationQuiz[] = [
  {
    id: 'q-1',
    question: '2 + 2?',
    options: [
      { id: 'o-1', value: '4', isCorrect: true },
      { id: 'o-2', value: '5', isCorrect: false },
    ],
  },
  {
    id: 'q-2',
    question: 'Capital of France?',
    options: [
      { id: 'o-3', value: 'Paris', isCorrect: true },
      { id: 'o-4', value: 'Lyon', isCorrect: false },
    ],
  },
];

describe('EducationQuizPracticeScreen', () => {
  it('exposes radio accessibilityLabel and checked state, disables options while submitting, and clamps shrinking quizzes', async () => {
    let resolveSubmit:
      | ((res: { correctCount: number; questionCount: number }) => void)
      | undefined;
    const onSubmitAttempt = jest.fn(
      () =>
        new Promise<{ correctCount: number; questionCount: number }>((res) => {
          resolveSubmit = res;
        })
    );

    const { getByTestId, rerender } = await wrap(
      <EducationQuizPracticeScreen
        status="ready"
        quizzes={[QUIZZES[0]!]}
        onSubmitAttempt={onSubmitAttempt}
      />
    );

    const opt = getByTestId('quiz-option-o-1');
    expect(opt.props.accessibilityLabel).toBe('4');
    expect(opt.props.accessibilityState).toEqual(
      expect.objectContaining({ checked: false })
    );

    await fireEvent.press(opt);
    expect(getByTestId('quiz-option-o-1').props.accessibilityState).toEqual(
      expect.objectContaining({ checked: true })
    );

    await fireEvent.press(getByTestId('quiz-practice-action'));
    expect(getByTestId('quiz-option-o-1').props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true })
    );
    resolveSubmit?.({ correctCount: 1, questionCount: 1 });

    const { getByTestId: getShrinkId, rerender: rerenderShrink } = await wrap(
      <EducationQuizPracticeScreen status="ready" quizzes={QUIZZES} />
    );
    await fireEvent.press(getShrinkId('quiz-option-o-1'));
    await fireEvent.press(getShrinkId('quiz-practice-action'));
    await fireEvent.press(getShrinkId('quiz-practice-action'));
    await rerenderShrink(
      <ThemeProvider mode="light">
        <EducationQuizPracticeScreen status="ready" quizzes={[QUIZZES[0]!]} />
      </ThemeProvider>
    );
    expect(getShrinkId('quiz-practice-position')).toBeTruthy();
    void rerender;
  });

  it('starts duration clock only after quizzes finish loading', async () => {
    let now = 1_000;
    const onSubmitAttempt = jest
      .fn()
      .mockResolvedValue({ correctCount: 1, questionCount: 1 });

    const { getByTestId, rerender } = await wrap(
      <EducationQuizPracticeScreen
        status="loading"
        quizzes={[]}
        nowMs={() => now}
        onSubmitAttempt={onSubmitAttempt}
      />
    );

    now = 61_000;
    await rerender(
      <ThemeProvider mode="light">
        <EducationQuizPracticeScreen
          status="ready"
          quizzes={[QUIZZES[0]!]}
          nowMs={() => now}
          onSubmitAttempt={onSubmitAttempt}
        />
      </ThemeProvider>
    );

    now = 66_000;
    await fireEvent.press(getByTestId('quiz-option-o-1'));
    await fireEvent.press(getByTestId('quiz-practice-action'));
    expect(onSubmitAttempt).toHaveBeenCalledWith(
      [{ quizId: 'q-1', optionId: 'o-1' }],
      5
    );
  });
});
