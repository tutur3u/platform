import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_SESSION_END_TIMEOUT_MS,
  checkAppSessionEnd,
} from './app-session-end';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

const input = { issuedAt: 1_798_000_000, userId: 'user-1' };

describe('checkAppSessionEnd', () => {
  const rpc = vi.fn();
  const schema = vi.fn(() => ({ rpc }));

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(createAdminClient).mockResolvedValue({ schema } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(console.warn).mockRestore();
  });

  it('asks the database with the issue time of the session', async () => {
    rpc.mockResolvedValue({ data: true, error: null });

    await expect(checkAppSessionEnd(input)).resolves.toBe('live');
    expect(schema).toHaveBeenCalledWith('private');
    expect(rpc).toHaveBeenCalledWith('app_session_may_renew', {
      p_issued_at: new Date(1_798_000_000_000).toISOString(),
      p_user_id: 'user-1',
    });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('reports a session from before the end', async () => {
    rpc.mockResolvedValue({ data: false, error: null });

    await expect(checkAppSessionEnd(input)).resolves.toBe('ended');
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['an error', { data: null, error: { message: 'down' } }],
    ['no answer', { data: null, error: null }],
    ['another answer', { data: 'true', error: null }],
  ])('never takes %s for a yes', async (_name, result) => {
    rpc.mockResolvedValue(result);

    await expect(checkAppSessionEnd(input)).resolves.toBe('unavailable');
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      'The end of app sessions could not be read'
    );
  });

  it('stops waiting for a late answer', async () => {
    vi.useFakeTimers();
    rpc.mockReturnValue(new Promise(() => {}));
    const settled = vi.fn();
    void checkAppSessionEnd(input).then(settled);

    await vi.advanceTimersByTimeAsync(APP_SESSION_END_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith('unavailable');
  });

  it('is unavailable when the database cannot be reached', async () => {
    rpc.mockRejectedValue(new Error('down'));
    await expect(checkAppSessionEnd(input)).resolves.toBe('unavailable');

    vi.mocked(createAdminClient).mockRejectedValue(new Error('down'));
    await expect(checkAppSessionEnd(input)).resolves.toBe('unavailable');
  });

  it('is unavailable without a usable issue time', async () => {
    await expect(
      checkAppSessionEnd({ ...input, issuedAt: Number.NaN })
    ).resolves.toBe('unavailable');
    expect(rpc).not.toHaveBeenCalled();
  });
});
