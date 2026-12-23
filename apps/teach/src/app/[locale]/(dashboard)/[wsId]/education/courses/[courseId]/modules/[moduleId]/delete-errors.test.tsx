import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../../../../messages/en.json';
import ClientFlashcards from './flashcards/client-flashcards';
import ClientQuizzes from './quizzes/client-quizzes';

const mocks = vi.hoisted(() => ({
  deleteFlashcard: vi.fn(),
  deleteQuiz: vi.fn(),
  refresh: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/education', () => ({
  deleteWorkspaceFlashcard: mocks.deleteFlashcard,
  deleteWorkspaceQuiz: mocks.deleteQuiz,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock('react-quizlet-flashcard', () => ({ Flashcard: () => null }));
vi.mock('../../../../flashcards/form', () => ({ default: () => null }));
vi.mock('./quizzes/dynamic-form', () => ({ default: () => null }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function confirmDelete() {
  fireEvent.click(
    await screen.findByRole('button', { name: en.common.delete })
  );
  fireEvent.click(
    await screen.findByRole('button', { name: en.common.continue })
  );
}

it.each([
  {
    kind: 'quiz',
    request: mocks.deleteQuiz,
    view: (
      <ClientQuizzes
        moduleId="module"
        quizzes={[{ id: 'item', question: 'Is water wet?' }]}
        wsId="center"
      />
    ),
  },
  {
    kind: 'flashcard',
    request: mocks.deleteFlashcard,
    view: (
      <ClientFlashcards
        cards={[
          {
            back: 'Back',
            backHTML: <p>Back</p>,
            front: 'Front',
            frontHTML: <p>Front</p>,
            id: 'item',
          },
        ]}
        moduleId="module"
        wsId="center"
      />
    ),
  },
])(
  'shows one message when a $kind cannot be deleted and deletes it on the next try',
  async ({ request, view }) => {
    request
      .mockRejectedValueOnce(new Error('server detail'))
      .mockResolvedValueOnce(undefined);
    render(
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        {view}
      </NextIntlClientProvider>
    );

    await confirmDelete();

    await waitFor(() =>
      expect(mocks.toastError.mock.calls).toEqual([
        [
          en['settings-account']['error-occurred'],
          { description: en['settings-account']['please-try-again'] },
        ],
      ])
    );
    expect(mocks.refresh).not.toHaveBeenCalled();

    await confirmDelete();

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
    expect(request.mock.calls).toEqual([
      ['center', 'item'],
      ['center', 'item'],
    ]);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
  }
);
