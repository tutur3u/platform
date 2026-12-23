// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AgendaDetails from './agenda-details';

const mocks = vi.hoisted(() => ({ updateMeetPlan: vi.fn() }));

vi.mock('@tuturuuu/internal-api', () => ({
  updateMeetPlan: mocks.updateMeetPlan,
}));
vi.mock('@tuturuuu/ui/hooks/time-blocking-provider', () => ({
  useTimeBlocking: () => ({ user: { id: 'viewer' } }),
}));
vi.mock('@tuturuuu/ui/text-editor/editor', () => ({
  RichTextEditor: ({
    content,
    onChange,
    readOnly,
  }: {
    content: { text?: string } | null;
    onChange?: (content: { text: string }) => void;
    readOnly: boolean;
  }) => (
    <textarea
      onChange={(event) => onChange?.({ text: event.target.value })}
      readOnly={readOnly}
      value={content?.text ?? ''}
    />
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const ERROR = 'meet-together-plan-details.cant_update_plan_right_now';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('shows a failed save and keeps the editor open with its text', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.updateMeetPlan.mockRejectedValueOnce(new Error('offline'));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgendaDetails plan={{ id: 'plan' }} />
    </QueryClientProvider>
  );
  fireEvent.click(
    screen.getByRole('button', {
      name: 'meet-together-plan-details.add_agenda',
    })
  );
  const editor = screen.getByRole<HTMLTextAreaElement>('textbox');
  fireEvent.change(editor, { target: { value: 'Welcome' } });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));

  expect((await screen.findByRole('alert')).textContent).toBe(ERROR);
  expect(editor.value).toBe('Welcome');
  expect(editor.readOnly).toBe(false);

  mocks.updateMeetPlan.mockResolvedValueOnce({ plan: { id: 'plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'common.save' })).toBeNull()
  );
  expect(mocks.updateMeetPlan).toHaveBeenLastCalledWith('plan', {
    agenda_content: { text: 'Welcome' },
  });
});
