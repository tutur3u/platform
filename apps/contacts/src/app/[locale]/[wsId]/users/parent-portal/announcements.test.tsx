import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The fixtures register the mocks, so they load before the component.
import { mocks, renderWithClient, wsId } from './parent-portal-client.fixtures';
import { Announcements } from './announcements';

const path = `/api/v1/workspaces/${wsId}/parent-portal/announcements`;
const message = {
  id: '8b000000-0000-4000-8000-000000000020',
  title: 'Holiday',
  body: 'Closed on Friday.',
  sentAt: '2026-12-24T01:00:00Z',
  withdrawn: false,
  recipients: 3,
  read: 1,
};

const posts = (to: string) =>
  mocks.json.mock.calls
    .filter(([called, init]) => called === to && init?.method === 'POST')
    .map(([, init]) => JSON.parse(init.body));

function answer(
  list: object,
  send: () => unknown = () => ({ id: message.id, recipients: 3 })
) {
  mocks.json.mockImplementation(
    async (called: string, init?: { method?: string }) => {
      if (init?.method !== 'POST') return list;
      return called === path ? send() : { withdrawn: true };
    }
  );
}

async function write(title: string, body: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'messages.new' }));
  fireEvent.change(await screen.findByLabelText('messages.title'), {
    target: { value: title },
  });
  fireEvent.change(screen.getByLabelText('messages.body'), {
    target: { value: body },
  });
}
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const submit = () => {
  press('messages.review');
  press('messages.send');
};

describe('messages to families', () => {
  afterEach(cleanup);
  beforeEach(() => {
    mocks.json.mockReset();
    mocks.toastError.mockReset();
    mocks.toastSuccess.mockReset();
  });

  it('lists messages with who read them and withdraws one', async () => {
    answer({
      recipients: 3,
      announcements: [message, { ...message, id: wsId, withdrawn: true }],
    });
    renderWithClient(<Announcements wsId={wsId} />);
    expect(
      await screen.findAllByText(/messages.read:{"read":1,"recipients":3}/)
    ).toHaveLength(2);
    // A withdrawn message stays on record without the action.
    const [withdraw, ...others] = screen.getAllByRole('button', {
      name: /^withdraw_item/,
    });
    expect(others).toHaveLength(0);
    fireEvent.click(withdraw!);
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('messages.withdrawn')
    );
    expect(posts(`${path}/${message.id}/withdraw`)).toHaveLength(1);
  });

  it('sends the trimmed message and closes', async () => {
    answer({ recipients: 3, announcements: [] });
    renderWithClient(<Announcements wsId={wsId} />);
    await write(' Holiday ', 'Closed.\n');
    submit();
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        'messages.sent:{"count":3}'
      )
    );
    expect(posts(path)).toEqual([
      { requestId: expect.any(String), title: 'Holiday', body: 'Closed.' },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows how many parents get it and how it looks before sending', async () => {
    answer({ recipients: 3, announcements: [] });
    renderWithClient(<Announcements wsId={wsId} />);
    await write('Holiday', 'Closed on Friday.');
    // Enter in the title submits the form; it must only open the check.
    fireEvent.submit(screen.getByLabelText('messages.title').closest('form')!);
    expect(
      screen.getByRole('heading', { name: 'messages.confirm:{"count":3}' })
    ).toBeTruthy();
    expect(screen.getByText('messages.from_center')).toBeTruthy();
    expect(screen.getByText('Closed on Friday.').className).toContain(
      'line-clamp-3'
    );
    expect(posts(path)).toEqual([]);
    expect(document.activeElement?.textContent).toBe('messages.back');
    press('messages.back');
    expect(
      (screen.getByLabelText('messages.title') as HTMLInputElement).value
    ).toBe('Holiday');
    expect(posts(path)).toEqual([]);
  });

  it('keeps the words after a failure and reuses the ID until they change', async () => {
    answer({ recipients: 3, announcements: [] }, () => {
      throw Object.assign(new Error('synthetic'), { status: 503 });
    });
    renderWithClient(<Announcements wsId={wsId} />);
    await write('Holiday', 'Closed.');
    submit();
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1));
    expect(mocks.toastError).toHaveBeenCalledWith('messages.send_failed');
    press('messages.send');
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(2));
    press('messages.back');
    fireEvent.change(screen.getByLabelText('messages.body'), {
      target: { value: 'Open.' },
    });
    submit();
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(3));
    const [first, second, third] = posts(path).map(
      ({ requestId }) => requestId
    );
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it.each([
    ['daily_limit', 'messages.daily_limit'],
    ['no_recipients', 'messages.no_recipients'],
  ])('explains %s', async (code, shown) => {
    answer({ recipients: 3, announcements: [] }, () => {
      throw Object.assign(new Error('synthetic'), { code, status: 409 });
    });
    renderWithClient(<Announcements wsId={wsId} />);
    await write('Holiday', 'Closed.');
    submit();
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(shown));
  });

  it('cannot write to nobody, and recovers from a failed load', async () => {
    mocks.json.mockRejectedValueOnce(new Error('synthetic'));
    renderWithClient(<Announcements wsId={wsId} />);
    expect(await screen.findByText('unavailable')).toBeTruthy();
    answer({ recipients: 0, announcements: [] });
    fireEvent.click(screen.getByRole('button', { name: 'records.retry' }));
    const compose = await screen.findByRole('button', { name: 'messages.new' });
    expect((compose as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('messages.no_recipients')).toBeTruthy();
  });
});
