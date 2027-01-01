// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  accountId,
  auth,
  hash,
  input,
  post,
  start,
  journey,
  returned,
  request,
  visit,
  fake,
  mount,
  root,
  setup,
  signedIn,
  wsId,
} from './native-calendar.test.fixtures';
import { sharedFakeCalendarOAuthNonceLedger } from '../lib/calendar/calendar-oauth-nonce-ledger.test-utils';

const ledger = sharedFakeCalendarOAuthNonceLedger();
beforeEach(setup);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each(['google', 'microsoft'])(
  'connects %s on both session types once with server PKCE',
  async (provider) => {
    for (const base of [mount, root]) {
      setup();
      const { body, query } = await journey(base, {
        provider,
        client: base === mount ? 'stable' : 'mobile',
      });
      const redirect =
        provider === 'google'
          ? base + auth + '/callback'
          : root + auth + '/microsoft/callback';
      expect(query.get('redirect_uri')).toBe(redirect);
      expect(fake.guard).toHaveBeenCalledTimes(2);
      const browser = fake.guard.mock.calls[1]![0] as Request;
      expect(browser.headers.has('cookie')).toBe(false);
      expect(browser.headers.has('authorization')).toBe(false);
      expect(fake.updateSession).toHaveBeenCalledTimes(base === mount ? 1 : 0);
      expect(fake.google).not.toHaveBeenCalled();
      expect(fake.microsoft).not.toHaveBeenCalled();
      expect(fake.insert).not.toHaveBeenCalled();
      expect(ledger.calls).toHaveLength(0);
      const res = await post(base, 'finish', body);
      expect(res.status).toBe(200);
      const id = fake.insert.mock.calls[0]![0].id;
      expect(id).toBeTruthy();
      expect(await res.json()).toEqual({ accountId: id, provider, wsId });
      expect(fake.connections).toHaveBeenCalledWith([
        expect.objectContaining({ auth_token_id: id, provider, ws_id: wsId }),
      ]);
      expect(await (await post(base, 'finish', body)).json()).toEqual({
        code: 'used',
      });
      expect(fake.insert).toHaveBeenCalledOnce();
      if (provider === 'google') {
        expect(fake.google).toHaveBeenCalledOnce();
        const form = new URLSearchParams(
          String(fake.google.mock.calls[0]?.[1]?.body)
        );
        expect(form.get('code')).toBe('mock-provider-code');
        expect(form.get('redirect_uri')).toBe(redirect);
        expect(hash(form.get('code_verifier')!)).toBe(
          query.get('code_challenge')
        );
      } else {
        expect(fake.microsoft).toHaveBeenCalledOnce();
        const args = fake.microsoft.mock.calls[0]![0];
        expect(args).toMatchObject({
          code: 'mock-provider-code',
          redirectUri: redirect,
        });
        expect(hash(args.codeVerifier)).toBe(query.get('code_challenge'));
      }
    }
  }
);

it.each([mount, root])(
  'requires a completed second step at start and finish on %s',
  async (base) => {
    const { body } = await journey(base);
    signedIn('person', true);
    for (const [action, payload] of [
      ['start', input],
      ['finish', body],
    ] as const) {
      const refused = await post(base, action, payload);
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual({ code: 'forbidden' });
      expect(refused.headers.get('X-Tuturuuu-Auth-Assurance')).toBe('required');
    }
    expect(ledger.calls).toHaveLength(0);
    signedIn();
    expect((await post(base, 'finish', body)).status).toBe(200);
  }
);

it.each([mount, root])('allows a retry after a 401 on %s', async (base) => {
  const { body } = await journey(base);
  signedIn(null);
  const refused = await post(base, 'finish', body);
  expect(refused.status).toBe(401);
  expect(await refused.json()).toEqual({ code: 'forbidden' });
  expect(ledger.calls).toHaveLength(0);
  signedIn();
  expect((await post(base, 'finish', body)).status).toBe(200);
});

it('rejects cross-origin desktop writes', async () => {
  expect(
    (await post(mount, 'start', input, 'https://evil.example')).status
  ).toBe(403);
  expect(fake.member).not.toHaveBeenCalled();
});

it('refuses the wrong person before consuming', async () => {
  const { body } = await journey();
  signedIn('another-person');
  const res = await post(mount, 'finish', body);
  expect(await res.json()).toEqual({ code: 'other_account' });
  expect(ledger.calls).toHaveLength(0);
  signedIn();
  expect((await post(mount, 'finish', body)).status).toBe(200);
});

it('checks membership at start and again before consuming', async () => {
  fake.member.mockResolvedValueOnce({ ok: false });
  expect((await post(root, 'start', input)).status).toBe(403);
  const { body } = await journey(root);
  fake.member.mockResolvedValueOnce({ ok: false });
  expect((await post(root, 'finish', body)).status).toBe(403);
  expect(fake.member).toHaveBeenCalledTimes(3);
  for (const [args] of fake.member.mock.calls)
    expect(args).toMatchObject({ userId: 'person', wsId });
  expect(ledger.calls).toHaveLength(0);
});

