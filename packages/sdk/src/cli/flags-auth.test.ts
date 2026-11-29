import { afterEach, expect, it, vi } from 'vitest';
import { TuturuuuUserClient } from '../platform';
import { FLAGS_EXIT, flagsHelp, runFlagsCommand } from './flags';

afterEach(() => {
  process.exitCode = undefined;
});

it.each([
  {
    status: 401,
    action: 'list',
    json: true,
    hint: /Supabase user access token/u,
  },
  {
    status: 403,
    action: 'list',
    json: false,
    hint: /view_infrastructure or manage_feature_flags/u,
  },
  {
    status: 403,
    action: 'set',
    json: true,
    hint: /manage_feature_flags permission/u,
  },
])(
  'explains HTTP $status for flags $action',
  async ({ status, action, json, hint }) => {
    const accessToken = 'ttr_app_' + crypto.randomUUID();
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ error: accessToken }, { status })
    );
    const client = new TuturuuuUserClient({
      accessToken,
      baseUrl: 'https://tuturuuu.com',
      fetch,
    });
    const out = vi.fn<(text: string) => void>();
    await runFlagsCommand({
      client,
      flags:
        action === 'set'
          ? {
              mode: 'on',
              reason: 'fixture',
              'expected-revision': '0',
              confirm: 'FLAG',
            }
          : {},
      json,
      out,
      positionals: [action, ...(action === 'set' ? ['FLAG'] : [])],
    });
    expect(String(fetch.mock.calls[0]?.[0])).toContain(
      'https://infrastructure.tuturuuu.com/api/v1/infrastructure/feature-flags/rules'
    );
    const output = out.mock.calls[0]?.[0] ?? '';
    expect(output).not.toContain(accessToken);
    expect(output).toMatch(hint);
    expect(process.exitCode).toBe(FLAGS_EXIT.forbidden);
    if (json) expect(JSON.parse(output)).toMatchObject({ ok: false, hint });
  }
);

it('documents infrastructure authentication and production write confirmation in help', () => {
  expect(flagsHelp()).toContain('Supabase user access token');
  expect(flagsHelp()).toContain('2 revision conflict');
  expect(flagsHelp()).toContain('--confirm KEY');
});
