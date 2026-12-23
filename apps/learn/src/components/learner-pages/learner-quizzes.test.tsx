import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import { LearnerQuizzes } from './learner-quizzes';

const mocks = vi.hoisted(() => ({
  reset: vi.fn(),
  submit: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  resetTulearnQuizSubmissions: mocks.reset,
  submitTulearnQuizAnswer: mocks.submit,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError },
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ courseId: 'course', wsId: 'center' }),
}));

vi.mock('./shared', () => ({
  SurfaceCard: ({ children }: ComponentProps<'div'>) => <div>{children}</div>,
  useStudentId: () => 'student',
}));

const choiceQuiz = {
  id: 'choice',
  question: 'Is water wet?',
  score: 5,
  type: 'true_false',
};
const writtenQuiz = {
  id: 'written',
  question: 'Describe the water cycle.',
  score: 5,
  type: 'paragraph',
};
const choiceSubmission = {
  answer: true,
  is_correct: true,
  quiz_id: 'choice',
  selected_option_id: null,
};

function showQuizzes(props: Partial<ComponentProps<typeof LearnerQuizzes>>) {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <LearnerQuizzes
          isQuizScorePublished
          moduleId="module"
          quizzes={[choiceQuiz]}
          {...props}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return invalidate;
}

const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>('button', { name });
const submitButton = () => button(en.courses.quizSubmitAnswer);
const retryButton = () => button(en.courses.quizRetryPractice);

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps the chosen answer after a failed submit and submits it again', async () => {
  mocks.submit
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ correct_answer: null, is_correct: true });
  showQuizzes({});

  fireEvent.click(button(en.courses.quizTrue));
  fireEvent.click(submitButton());

  await waitFor(() =>
    expect(mocks.toastError.mock.calls).toEqual([[en.courses.saveError]])
  );
  await waitFor(() => expect(submitButton().disabled).toBe(false));
  expect(button(en.courses.quizTrue).getAttribute('aria-pressed')).toBe('true');

  fireEvent.click(submitButton());

  expect(await screen.findByText(en.courses.quizCorrect)).toBeTruthy();
  expect(mocks.submit).toHaveBeenCalledTimes(2);
  expect(mocks.submit).toHaveBeenLastCalledWith(
    'center',
    'course',
    'module',
    { answer: true, quizId: 'choice', selectedOptionId: null },
    'student'
  );
  expect(mocks.toastError).toHaveBeenCalledTimes(1);
});

it('keeps the written answer after a failed submit and submits it again', async () => {
  mocks.submit
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ correct_answer: null, is_correct: null });
  showQuizzes({ quizzes: [writtenQuiz] });
  const response = screen.getByPlaceholderText<HTMLTextAreaElement>(
    en.courses.yourResponse
  );

  fireEvent.change(response, { target: { value: 'Rain and rivers' } });
  fireEvent.click(submitButton());

  await waitFor(() =>
    expect(mocks.toastError.mock.calls).toEqual([[en.courses.saveError]])
  );
  await waitFor(() => expect(submitButton().disabled).toBe(false));
  expect(response.value).toBe('Rain and rivers');

  fireEvent.click(submitButton());

  expect(await screen.findByText(en.courses.quizResponseRecorded)).toBeTruthy();
  expect(mocks.submit.mock.calls[1]?.[3]).toEqual({
    answer: { text: 'Rain and rivers' },
    quizId: 'written',
    selectedOptionId: null,
  });
});

it('shows the result page after a successful submit', async () => {
  mocks.submit.mockResolvedValueOnce({
    correct_answer: null,
    is_correct: true,
  });
  showQuizzes({});

  fireEvent.click(button(en.courses.quizTrue));
  fireEvent.click(submitButton());
  fireEvent.click(
    await screen.findByRole('button', { name: en.courses.quizFinishPractice })
  );

  expect(screen.getByText(en.courses.done)).toBeTruthy();
  expect(mocks.submit).toHaveBeenCalledTimes(1);
  expect(mocks.toastError).not.toHaveBeenCalled();
});

it('keeps the result page after a failed retry and allows another one', async () => {
  mocks.reset
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined);
  const invalidate = showQuizzes({ submissions: [choiceSubmission] });

  fireEvent.click(retryButton());

  await waitFor(() =>
    expect(mocks.toastError.mock.calls).toEqual([
      [en['settings-account']['error-occurred']],
    ])
  );
  await waitFor(() => expect(retryButton().disabled).toBe(false));
  expect(screen.getByText(en.courses.done)).toBeTruthy();
  expect(screen.queryByText(choiceQuiz.question)).toBeNull();
  expect(invalidate).not.toHaveBeenCalled();

  fireEvent.click(retryButton());

  expect(await screen.findByText(choiceQuiz.question)).toBeTruthy();
  expect(mocks.reset).toHaveBeenCalledTimes(2);
  expect(mocks.toastError).toHaveBeenCalledTimes(1);
});

it('sends one request for a double click on Retry and starts over', async () => {
  let finish = () => {};
  mocks.reset.mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  const invalidate = showQuizzes({ submissions: [choiceSubmission] });

  fireEvent.click(retryButton());
  fireEvent.click(retryButton());

  expect(mocks.reset.mock.calls).toEqual([
    ['center', 'course', 'module', 'student'],
  ]);
  expect(retryButton().disabled).toBe(true);
  expect(retryButton().getAttribute('aria-busy')).toBe('true');

  await act(async () => finish());

  expect(screen.getByText(choiceQuiz.question)).toBeTruthy();
  expect(submitButton().disabled).toBe(true);
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: [
      'tulearn',
      'center',
      'student',
      'course-module',
      'course',
      'module',
    ],
  });
  expect(mocks.toastError).not.toHaveBeenCalled();
});
