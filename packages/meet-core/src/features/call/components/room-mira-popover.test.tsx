// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { RoomMiraConsent } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const api = vi.hoisted(() => ({
  read: vi.fn(),
  choose: vi.fn(),
  confirm: vi.fn(),
  transcript: vi.fn(),
  notice: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  readRoomMiraConsent: api.read,
  setRoomMiraChoice: api.choose,
  confirmMeetMiraAccount: api.confirm,
  readMeetTranscriptConsent: api.transcript,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { message: api.notice } }));
vi.mock('../prejoin/prejoin-context', () => ({ useMeetUxV2: () => true }));
vi.mock('../../live-assistant/mira-consent-box', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../live-assistant/mira-consent-box')
  >()),
  hashMiraConsentText: async () => 'a'.repeat(64),
}));

import { RoomMiraNotice, roomMiraConsentKey } from './room-mira-notice';

const m = messages.meet.mira_consent;
const base = {
  available: true,
  version: 'v',
  acceptance: {
    revision: 1,
    acceptorName: 'Lan',
    capabilities: ['chat'],
    acceptedAt: 1,
    accountConfirmationRequired: true,
  },
  accountConfirmation: 'required',
  choice: null,
  lastChoice: null,
  pausing: false,
  ready: false,
  canAccept: false,
  noticeMode: 'room',
  status: { active: true, included: 0, admitted: 2 },
  boxTickedByDefault: true,
} satisfies RoomMiraConsent;

type View = Extract<RoomMiraConsent, { available: true }>;

function show(view: View, meetingId = 'room', guest = false) {
  api.read.mockResolvedValue(view);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <RoomMiraNotice
          meetingId={meetingId}
          accountId={guest ? undefined : 'account'}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return (next: View) => {
    api.read.mockResolvedValue(next);
    act(() => client.setQueryData(roomMiraConsentKey(meetingId), next));
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.transcript.mockResolvedValue({ available: false });
});
afterEach(cleanup);

const promptTitle = m.indicator_on.replace('{name}', 'Lan');
const promptOptions = expect.objectContaining({
  description: `${m.choice_prompt} ${m.room_notice}`,
  action: { label: m.choice_prompt_action, onClick: expect.any(Function) },
});

it('uses one confirmation and leaves Mira off until the person turns it on', async () => {
  const confirmed: View = { ...base, accountConfirmation: 'confirmed' };
  api.confirm.mockResolvedValue(confirmed);
  api.choose.mockImplementation(
    async (_id, input: { acceptanceRevision: number }) => ({
      ...confirmed,
      acceptance: { ...base.acceptance, revision: input.acceptanceRevision },
      choice: 'on',
      lastChoice: 'on',
    })
  );
  const update = show(base);
  await screen.findByRole('dialog', { name: m.account_title });
  expect(screen.getAllByText(m.account_statement)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: m.confirm }));
  await waitFor(() =>
    expect(api.confirm).toHaveBeenCalledWith('room', 'account', 'en')
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  // The confirmation alone never turns Mira on; the person is asked.
  await waitFor(() =>
    expect(api.notice).toHaveBeenCalledWith(promptTitle, promptOptions)
  );
  expect(api.choose).not.toHaveBeenCalled();
  act(() => api.notice.mock.calls[0]?.[1].action.onClick());
  const control = await screen.findByRole('switch', {
    name: m.personal_switch,
  });
  expect(control.getAttribute('aria-checked')).toBe('false');
  expect(screen.getByText(m.room_notice)).toBeTruthy();
  fireEvent.click(control);
  await waitFor(() =>
    expect(api.choose).toHaveBeenCalledWith(
      'room',
      expect.objectContaining({ choice: 'on', source: 'toggle' })
    )
  );
  // A later host activation asks again rather than carrying the on over.
  api.choose.mockClear();
  update({ ...confirmed, acceptance: { ...base.acceptance, revision: 2 } });
  await waitFor(() =>
    expect(
      screen
        .getByRole('switch', { name: m.personal_switch })
        .getAttribute('aria-checked')
    ).toBe('false')
  );
  expect(api.choose).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog', { name: m.account_title })).toBeNull();
  expect(api.confirm).toHaveBeenCalledOnce();
});

it('shows one compact status row and reserves the host section for hosts', async () => {
  const on: View = {
    ...base,
    accountConfirmation: 'confirmed',
    choice: 'on',
    lastChoice: 'on',
  };
  const update = show(on);
  fireEvent.click(
    await screen.findByRole('button', { name: messages.meet.live.title })
  );
  expect(
    screen.getAllByText(m.status_by.replace('{name}', 'Lan'))
  ).toHaveLength(1);
  expect(screen.queryByText(m.you_on)).toBeNull();
  expect(screen.queryByRole('region', { name: m.host_section })).toBeNull();
  update({ ...on, canAccept: true });
  expect(
    await screen.findByRole('region', { name: m.host_section })
  ).toBeTruthy();
  // A visible scope sets it apart from the personal switch.
  expect(
    screen.getByRole('region', { name: m.host_section }).textContent
  ).toContain(m.host_switch_scope);
  // One stable name; the checked state says whether Mira is on.
  expect(
    screen
      .getByRole('switch', { name: m.host_switch })
      .getAttribute('aria-checked')
  ).toBe('true');
});