it('rejects a wrong verifier before consuming', async () => {
  const { body } = await journey();
  const res = await post(mount, 'finish', {
    ...body,
    verifier: 'x'.repeat(43),
  });
  expect(res.status).toBe(403);
  expect(ledger.calls).toHaveLength(0);
  expect((await post(mount, 'finish', body)).status).toBe(200);
});

it('rejects a different flow or a tampered ticket before consuming', async () => {
  const { body } = await journey();
  const other = await journey();
  const ticket = body.ticket;
  const altered =
    ticket.slice(0, 40) + (ticket[40] === 'x' ? 'y' : 'x') + ticket.slice(41);
  for (const value of [other.body.ticket, altered, 'x'.repeat(8193)]) {
    expect(
      (await post(mount, 'finish', { ...body, ticket: value })).status
    ).toBe(400);
  }
  expect(ledger.calls).toHaveLength(0);
  expect(fake.google).not.toHaveBeenCalled();
});

it('expires the page and the ticket ten minutes after start', async () => {
  const { body, callback } = await journey();
  vi.setSystemTime(Date.now() + 601000);
  const { res, html } = await visit(callback);
  expect(res.status).toBe(400);
  expect(html).not.toMatch(/calendar-connected|<script|href=/u);
  expect(await (await post(mount, 'finish', body)).json()).toEqual({
    code: 'expired',
  });
  expect(ledger.calls).toHaveLength(0);
});

it('refuses forged and ambiguous state without parking or opening an app', async () => {
  const { callback } = await start();
  const state = callback.searchParams.get('state')!;
  const changed =
    callback.href.slice(0, -1) + (callback.href.endsWith('A') ? 'B' : 'A');
  for (const url of [callback.href + '&state=another', changed]) {
    const { res, html } = await visit(new URL(url));
    expect(res.status).toBe(400);
    expect(html).toContain('hết hạn');
    expect(html).not.toContain(state);
    expect(html).not.toMatch(/calendar-connected|<script|href=/u);
  }
  expect(fake.profile).not.toHaveBeenCalled();
  expect(fake.updateSession).toHaveBeenCalledOnce();
});

it.each([
  ['stable', 'com.tuturuuu.desktop'],
  ['nightly', 'com.tuturuuu.desktop.nightly'],
  ['canary', 'com.tuturuuu.desktop.canary'],
  ['dev', 'com.tuturuuu.desktop.dev'],
  ['mobile', 'com.tuturuuu.app.mobile'],
  ['mobile-dev', 'com.tuturuuu.app.mobile.dev'],
])(
  'opens only the signed %s app on cancellation or failure',
  async (client, scheme) => {
    const { callback, flowId } = await start(root, { client });
    const success = await returned(callback);
    expect(success.protocol).toBe(scheme + ':');
    expect(success.searchParams.has('ticket')).toBe(true);
    for (const [error, result] of [
      ['access_denied', 'cancelled'],
      ['evil', 'failed'],
    ]) {
      const link = await returned(
        callback,
        'error=' + error + '&client=evil&flow=evil&result=evil'
      );
      expect(link.href).toBe(
        scheme + '://calendar-connected?flow=' + flowId + '&result=' + result
      );
    }
    expect(ledger.calls).toHaveLength(0);
    expect(fake.google).not.toHaveBeenCalled();
  }
);
it('bounds the ticket and refuses unsupported clients or challenges', async () => {
  for (const extra of [
    { client: 'other' },
    { codeChallenge: 'bad' },
    { accountId: 'bad' },
  ])
    expect((await post(root, 'start', { ...input, ...extra })).status).toBe(
      400
    );
  const { callback } = await start(root, { provider: 'microsoft' });
  const link = await returned(callback, 'code=' + '.'.repeat(7000));
  expect(link.searchParams.get('result')).toBe('failed');
  expect(link.searchParams.has('ticket')).toBe(false);
});

it.each(['google', 'microsoft'])(
  'blocks a mismatched %s reconnect before any write',
  async (provider) => {
    const { body } = await journey(root, { provider, accountId });
    fake.providerEmail.mockReturnValue('different@example.com');
    fake.lookup.mockResolvedValue({ data: { id: 'other-id' }, error: null });
    const res = await post(root, 'finish', body);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ code: 'other_account' });
    expect(fake.lookup).toHaveBeenCalledWith(
      new Map(
        Object.entries({
          user_id: 'person',
          ws_id: wsId,
          provider,
          account_email: 'different@example.com',
        })
      )
    );
    expect(fake.insert).not.toHaveBeenCalled();
    expect(fake.update).not.toHaveBeenCalled();
    expect(fake.connections).not.toHaveBeenCalled();
  }
);
it.each(['google', 'microsoft'])(
  'returns the requested %s reconnect id',
  async (provider) => {
    const { body } = await journey(root, { provider, accountId });
    fake.row.provider = provider;
    fake.lookup.mockResolvedValue({ data: { id: accountId }, error: null });
    const res = await post(root, 'finish', body);
    expect(await res.json()).toEqual({ accountId, provider, wsId });
    expect(fake.insert).not.toHaveBeenCalled();
    expect(fake.update).toHaveBeenCalledOnce();
    expect(fake.written).toHaveBeenCalledOnce();
  }
);
it.each(['google', 'microsoft'])(
  'refuses missing %s calendar access without saving',
  async (provider) => {
    const { body } = await journey(root, { provider });
    fake.microsoft.mockResolvedValue({ scopes: ['User.Read'] });
    fake.google.mockImplementation(async () =>
      Response.json({
        access_token: 'token',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'email',
      })
    );
    expect(await (await post(root, 'finish', body)).json()).toEqual({
      code: 'scope_missing',
    });
    expect(fake.insert).not.toHaveBeenCalled();
    expect(fake.update).not.toHaveBeenCalled();
    expect(fake.connections).not.toHaveBeenCalled();
  }
);
it('fails closed on a ledger outage', async () => {
  const { body } = await journey(root);
  ledger.failure = { code: 'PGRST202', message: 'private' };
  expect(await (await post(root, 'finish', body)).json()).toEqual({
    code: 'provider_unavailable',
  });
  expect(fake.google).not.toHaveBeenCalled();
});

