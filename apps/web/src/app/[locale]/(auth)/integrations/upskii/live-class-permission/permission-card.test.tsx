// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPSKII_RETURN_URL } from './consent-model';
import { ACCOUNT, copyFor, LINK_ID } from './consent-test-fixtures';
import { PermissionCard, RETURN_COUNTDOWN_SECONDS } from './permission-card';

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  navigate: vi.fn(),
  refresh: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('./actions', () => ({ setUpskiiLiveClassPermission: mocks.action }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { success: mocks.toast } }));

const copy = copyFor();

function renderCard(granted = false) {
  return render(
    <PermissionCard
      account={ACCOUNT}
      copy={copy}
      granted={granted}
      linkId={LINK_ID}
      locale="en"
      navigate={mocks.navigate}
      switchHref="/login?multiAccount=true"
    />
  );
}

async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());

describe('PermissionCard', () => {
  it('shows both apps, the account, both scope lists and two actions', () => {
    const { container } = renderCard();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      copy.title
    );
    expect(
      screen.getByRole('img', { name: 'Upskii and Tuturuuu Meet' })
    ).toBeInTheDocument();
    expect(screen.getByText('Mai Teacher')).toBeInTheDocument();
    expect(screen.getByText('mai@example.com')).toBeInTheDocument();
    expect(
      screen.getByText('Upskii account: mai@upskii.example')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: copy.switchAccount })
    ).toHaveAttribute('href', '/login?multiAccount=true');
    for (const item of [...copy.canItems, ...copy.cannotItems])
      expect(screen.getByText(item)).toBeInTheDocument();
    expect(container.querySelector('form')).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled();
  });

  it('cancels back to Upskii without changing anything', async () => {
    renderCard();
    await click('Cancel');
    expect(mocks.navigate).toHaveBeenCalledWith(UPSKII_RETURN_URL.cancelled);
    expect(mocks.action).not.toHaveBeenCalled();
  });

  // The edge WAF blocks the multipart body a FormData action call sends.
  it('grants with plain values, then counts down back to Upskii', async () => {
    vi.useFakeTimers();
    mocks.action.mockResolvedValue({ status: 'updated', granted: true });
    renderCard();
    await click('Allow');
    expect(mocks.action).toHaveBeenCalledWith(LINK_ID, true);
    expect(
      mocks.action.mock.calls[0]!.some((arg) => arg instanceof FormData)
    ).toBe(false);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      copy.successTitle
    );
    expect(
      screen.getByText(
        `Returning to Upskii in ${RETURN_COUNTDOWN_SECONDS} seconds`
      )
    ).toBeInTheDocument();
    // Keyboard and screen-reader users can stop the return before it fires.
    expect(screen.getByRole('button', { name: 'Stay here' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(
      `${copy.successTitle}. Returning to Upskii in ${RETURN_COUNTDOWN_SECONDS} seconds`
    );
    for (let second = 0; second < RETURN_COUNTDOWN_SECONDS; second += 1)
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    expect(mocks.navigate).toHaveBeenCalledWith(UPSKII_RETURN_URL.updated);
  });

  it('stops the countdown when the teacher stays', async () => {
    vi.useFakeTimers();
    mocks.action.mockResolvedValue({ status: 'updated', granted: true });
    renderCard();
    await click('Allow');
    await click('Stay here');
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(mocks.navigate).not.toHaveBeenCalled();
    // Shown as the card description and announced once in the live region.
    expect(screen.getAllByText(copy.grantedDescription)).toHaveLength(2);
    expect(screen.getByRole('status')).toHaveTextContent(
      copy.grantedDescription
    );
    expect(
      screen.getByRole('button', { name: 'Return to Upskii' })
    ).toHaveFocus();
    await click('Return to Upskii');
    expect(mocks.navigate).toHaveBeenCalledWith(UPSKII_RETURN_URL.updated);
  });

  it.each([
    [
      'a store failure',
      () => mocks.action.mockResolvedValue({ status: 'error' }),
    ],
    [
      'a blocked request',
      () => mocks.action.mockRejectedValue(new Error('unexpected response')),
    ],
  ])('keeps %s on the page with a retry', async (_, arrange) => {
    arrange();
    renderCard();
    await click('Allow');
    expect(screen.getByRole('alert')).toHaveTextContent(copy.updateFailed);
    mocks.action.mockResolvedValue({ status: 'updated', granted: true });
    await click('Allow');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      copy.successTitle
    );
  });

  it('re-renders the page when the session or link changed', async () => {
    mocks.action.mockResolvedValue({ status: 'stale' });
    renderCard();
    await click('Allow');
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('revokes from the granted state and stays on the page', async () => {
    mocks.action.mockResolvedValue({ status: 'updated', granted: false });
    renderCard(true);
    expect(screen.getByText(copy.grantedBadge)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      copy.grantedTitle
    );
    await click('Revoke');
    expect(mocks.action).toHaveBeenCalledWith(LINK_ID, false);
    expect(mocks.toast).toHaveBeenCalledWith(copy.revoked);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('goes back to Upskii from the granted state', async () => {
    renderCard(true);
    await click('Back to Upskii');
    expect(mocks.navigate).toHaveBeenCalledWith(UPSKII_RETURN_URL.cancelled);
  });
});
