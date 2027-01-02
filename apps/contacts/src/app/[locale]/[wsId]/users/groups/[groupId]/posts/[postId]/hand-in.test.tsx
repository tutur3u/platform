/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import type { HomeworkDetails } from '@tuturuuu/users-core/lib/post-format';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../../messages/en.json';
import type { HandedIn } from './data';
import { HomeworkEditor } from './homework-editor';
import { completeResults } from './homework-results';

const api = vi.hoisted(() => ({ save: vi.fn(), toast: vi.fn() }));
const extras = vi.hoisted(() => ({ enabled: true }));
vi.mock('@/lib/education-extras', () => ({
  get CONTACTS_EDUCATION_EXTRAS() {
    return extras.enabled;
  },
}));
vi.mock('@tuturuuu/internal-api/posts', () => ({
  updateUserGroupPost: api.save,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: api.toast, success: vi.fn() },
}));
vi.mock('../../post-text', () => ({
  PostTextEditor: () => null,
  PostTextView: () => null,
}));
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);

const first = '55555555-5555-4555-8555-555555555551';
const second = '55555555-5555-4555-8555-555555555552';
const question = (id: string, title: string) => ({
  id,
  title,
  description: null,
  max_score: null,
});
const items = [question(first, 'Write'), question(second, 'Speak')];
const deadline = '2026-12-28T13:00:00.000Z';
const asked: HomeworkDetails = {
  note: null,
  items: {},
  deadline,
  hand_in: {
    [first]: { image: { min: 1, max: 3, types: ['image/png'] } },
    [second]: {
      video: { min: 0, max: 2, minutes: 3 },
      text: { required: true },
    },
  },
};

const show = (details: HomeworkDetails, handedIn?: HandedIn) => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <HomeworkEditor
          canUpdate
          details={details}
          groupId="group"
          handedIn={handedIn}
          items={items}
          postId="post"
          wsId="ws"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
};
const fields = (number: number) =>
  within(
    screen.getByRole('group', { name: `To hand in for question ${number}` })
  );
const press = (
  name: string,
  where: typeof screen | ReturnType<typeof fields> = screen
) => fireEvent.click(where.getByRole('button', { name }));
const saved = async () => {
  press('Save');
  await waitFor(() => expect(api.save).toHaveBeenCalledOnce());
  return api.save.mock.calls[0]?.[3].homework_details;
};

beforeEach(() => {
  extras.enabled = true;
  api.toast.mockReset();
  api.save.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

describe('homework to hand in', () => {
  it('asks each question for its own kinds and counts', async () => {
    show({ note: null, items: {} });
    press('Edit homework');
    press('Photos', fields(1));
    fireEvent.change(fields(1).getByLabelText('Photos: at most'), {
      target: { value: '5' },
    });
    press('Videos', fields(2));
    press('Written answer', fields(2));
    press('Do not ask for Videos', fields(2));
    expect(await saved()).toEqual({
      note: null,
      items: {},
      hand_in: {
        [first]: { image: { min: 1, max: 5 } },
        [second]: { text: { required: true } },
      },
    });
  });

  it('asks for nothing while the expanded features are off', async () => {
    extras.enabled = false;
    show({ note: null, items: {} });
    press('Edit homework');
    expect(screen.queryByRole('group', { name: /^To hand in/ })).toBeNull();
    expect(await saved()).toEqual({ note: null, items: {} });
  });

  it('limits the formats, and keeps at least one', async () => {
    show({ note: null, items: {} });
    press('Edit homework');
    press('Videos', fields(1));
    press('Videos: advanced', fields(1));
    fireEvent.click(fields(1).getByLabelText('MOV'));
    expect(fields(1).getByLabelText('MP4').hasAttribute('disabled')).toBe(true);
    fireEvent.change(fields(1).getByLabelText('Minutes at most'), {
      target: { value: '1' },
    });
    expect((await saved()).hand_in[first]).toEqual({
      video: { min: 1, max: 1, minutes: 1, types: ['video/mp4'] },
    });
  });

  it('shows what was asked and keeps it when other parts are edited', async () => {
    show(asked);
    expect(screen.getByText('To hand in: 1 to 3 photos (PNG)')).toBeTruthy();
    expect(
      screen.getByText(
        'To hand in: up to 2 videos (up to 3 minutes each); a written answer'
      )
    ).toBeTruthy();
    expect(screen.getByText(/^Hand in by 12\/28\/26, 8:00/)).toBeTruthy();
    press('Edit homework');
    expect(await saved()).toEqual(asked);
  });

  it('lets a day picked without a time last until its end', async () => {
    show({ note: null, items: {} });
    press('Edit homework');
    press('Open date and time picker');
    fireEvent.click(screen.getByRole('button', { name: /^Today, / }));
    const due = new Date((await saved()).deadline);
    const at = new Intl.DateTimeFormat('en-GB', {
      timeStyle: 'short',
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(due);
    expect(at).toBe('23:59');
    expect(due.getTime()).toBeGreaterThan(Date.now());
  });

  it('warns once work was handed in and keeps its questions', async () => {
    show(asked, {
      items: [second],
      returns: {},
      times: { sam: deadline },
      timeZone: 'Asia/Ho_Chi_Minh',
    });
    press('Edit homework');
    expect(
      screen.getByText(/^1 student has handed this homework in/)
    ).toBeTruthy();
    const removes = screen.getAllByRole('button', { name: /^Remove/ });
    expect(removes.map((button) => button.hasAttribute('disabled'))).toEqual([
      false,
      true,
    ]);
    api.save.mockRejectedValue(
      new InternalApiError('refused', 409, 'homework_handed_in')
    );
    await saved();
    await waitFor(() =>
      expect(api.toast).toHaveBeenCalledWith(
        'Not saved: a question that students have handed in cannot be removed.'
      )
    );
  });

  it('leaves work still to come unknown instead of undone', () => {
    const undone = { completed: false, score: null };
    expect(
      completeResults(items, {}, { [first]: { pdf: { min: 1, max: 1 } } })
    ).toEqual({
      [second]: undone,
    });
    expect(completeResults(items, { [first]: undone }, asked.hand_in)).toEqual({
      [first]: undone,
    });
  });
});