it('allows only a single exchange across concurrent finishes and repeated returns', async () => {
  const { body, callback } = await journey(root);
  const returnedAgain = await returned(callback, 'code=second');
  const responses = await Promise.all([
    post(root, 'finish', body),
    post(root, 'finish', {
      ...body,
      ticket: returnedAgain.searchParams.get('ticket'),
    }),
  ]);
  expect(responses.map((response) => response.status).sort()).toEqual([
    200, 409,
  ]);
  expect(fake.google).toHaveBeenCalledOnce();
  expect(fake.insert).toHaveBeenCalledOnce();
});

it('uses the original redirect URI when the app finishes on a different host', async () => {
  const { body } = await journey(mount);
  const res = await post(root, 'finish', body);
  expect(res.status).toBe(200);
  const form = new URLSearchParams(
    String(fake.google.mock.calls[0]?.[1]?.body)
  );
  expect(form.get('redirect_uri')).toBe(mount + auth + '/callback');
});

it.each([
  ['google', 'success'],
  ['google', 'failure'],
  ['microsoft', 'success'],
  ['microsoft', 'failure'],
])('logs a safe native %s request summary on %s', async (provider, outcome) => {
  const logs = ['debug', 'log', 'warn', 'error', 'info'] as const;
  const captured = logs.map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {})
  );
  const { body, callback, query } = await journey(root, { provider });
  const secretValues = [
    'private-provider-detail',
    'mock-provider-code',
    query.get('state'),
    body.ticket,
    callback.search,
    'g-access',
    'ms-access',
  ];
  const exchange = provider === 'google' ? fake.google : fake.microsoft;
  if (outcome === 'failure') {
    exchange.mockRejectedValueOnce(new Error(secretValues.join(' ')));
  }

  const response = await post(root, 'finish', body);
  expect(exchange).toHaveBeenCalledOnce();
  expect(response.status).toBe(outcome === 'success' ? 200 : 502);
  if (outcome === 'failure') {
    expect(await response.json()).toEqual({ code: 'provider_unavailable' });
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      'calendar.oauth.failure',
      {
        provider,
        stage: 'exchange',
        code:
          provider === 'google' ? 'transport_error' : 'provider_unavailable',
      }
    );
  }
  expect(console.info).toHaveBeenCalledTimes(3);
  for (const [method, path, status] of [
    ['POST', auth + '/native/start', 200],
    ['GET', callback.pathname, 200],
    ['POST', auth + '/native/finish', response.status],
  ]) {
    expect(console.info).toHaveBeenCalledWith({
      event: 'http.request',
      method,
      path,
      status,
      durationMs: expect.any(Number),
    });
  }
  const output = JSON.stringify(captured.map((spy) => spy.mock.calls));
  for (const value of secretValues) expect(output).not.toContain(value);
});

it('will not open the other provider callback, and HEAD never delivers a ticket', async () => {
  const { callback } = await start(root);
  const head = await request(callback.href, { method: 'HEAD' });
  expect(head.status).toBe(405);
  callback.pathname = auth + '/microsoft/callback';
  const res = await request(callback.href + '&code=x', {
    headers: { 'accept-language': 'en' },
  });
  expect(res.status).toBe(400);
  expect(res.headers.get('content-language')).toBe('en');
  const html = await res.text();
  expect(html).toContain('expired');
  expect(html).not.toMatch(/calendar-connected|<script|href=/u);
});

it('logs a numeric Google status without the response body', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { body } = await journey(root);
  fake.google.mockResolvedValueOnce(
    Response.json(
      { error: 'invalid_grant', error_description: 'private@example.com' },
      { status: 400 }
    )
  );
  expect((await post(root, 'finish', body)).status).toBe(410);
  expect(log).toHaveBeenCalledExactlyOnceWith('calendar.oauth.failure', {
    provider: 'google',
    stage: 'exchange',
    code: 'invalid_grant',
    status: 400,
  });
});
