import { expect, it, vi } from 'vitest';
import { parseArgs } from '../args';
import { runUpskiiQaCommand } from '../qa-upskii';

const now = Date.parse('2026-12-02T19:00:00Z');
const userId = '98b9c132-2621-48c3-84e8-268ef515dc19';
const receiptId = '1b126841-39cf-4b9b-a497-d8fb9a71df10';
const run = 'ttr-lifecycle-fixture';
const user = {
  userId,
  runLabel: run,
  email: `qa-fleet+${run}-teacher@tuturuuu.com`,
  role: 'teacher',
  expiresAt: '2026-12-02T18:00:00Z',
  state: 'expired',
};

function setup(fetch: typeof globalThis.fetch) {
  const write = vi.fn<(text: string) => void>();
  const readBearer = vi.fn(async () => 'fixture-qa-bearer');
  return {
    write,
    readBearer,
    run: (...args: string[]) =>
      runUpskiiQaCommand(
        parseArgs([...args, '--product', 'upskii', '--json']),
        {
          fetch,
          write,
          readBearer,
          now: () => now,
        }
      ),
  };
}

it('lists canonical filtered pages without printing a password', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(String(url)).toBe(
      `https://admin.upskii.com/api/admin/qa/users?runLabel=${run}&active=1`
    );
    expect(new Headers(init?.headers).has('x-qa-request-id')).toBe(true);
    return Response.json({
      users: [{ ...user, state: 'active', password: 'private-fixture-value' }],
      more: true,
      receiptId,
    });
  });
  const command = setup(fetch);
  await command.run('list', '--run', run, '--state', 'active');
  const output = command.write.mock.calls[0]?.[0] ?? '';
  expect(output).not.toContain('private-fixture-value');
  expect(JSON.parse(output)).toMatchObject({
    users: [{ userId }],
    more: true,
    receiptId,
  });
});

it('previews an expired cleanup and requires a run before applying', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(String(url)).toBe(
      'https://admin.upskii.com/api/admin/qa/users?expired=1'
    );
    expect(init?.method).toBe('GET');
    return Response.json({ users: [user], more: false, receiptId });
  });
  const command = setup(fetch);
  await expect(command.run('cleanup', '--yes')).rejects.toThrow(/exact --run/u);
  expect(command.readBearer).not.toHaveBeenCalled();
  await command.run('cleanup');
  expect(fetch).toHaveBeenCalledOnce();
  expect(JSON.parse(command.write.mock.calls[0]?.[0] ?? '')).toMatchObject({
    mode: 'dry-run',
    users: [{ userId }],
  });
});

it.each([true, false])(
  'requires clean readback after cleanup (clean=%s)',
  async (clean) => {
    const modes: string[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      if (init?.method === 'GET') {
        expect(String(url)).toBe(
          `https://admin.upskii.com/api/admin/qa/users?runLabel=${run}&expired=1`
        );
        return Response.json({ users: [user], more: false, receiptId });
      }
      expect(String(url)).toBe(
        `https://admin.upskii.com/api/admin/qa/users/${userId}/purge`
      );
      const { mode } = JSON.parse(String(init?.body));
      modes.push(mode);
      if (mode === 'apply') {
        return Response.json({ receiptId }, { status: 503 });
      }
      return Response.json({ userId, receiptId, purge: { clean } });
    });
    const command = setup(fetch);
    const operation = command.run('cleanup', '--run', run, '--yes');
    if (clean) await operation;
    else await expect(operation).rejects.toThrow(/cleanup is incomplete/u);
    expect(modes).toEqual(['apply', 'verify']);
    expect(JSON.parse(command.write.mock.calls[0]?.[0] ?? '')).toMatchObject({
      mode: 'apply',
      complete: clean,
      results: [{ userId, clean, apply: { error: { requestId: receiptId } } }],
    });
  }
);

it('refuses the whole cleanup page if a returned identity belongs to another run', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
    Response.json({
      users: [user, { ...user, runLabel: 'other-run' }],
      receiptId,
    })
  );
  const command = setup(fetch);
  await expect(command.run('cleanup', '--run', run, '--yes')).rejects.toThrow(
    /out-of-scope/u
  );
  expect(fetch).toHaveBeenCalledOnce();
});
