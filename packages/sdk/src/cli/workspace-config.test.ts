import { describe, expect, it, vi } from 'vitest';
import { TuturuuuUserClient } from '../platform';
import { getHelpOutput } from './help';
import { runWorkspaceConfigCommand } from './workspace-config';

const WS = '11111111-2222-4333-8444-555555555555';
const OTHER = '22222222-2222-4333-8444-555555555555';
const KEY = 'INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING';
const URL = `https://tuturuuu.com/api/v1/workspaces/${WS}/settings/${KEY}`;

function fixture({
  stored = null as string | null,
  readStatus = 200,
  writeStatus = 200,
  persist = true,
} = {}) {
  let value = stored;
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (input, init) => {
      expect(String(input)).toBe(URL);
      if (init?.method === 'PUT') {
        if (writeStatus !== 200)
          return Response.json({}, { status: writeStatus });
        if (persist) value = JSON.parse(String(init.body)).value;
        return Response.json({ message: 'success' });
      }
      if (readStatus !== 200) return Response.json({}, { status: readStatus });
      return value === null
        ? Response.json({}, { status: 404 })
        : Response.json({ value });
    });
  const user = new TuturuuuUserClient({
    accessToken: 'cli-token',
    baseUrl: 'https://tuturuuu.com',
    fetch,
  });
  const out: string[] = [];
  const run = (
    positionals: string[],
    flags: Record<string, string | boolean> = {}
  ) =>
    runWorkspaceConfigCommand({
      client: () => user.getClientOptions(),
      flags: { workspace: WS, ...flags },
      json: true,
      positionals: ['config', ...positionals],
      write: (text) => out.push(text),
    });
  const writes = () =>
    fetch.mock.calls.filter(([, init]) => init?.method === 'PUT');
  const report = () => JSON.parse(out.join(''));
  return { fetch, report, run, writes };
}

describe('ttr workspaces config', () => {
  it('reads an unset setting as its default', async () => {
    const { report, run, writes } = fixture();
    await run(['get', KEY]);
    expect(report()).toEqual({
      workspaceId: WS,
      key: KEY,
      stored: null,
      value: 'false',
      defaultValue: 'false',
    });
    expect(writes()).toHaveLength(0);
  });

  it('sets the value once and reads it back', async () => {
    const { report, run, writes } = fixture();
    await run(['set', KEY, 'true'], { confirm: WS });
    expect(writes()).toHaveLength(1);
    expect(JSON.parse(String(writes()[0]?.[1]?.body))).toEqual({
      value: 'true',
    });
    expect(report()).toMatchObject({ status: 'updated', value: 'true' });
  });

  it('sends nothing on a dry run or when nothing changes', async () => {
    const dry = fixture();
    await dry.run(['set', KEY, 'true'], { confirm: WS, 'dry-run': true });
    expect(dry.report()).toMatchObject({ dryRun: true, value: 'false' });
    expect(dry.writes()).toHaveLength(0);

    const same = fixture({ stored: 'true' });
    await same.run(['set', KEY, 'true'], { confirm: WS });
    expect(same.report()).toMatchObject({ status: 'unchanged' });
    expect(same.writes()).toHaveLength(0);
  });

  it.each([
    ['another setting', ['set', 'default_wallet_id', 'true'], {}, /one of/],
    ['a non-boolean value', ['set', KEY, 'yes'], {}, /true or false/],
    ['a missing value', ['set', KEY], {}, /true or false/],
    ['an extra argument', ['set', KEY, 'true', 'x'], {}, /Workspace settings/],
    ['an unknown action', ['delete', KEY], {}, /Unknown/],
    ['no confirmation', ['set', KEY, 'true'], {}, /--confirm/],
    [
      'another workspace in the confirmation',
      ['set', KEY, 'true'],
      { confirm: OTHER },
      /--confirm/,
    ],
    [
      'a workspace alias',
      ['set', KEY, 'true'],
      { workspace: 'personal', confirm: 'personal' },
      /--workspace/,
    ],
    [
      'a captured dry-run value',
      ['set', KEY, 'true'],
      { confirm: WS, 'dry-run': 'false' },
      /--dry-run/,
    ],
  ])('refuses %s before any request', async (_, positionals, flags, error) => {
    const { fetch, run } = fixture();
    await expect(
      run(positionals as string[], flags as Record<string, string>)
    ).rejects.toThrow(error as RegExp);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([401, 403])('stops before writing on HTTP %i', async (readStatus) => {
    const { run, writes } = fixture({ readStatus });
    await expect(run(['set', KEY, 'true'], { confirm: WS })).rejects.toThrow(
      /cannot manage/
    );
    expect(writes()).toHaveLength(0);
  });

  it('reports a refused or unsaved write', async () => {
    const refused = fixture({ writeStatus: 403 });
    await expect(
      refused.run(['set', KEY, 'true'], { confirm: WS })
    ).rejects.toThrow(/cannot manage/);
    const lost = fixture({ persist: false });
    await expect(
      lost.run(['set', KEY, 'true'], { confirm: WS })
    ).rejects.toThrow(/reads unset/);
  });

  it('is listed in help', () => {
    expect(getHelpOutput()).toContain('workspaces config <get|set>');
    expect(getHelpOutput('workspaces', 'config')).toContain(KEY);
    expect(getHelpOutput('workspaces', 'roles')).toContain('Workspace roles');
  });
});
