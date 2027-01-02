// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../messages/en.json';
import { CanaryInvitationAnswer } from './answer';

const api = vi.hoisted(() => ({ answer: vi.fn() }));
vi.mock('@tuturuuu/internal-api/canary-invitation', () => ({
  answerCanaryInvitation: api.answer,
}));

const copy = messages['canary-invitation'];
const id = '00000000-0000-4000-8000-000000000001';

function open(accepted = false, enabled = true) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CanaryInvitationAnswer
        enabled={enabled}
        copy={copy}
        invitation={{ id, endsAt: '2027-03-01T00:00:00+00:00', accepted }}
        locale="en"
      />
    </QueryClientProvider>
  );
}
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('Canary invitation', () => {
  it('only offers withdrawal when access is off', async () => {
    api.answer.mockResolvedValue({ outcome: 'left' });
    open(false, false);
    expect(screen.queryByRole('button', { name: copy.accept })).toBeNull();
    press(copy.decline);
    expect(await screen.findByRole('status')).toHaveTextContent(copy.left);
  });
  it('sends nothing until the person accepts', async () => {
    api.answer.mockResolvedValue({ outcome: 'accepted' });
    open();
    expect(screen.getByText(copy.privacy)).toBeInTheDocument();
    expect(screen.getByText('March 1, 2027')).toBeInTheDocument();
    expect(api.answer).not.toHaveBeenCalled();
    press(copy.accept);
    expect(await screen.findByRole('status')).toHaveTextContent(copy.accepted);
    expect(api.answer.mock.calls).toEqual([[{ action: 'accept', id }]]);
    expect(screen.queryByRole('button', { name: copy.accept })).toBeNull();
  });

  it.each([
    [false, copy.decline],
    [true, copy.stop],
  ])('lets the person end it (accepted: %s)', async (accepted, name) => {
    api.answer.mockResolvedValue({ outcome: 'left' });
    open(accepted);
    press(name);
    expect(await screen.findByRole('status')).toHaveTextContent(copy.left);
    expect(api.answer.mock.calls).toEqual([[{ action: 'leave', id }]]);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('asks for a reload when the page is outdated', async () => {
    api.answer.mockRejectedValue(new InternalApiError('reload', 428));
    open();
    press(copy.accept);
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.reload);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the choice after a failure and says so', async () => {
    api.answer.mockRejectedValue(new Error('offline'));
    open();
    press(copy.accept);
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.failed);
    expect(screen.getByRole('button', { name: copy.accept })).toBeEnabled();
  });

  it('says when the invitation is no longer open', async () => {
    api.answer.mockRejectedValue(new InternalApiError('gone', 409));
    open();
    press(copy.accept);
    expect(await screen.findByRole('status')).toHaveTextContent(
      copy.unavailable
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});