it('tells only the host that each person turns Mira on for themselves', async () => {
  const off: View = { ...base, accountConfirmation: 'confirmed' };
  const update = show(off);
  fireEvent.click(
    await screen.findByRole('button', { name: messages.meet.live.title })
  );
  expect(screen.queryByText(m.host_each_person)).toBeNull();
  // The person's own state is announced with the room status.
  expect(
    screen
      .getAllByRole('status')
      .some((status) => status.textContent?.includes(m.status_off_for_you))
  ).toBe(true);
  update({ ...off, canAccept: true });
  const host = await screen.findByRole('region', { name: m.host_section });
  expect(within(host).getByText(m.host_each_person)).toBeTruthy();
  // Reaching the switch directly still says each person opts in.
  const described = within(host)
    .getByRole('switch', { name: m.host_switch })
    .getAttribute('aria-describedby');
  expect(described && document.getElementById(described)?.textContent).toBe(
    m.host_each_person
  );
  update({ ...off, canAccept: true, acceptance: null });
  expect(
    within(
      await screen.findByRole('region', { name: m.host_section })
    ).getByText(m.host_each_person)
  ).toBeTruthy();
});

it('keeps a recorded opt-out and opens the one dialog when the person tries turning Mira on', async () => {
  const update = show({
    ...base,
    lastChoice: 'off',
    accountConfirmation: 'confirmed',
  });
  await screen.findByRole('button', { name: messages.meet.live.title });
  expect(api.choose).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog', { name: m.account_title })).toBeNull();
  update({ ...base, lastChoice: 'off' });
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.live.title })
  );
  fireEvent.click(screen.getByRole('switch', { name: m.personal_switch }));
  expect(
    await screen.findByRole('dialog', { name: m.account_title })
  ).toBeTruthy();
  expect(api.choose).not.toHaveBeenCalled();
});

it.each(['host-on', 'join-while-on'] as const)(
  'asks a confirmed account to choose for %s without turning Mira on',
  async (meetingId) => {
    const confirmed: View = { ...base, accountConfirmation: 'confirmed' };
    const update = show(
      meetingId === 'host-on' ? { ...confirmed, acceptance: null } : confirmed,
      meetingId
    );
    if (meetingId === 'host-on') {
      await waitFor(() => expect(api.read).toHaveBeenCalledWith(meetingId));
      expect(api.notice).not.toHaveBeenCalled();
      update(confirmed);
    }
    await waitFor(() =>
      expect(api.notice).toHaveBeenCalledWith(promptTitle, promptOptions)
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sessionStorage.getItem('mira-choice-prompt:' + meetingId)).toBe('1');
    update({
      ...confirmed,
      status: { active: true, included: 1, admitted: 3 },
    });
    expect(api.notice).toHaveBeenCalledOnce();
    expect(api.choose).not.toHaveBeenCalled();
    act(() => api.notice.mock.calls[0]?.[1].action.onClick());
    expect(
      (
        await screen.findByRole('switch', { name: m.personal_switch })
      ).getAttribute('aria-checked')
    ).toBe('false');
    expect(api.choose).not.toHaveBeenCalled();
  }
);

it('defers on Escape without a choice, a choice prompt or a durable opt-out', async () => {
  show(base, 'deferred');
  await screen.findByRole('dialog', { name: m.account_title });
  expect(api.notice).not.toHaveBeenCalled();
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.choose).not.toHaveBeenCalled();
  expect(api.confirm).not.toHaveBeenCalled();
  // Dismissing the dialog still leaves the participant informed.
  await waitFor(() =>
    expect(api.notice).toHaveBeenCalledWith(
      m.indicator_on.replace('{name}', 'Lan'),
      expect.objectContaining({ description: m.room_notice })
    )
  );
});

it('tells a guest who never asks Mira that Google Gemini may read the room chat', async () => {
  const guest: View = { ...base, accountConfirmation: 'guest' };
  const update = show(guest, 'guest-room', true);
  const statement = m.indicator_on.replace('{name}', 'Lan');
  await waitFor(() =>
    expect(api.notice).toHaveBeenCalledWith(
      statement,
      expect.objectContaining({
        description: m.room_notice,
        action: { label: m.about, onClick: expect.any(Function) },
      })
    )
  );
  expect(m.room_notice).toMatch(/Google Gemini.*chat messages/);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.choose).not.toHaveBeenCalled();
  // The control keeps the notice for assistive tech while it is closed.
  const control = screen.getByRole('button', {
    name: messages.meet.live.title,
  });
  expect(control.textContent).toContain(m.room_notice);
  expect(screen.queryByText(m.room_notice)).toBeNull();
  // About Mira on the notice opens the control, which shows it too.
  act(() => api.notice.mock.calls[0]?.[1].action.onClick());
  expect(await screen.findByText(m.room_notice)).toBeTruthy();
  // Another read of the same acceptance never repeats it; a new one does.
  update({ ...guest, status: { active: true, included: 1, admitted: 3 } });
  expect(api.notice).toHaveBeenCalledOnce();
  update({ ...guest, acceptance: { ...base.acceptance, revision: 2 } });
  await waitFor(() => expect(api.notice).toHaveBeenCalledTimes(2));
  expect(sessionStorage.getItem('mira-room-notice:guest-room')).toBe('2');
});

it('carries the room notice on the choice prompt instead of showing two', async () => {
  const confirmed: View = { ...base, accountConfirmation: 'confirmed' };
  show(confirmed, 'prompt-room');
  await waitFor(() =>
    expect(api.notice).toHaveBeenCalledWith(promptTitle, promptOptions)
  );
  expect(api.notice).toHaveBeenCalledOnce();
  expect(api.choose).not.toHaveBeenCalled();
});

it('keeps the popover compact: no voice picker, and About Mira as a link', async () => {
  show({ ...base, accountConfirmation: 'confirmed', canAccept: true });
  fireEvent.click(
    await screen.findByRole('button', { name: messages.meet.live.title })
  );
  expect(
    screen.queryByRole('combobox', { name: messages.meet.live.voice })
  ).toBeNull();
  expect(screen.queryByText(m.info_title)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: m.about }));
  expect(await screen.findByText(m.info_title)).toBeTruthy();
});
