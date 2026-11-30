import { describe, expect, it, vi } from 'vitest';
import { runTaskUpdateRpc } from './require-active-rpc';

type Result = { data: unknown; error: { code?: string } | null };

const args = { p_task_id: 'task-1', p_actor_user_id: 'user-1' };
const row = { data: { id: 'task-1' }, error: null };
const missingFunction = {
  data: null,
  error: { code: 'PGRST202', message: 'Could not find the function' },
};

function rpc(...results: Result[]) {
  return vi.fn(async (_args: Record<string, unknown>) => {
    const next = results.shift();
    if (!next) throw new Error('unexpected RPC call');
    return next;
  });
}

describe('task update RPC with require_active', () => {
  it('retries once without the flag when the schema lacks it, warning once per process', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const run = rpc(missingFunction, row, missingFunction, row);

    await expect(runTaskUpdateRpc(args, true, run)).resolves.toEqual(row);
    await expect(runTaskUpdateRpc(args, true, run)).resolves.toEqual(row);

    expect(run.mock.calls.map(([callArgs]) => callArgs)).toEqual([
      { ...args, p_require_active: true },
      args,
      { ...args, p_require_active: true },
      args,
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.any(String), {
      code: 'PGRST202',
    });
    warn.mockRestore();
  });

  it('sends the flag once when the schema has it', async () => {
    const run = rpc(row);

    await expect(runTaskUpdateRpc(args, true, run)).resolves.toEqual(row);

    expect(run.mock.calls).toEqual([[{ ...args, p_require_active: true }]]);
  });

  it('omits the flag when the write does not require an active task', async () => {
    const run = rpc(row);

    await runTaskUpdateRpc(args, false, run);

    expect(run.mock.calls).toEqual([[args]]);
  });

  it.each([
    ['an overload conflict', 'PGRST203'],
    ['a capacity rule violation', 'P0001'],
    ['a unique violation', '23505'],
    ['an error without a code', undefined],
  ])('returns %s without retrying', async (_case, code) => {
    const failure = { data: null, error: { code } };
    const run = rpc(failure);

    await expect(runTaskUpdateRpc(args, true, run)).resolves.toEqual(failure);

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not retry a missing function when the flag was not sent', async () => {
    const run = rpc(missingFunction);

    await expect(runTaskUpdateRpc(args, false, run)).resolves.toEqual(
      missingFunction
    );

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs the given fallback instead of the flagless RPC when the schema lacks the flag', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const run = rpc(missingFunction);
    const fallbackRow = {
      data: { id: 'task-1', list_id: 'list-2' },
      error: null,
    };
    const fallback = vi.fn(async () => fallbackRow);

    await expect(runTaskUpdateRpc(args, true, run, fallback)).resolves.toEqual(
      fallbackRow
    );

    expect(run.mock.calls).toEqual([[{ ...args, p_require_active: true }]]);
    expect(fallback).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it.each([
    ['a successful write', row],
    ['another error', { data: null, error: { code: '23505' } }],
  ])('leaves the fallback unused after %s', async (_case, result) => {
    const fallback = vi.fn(async () => row);

    await expect(
      runTaskUpdateRpc(args, true, rpc(result), fallback)
    ).resolves.toEqual(result);

    expect(fallback).not.toHaveBeenCalled();
  });

  it('leaves the fallback unused when the write does not require an active task', async () => {
    const fallback = vi.fn(async () => row);
    const run = rpc(missingFunction);

    await runTaskUpdateRpc(args, false, run, fallback);

    expect(fallback).not.toHaveBeenCalled();
    expect(run.mock.calls).toEqual([[args]]);
  });

  it('returns the retry result, including its error', async () => {
    const retryFailure = { data: null, error: { code: '42501' } };
    const run = rpc(missingFunction, retryFailure);

    await expect(runTaskUpdateRpc(args, true, run)).resolves.toEqual(
      retryFailure
    );

    expect(run).toHaveBeenCalledTimes(2);
  });
});
