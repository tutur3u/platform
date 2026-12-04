// @vitest-environment jsdom
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { PollsView } from '@tuturuuu/realtime/meet/room-polls';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/meet/messages/en.json';
import { MeetToolProvider } from '../context';
import { PollsToolPanel } from './polls-tool-panel';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const send = vi.hoisted(() => vi.fn());
const view = vi.hoisted(() => ({ current: null as PollsView | null }));
vi.mock('../../lib/polls-client', () => ({
  sendPollAction: send,
  pollsKey: () => ['polls'],
  notifyPollMutation: () => {},
  pollExportUrl: (_meeting: string, _poll: string, format: string) =>
    `/polls?format=${format}`,
  useCallPolls: () =>
    useQuery({
      queryKey: ['polls'],
      queryFn: () => view.current as PollsView,
      initialData: view.current as PollsView,
    }),
}));

const m = en.meet.call.polls;
type Poll = PollsView['polls'][number];
const single = {
  id: '00000000-0000-4000-8000-000000000010',
  kind: 'poll',
  status: 'active',
  type: 'single_choice',
  options: [
    { id: 'a', label: 'Pho' },
    { id: 'b', label: 'Banh mi' },
  ],
  anonymous: false,
  question: 'Lunch?',
  resultsVisible: false,
  myResponse: null,
  results: null,
} satisfies Poll;
const multi = {
  ...single,
  type: 'multiple_choice',
  maxChoices: 2,
  options: [...single.options, { id: 'c', label: 'Com tam' }],
} satisfies Poll;
const results = {
  responseCount: 4,
  tally: [
    { label: 'Pho', count: 3 },
    { label: 'Banh mi', count: 1 },
  ],
};

function renderPanel(data: PollsView) {
  view.current = data;
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <QueryClientProvider client={new QueryClient()}>
        <MeetToolProvider
          value={{
            meetingId: 'meeting',
            accountId: 'person',
            requiresAccount: false,
            canManage: data.canManage,
            enabled: true,
            close: () => {},
          }}
        >
          <PollsToolPanel />
        </MeetToolProvider>
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}

afterEach(() => {
  cleanup();
  send.mockReset();
});

it('shows a single-choice ballot as radios without a selection limit', () => {
  renderPanel({ canManage: false, polls: [single] });
  // The poll list toggle holds radios too; these count the ballot's.
  expect(
    within(screen.getByRole('article')).getAllByRole('radio')
  ).toHaveLength(2);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText(/Choose up to/)).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Banh mi' }));
  expect(screen.getByRole('radio', { name: 'Banh mi' })).toHaveProperty(
    'ariaChecked',
    'true'
  );
});

it('counts multiple-choice selections and locks the rest at the limit', () => {
  renderPanel({ canManage: false, polls: [multi] });
  expect(within(screen.getByRole('article')).queryByRole('radio')).toBeNull();
  expect(screen.getByText('Choose up to 2')).toBeTruthy();
  expect(screen.getByText('0 of 2 selected')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Pho' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Com tam' }));
  expect(screen.getByText('2 of 2 selected')).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: 'Banh mi' })).toHaveProperty(
    'disabled',
    true
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'Pho' }));
  expect(screen.getByRole('checkbox', { name: 'Banh mi' })).toHaveProperty(
    'disabled',
    false
  );
});

it('collapses a recorded response and reopens it to change', () => {
  renderPanel({
    canManage: false,
    polls: [
      {
        ...multi,
        myResponse: { type: 'multiple_choice', optionIds: ['a', 'c'] },
      },
    ],
  });
  const status = screen.getByRole('status');
  expect(within(status).getByText(m.submitted)).toBeTruthy();
  expect(within(status).getByText('Pho, Com tam')).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: m.change_response }));
  expect(screen.getByRole('checkbox', { name: 'Pho' })).toHaveProperty(
    'ariaChecked',
    'true'
  );
  expect(screen.getByRole('button', { name: m.update_vote })).toBeTruthy();
});

it('gives attendees the ballot and no host controls', () => {
  renderPanel({ canManage: false, polls: [single] });
  expect(screen.getByRole('button', { name: m.vote })).toBeTruthy();
  for (const name of [m.close_poll, m.show_room, m.new_poll])
    expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByRole('button', { name: /More actions for/ })).toBeNull();
  expect(screen.getByText(m.results_hidden)).toBeTruthy();
});

it('gives hosts live results and grouped controls instead of a ballot', async () => {
  send.mockResolvedValue({});
  renderPanel({ canManage: true, polls: [{ ...single, results }] });
  expect(within(screen.getByRole('article')).queryByRole('radio')).toBeNull();
  expect(
    screen.getByText(
      (_, element) =>
        element?.tagName === 'P' && element.textContent === '4 responses'
    )
  ).toBeTruthy();
  expect(screen.getByText('75% · 3')).toBeTruthy();
  expect(screen.getByText('25% · 1')).toBeTruthy();
  const showResults = screen.getByRole('button', { name: m.show_room });
  fireEvent.click(showResults);
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('meeting', {
      action: 'visibility',
      pollId: single.id,
      resultsVisible: true,
    })
  );
  await waitFor(() => expect(showResults).toHaveProperty('disabled', false));
  // A host votes only on request, from the poll's menu.
  fireEvent.keyDown(
    screen.getByRole('button', { name: 'More actions for “Lunch?”' }),
    { key: 'Enter' }
  );
  fireEvent.click(await screen.findByRole('menuitem', { name: m.vote_too }));
  await waitFor(() =>
    expect(
      within(screen.getByRole('article')).getAllByRole('radio')
    ).toHaveLength(2)
  );
});

it('deletes only after the confirm dialog', async () => {
  send.mockResolvedValue({});
  renderPanel({ canManage: true, polls: [{ ...single, results }] });
  fireEvent.keyDown(
    screen.getByRole('button', { name: 'More actions for “Lunch?”' }),
    { key: 'Enter' }
  );
  const menu = await screen.findByRole('menu');
  expect(within(menu).getByText(m.export_csv)).toBeTruthy();
  expect(within(menu).getByText(m.mira_summarize)).toBeTruthy();
  fireEvent.click(within(menu).getByRole('menuitem', { name: m.delete }));
  const dialog = await screen.findByRole('alertdialog');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: m.delete }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith('meeting', {
      action: 'delete',
      pollId: single.id,
    })
  );
});

it('switches composer formats with the segmented control', () => {
  renderPanel({ canManage: true, polls: [] });
  expect(screen.getAllByText(en.meet.mira_adults.notice)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: m.new_poll }));
  expect(screen.getByRole('radio', { name: m.single_choice })).toHaveProperty(
    'ariaChecked',
    'true'
  );
  expect(screen.queryByLabelText(m.max_choices)).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: m.multiple_choice }));
  expect(screen.getByLabelText(m.max_choices)).toHaveProperty('value', '2');
  fireEvent.click(screen.getByRole('radio', { name: m.long_answer }));
  expect(screen.queryByLabelText('Choice 1')).toBeNull();
  expect(screen.queryByLabelText(m.max_choices)).toBeNull();
  expect(screen.getByLabelText(m.model_answer)).toHaveProperty(
    'placeholder',
    m.placeholder_model_answer
  );
});
