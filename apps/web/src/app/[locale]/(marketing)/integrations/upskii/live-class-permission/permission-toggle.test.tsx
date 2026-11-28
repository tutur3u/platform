// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveClassPermissionToggle } from './permission-toggle';

const LINK_ID = '11111111-1111-4111-8111-111111111111';

const mocks = vi.hoisted(() => ({ action: vi.fn(), refresh: vi.fn() }));

vi.mock('./actions', () => ({ setUpskiiLiveClassPermission: mocks.action }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

const labels = {
  allow: 'Allow',
  failed: 'Could not update',
  granted: 'Granted',
  notGranted: 'Permission required',
  revoke: 'Revoke',
};

beforeEach(() => vi.clearAllMocks());

describe('LiveClassPermissionToggle', () => {
  it('is a plain button, not a form submission', () => {
    const { container } = render(
      <LiveClassPermissionToggle
        granted={false}
        labels={labels}
        linkId={LINK_ID}
      />
    );
    expect(container.querySelector('form')).toBeNull();
    expect(screen.getByRole('button', { name: 'Allow' })).toHaveAttribute(
      'type',
      'button'
    );
    expect(screen.getByRole('status')).toHaveTextContent('Permission required');
  });

  // The edge WAF blocks the multipart body a FormData action call sends.
  it('calls the action with exactly the link id and target state', async () => {
    mocks.action.mockResolvedValue({ status: 'updated', granted: true });
    render(
      <LiveClassPermissionToggle
        granted={false}
        labels={labels}
        linkId={LINK_ID}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
    expect(mocks.action).toHaveBeenCalledWith(LINK_ID, true);
    expect(
      mocks.action.mock.calls[0]!.some((arg) => arg instanceof FormData)
    ).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('revokes from the granted state', async () => {
    mocks.action.mockResolvedValue({ status: 'updated', granted: false });
    render(
      <LiveClassPermissionToggle granted labels={labels} linkId={LINK_ID} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.action).toHaveBeenCalledWith(LINK_ID, false);
  });

  it('re-renders the page when the link or session changed', async () => {
    mocks.action.mockResolvedValue({ status: 'stale' });
    render(
      <LiveClassPermissionToggle
        granted={false}
        labels={labels}
        linkId={LINK_ID}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    [
      'a store failure',
      () => mocks.action.mockResolvedValue({ status: 'error' }),
    ],
    [
      'a blocked or failed request',
      () =>
        mocks.action.mockRejectedValue(
          new Error('An unexpected response was received from the server.')
        ),
    ],
  ])('keeps %s on the page as a retryable alert', async (_, arrange) => {
    arrange();
    render(
      <LiveClassPermissionToggle
        granted={false}
        labels={labels}
        linkId={LINK_ID}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not update'
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
    const retry = screen.getByRole('button', { name: 'Allow' });
    expect(retry).toBeEnabled();

    mocks.action.mockResolvedValue({ status: 'updated', granted: true });
    fireEvent.click(retry);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
