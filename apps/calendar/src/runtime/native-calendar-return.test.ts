// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  accountId,
  fake,
  input,
  journey,
  post,
  root,
  setup,
  signedIn,
  start,
  visit,
  request,
  verifier,
} from './native-calendar.test.fixtures';
import { sharedFakeCalendarOAuthNonceLedger } from '../lib/calendar/calendar-oauth-nonce-ledger.test-utils';

beforeEach(setup);
afterEach(() => {
  fake.admin.getUserById.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each(['google', 'microsoft'])(
  'asks before handing the %s ticket to the app',
  async (provider) => {
    const { callback, flowId } = await start(root, { provider });
    signedIn('browser-user');
    fake.profile.mockResolvedValue({
      data: { display_name: 'Mai <img src=x onerror="alert()"> & Lan' },
    });
    const { res, html } = await visit(
      callback,
      'code=test&display_name=wrong&provider=wrong&userId=wrong'
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(html).not.toMatch(/window\.opener|postMessage|target="_blank"/iu);
    expect(html).toContain('animation:hold 1s step-end');
    expect(html).toContain(
      '@keyframes hold{from,to{visibility:hidden;pointer-events:none}}'
    );
    expect(fake.admin.getUserById).toHaveBeenCalledExactlyOnceWith('person');
    expect(html).toContain('Email đăng nhập');
    expect(html).toContain('Tên hiển thị');
    expect(html).toContain('signin@example.com');
    expect(fake.profile).toHaveBeenCalledExactlyOnceWith(
      'display_name',
      'id',
      'person'
    );
    expect(html).toContain(
      'Mai &lt;img src=x onerror=&quot;alert()&quot;&gt; &amp; Lan'
    );
    expect(html).toContain(provider === 'google' ? 'Google' : 'Microsoft');
    expect(html).not.toMatch(/wrong|<img|<script|http-equiv|onload=/iu);
    expect(res.headers.get('content-security-policy')).toContain(
      "script-src 'none'"
    );
    const links = [...html.matchAll(/href="([^"]+)"/gu)].map((m) =>
      m[1]!.replaceAll('&amp;', '&')
    );
    const nonce = html.match(/<style nonce="([^"]+)"/u)?.[1];
    expect(nonce).toBeTruthy();
    expect(res.headers.get('content-security-policy')).toContain(
      "style-src 'nonce-" + nonce + "'"
    );
    expect(res.headers.get('content-security-policy')).toContain(
      "frame-ancestors 'none'"
    );
    expect(res.headers.get('content-security-policy')).toContain(
      "default-src 'none'"
    );
    expect(links).toHaveLength(2);
    expect(links[0]).toContain('&ticket=');
    expect(links[1]).toBe(
      'com.tuturuuu.desktop://calendar-connected?flow=' +
        flowId +
        '&result=cancelled'
    );
    expect(html).toContain('Hủy');
    const en = await request(callback.href + '&code=test', {
      headers: { 'accept-language': 'en' },
    });
    const confirmation = await en.text();
    expect(confirmation).toContain('Cancel');
    expect(confirmation).toContain('Sign-in email');
    expect(confirmation).toContain('Display name');
    expect(sharedFakeCalendarOAuthNonceLedger().calls).toHaveLength(0);
  }
);

it.each(['google', 'microsoft'])(
  'connects %s using only the sign-in email when no display name is available',
  async (provider) => {
    for (const data of [
      null,
      { display_name: null },
      { display_name: '  ' },
      { display_name: '\u202E\t' },
    ]) {
      fake.profile.mockResolvedValueOnce({ data, error: null });
      const { callback, flowId } = await start(root, { provider });
      const { res, html } = await visit(callback);
      expect(res.status).toBe(200);
      expect(html).toContain('signin@example.com');
      expect(html).not.toContain('Tên hiển thị');
      expect(html).not.toContain('<dd class="name">');
      const link = new URL(
        html.match(/href="([^"]+)"/u)![1]!.replaceAll('&amp;', '&')
      );
      expect(link.protocol).toBe('com.tuturuuu.desktop:');
      const ticket = link.searchParams.get('ticket');
      expect(
        (await post(root, 'finish', { flowId, ticket, verifier })).status
      ).toBe(200);
    }
  }
);

it('withholds the ticket on a profile lookup failure', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { callback } = await start(root);
  fake.profile
    .mockResolvedValueOnce({
      data: { display_name: 'untrusted' },
      error: { message: 'private' },
    })
    .mockRejectedValueOnce(new Error('private'));
  for (let i = 0; i < 2; i++) {
    const { res, html } = await visit(callback);
    expect(res.status).toBe(503);
    expect(html).not.toMatch(
      /ticket=|href=|untrusted|private|<script|signin@example/u
    );
    expect(log).toHaveBeenLastCalledWith('calendar.oauth.failure', {
      provider: 'google',
      stage: 'account_name',
      code: 'unavailable',
    });
  }
});

it.each([
  ['1.', 'mobile-dev'],
  ['1.', 'nightly'],
  ['', 'nightly'],
])(
  'round-trips a 1,500-character Microsoft code with prefix "%s" in a short %s link',
  async (prefix, client) => {
    signedIn('00000000-0000-4000-8000-000000000001');
    const { callback, flowId } = await start(root, {
      provider: 'microsoft',
      accountId,
      client,
    });
    const code = (prefix + 'Ab-0_Zxy'.repeat(188)).slice(0, 1500);
    const { html } = await visit(callback, 'code=' + code);
    const href = html.match(/href="([^"]+)"/u)![1]!.replaceAll('&amp;', '&');
    expect(href.length).toBeLessThan(2000);
    expect(href).not.toContain(code);
    const ticket = new URL(href).searchParams.get('ticket');
    fake.row.provider = 'microsoft';
    fake.row.user_id = '00000000-0000-4000-8000-000000000001';
    fake.lookup.mockResolvedValue({ data: { id: accountId }, error: null });
    const result = await post(root, 'finish', {
      flowId,
      ticket,
      verifier,
    });
    expect(result.status).toBe(200);
    expect(fake.microsoft).toHaveBeenCalledWith(
      expect.objectContaining({ code })
    );
  }
);

it.each(['user_id', 'ws_id', 'provider', 'account_email'])(
  'prevents an update after the row changes its %s',
  async (field) => {
    const { body } = await journey(root, { accountId });
    fake.lookup.mockResolvedValue({ data: { id: accountId }, error: null });
    fake.row[field] = 'changed';
    const res = await post(root, 'finish', body);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ code: 'other_account' });
    expect(fake.written).not.toHaveBeenCalled();
    expect(fake.connections).not.toHaveBeenCalled();
  }
);

it.each(['google', 'microsoft'])(
  'refuses %s reconnect without stored email before consent',
  async (provider) => {
    for (const account_email of [null, '  ']) {
      fake.account.mockResolvedValue({ data: { account_email } });
      const res = await post(root, 'start', { ...input, provider, accountId });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ code: 'other_account' });
    }
  }
);

it('reports an unavailable Google profile on reconnect without logging the exception', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { body } = await journey(root, { accountId });
  fake.providerEmail.mockImplementationOnce(() => {
    throw new Error('private owner@example.com');
  });
  const res = await post(root, 'finish', body);
  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ code: 'provider_unavailable' });
  expect(log).toHaveBeenCalledExactlyOnceWith('calendar.oauth.failure', {
    provider: 'google',
    stage: 'profile',
    code: 'provider_unavailable',
  });
  expect(fake.update).not.toHaveBeenCalled();
  expect(fake.insert).not.toHaveBeenCalled();
});

it.each(['start', 'finish'])('maps 413 and 429 before %s', async (action) => {
  const { body } = await journey(root);
  const payload = action === 'start' ? input : body;
  const oversized = await post(root, action, {
    ...payload,
    extra: 'a'.repeat(action === 'start' ? 2048 : 10240),
  });
  expect(oversized.status).toBe(413);
  expect(await oversized.json()).toEqual({ code: 'forbidden' });
  fake.limit.mockResolvedValueOnce(
    Response.json(
      { message: 'private' },
      { status: 429, headers: { 'Retry-After': '60' } }
    )
  );
  const limited = await post(root, action, payload);
  expect(limited.status).toBe(429);
  expect(limited.headers.get('Retry-After')).toBe('60');
  expect(await limited.json()).toEqual({ code: 'provider_unavailable' });
  expect(sharedFakeCalendarOAuthNonceLedger().calls).toHaveLength(0);
  expect(fake.google).not.toHaveBeenCalled();
});

it.each(['lookup', 'insert', 'update'])(
  'logs only the provider, stage and safe code on %s failure',
  async (stage) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { body } = await journey(root);
    const error = {
      code: stage === 'insert' ? '23505' : 'private',
      message: 'owner@example.com',
    };
    if (stage === 'lookup')
      fake.lookup.mockResolvedValueOnce({ data: null, error });
    if (stage === 'insert') fake.insert.mockResolvedValueOnce({ error });
    if (stage === 'update') {
      fake.lookup.mockResolvedValueOnce({
        data: { id: accountId },
        error: null,
      });
      fake.updateError.mockReturnValueOnce(error);
    }
    const result = await post(root, 'finish', body);
    expect(await result.json()).toEqual({ code: 'provider_unavailable' });
    expect(log).toHaveBeenCalledExactlyOnceWith('calendar.oauth.failure', {
      provider: 'google',
      stage,
      code: stage === 'insert' ? '23505' : 'database_error',
    });
    expect(fake.connections).not.toHaveBeenCalled();
  }
);

it('preserves literal separators, padding and incomplete base64 groups in provider codes', async () => {
  const { callback, flowId } = await start(root);
  const code = '1.X.Y-abc/ABCdefg1234_-ABCyz+ab=z.01.Ω%';
  const { html } = await visit(callback, 'code=' + encodeURIComponent(code));
  const ticket = html.match(/ticket=([a-zA-Z0-9._-]+)/u)?.[1];
  const result = await post(root, 'finish', { flowId, ticket, verifier });
  expect(result.status).toBe(200);
  const form = new URLSearchParams(
    String(fake.google.mock.calls[0]?.[1]?.body)
  );
  expect(form.get('code')).toBe(code);
});

it('keeps the sign-in address separate from an email-like display name', async () => {
  const logs = (['debug', 'info', 'log', 'warn', 'error'] as const).map(
    (level) => vi.spyOn(console, level).mockImplementation(() => {})
  );
  const { callback, query } = await start(root);
  const email = 'person&team@example.com';
  fake.admin.getUserById.mockResolvedValueOnce({
    data: { user: { id: 'person', email } },
  });
  fake.profile.mockResolvedValueOnce({
    data: {
      display_name:
        '\u202Eother@example.net\u202C\n\t\u2066\u0000\u2028\u2069' +
        'A'.repeat(500),
    },
  });
  const { html, res } = await visit(
    callback,
    'code=test&email=wrong@example.com'
  );
  expect(res.status).toBe(200);
  expect(html).toContain('<dt>Email đăng nhập</dt>');
  expect(html).toContain('<bdi dir="ltr">person&amp;team@example.com</bdi>');
  expect(html).toContain('<dt>Tên hiển thị</dt>');
  const name = html.match(/<bdi dir="auto">([^<]+)<\/bdi>/u)?.[1];
  expect(name).toContain('other@example.net');
  expect(name?.length).toBeLessThanOrEqual(64);
  expect(name).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
  expect(html.indexOf('person&amp;team')).toBeLessThan(
    html.indexOf('other@example.net')
  );
  expect(html).not.toContain('wrong@example.com');
  expect(html).not.toContain(email);
  const links = [...html.matchAll(/href="([^"]+)"/gu)].map((m) => m[1]);
  expect(links).toHaveLength(2);
  expect([query.toString(), ...links].join(' ')).not.toMatch(
    /team(?:@|%40)example/iu
  );
  expect(JSON.stringify([...res.headers])).not.toContain('team@example');
  const output = JSON.stringify(logs.map((log) => log.mock.calls));
  expect(output).not.toMatch(/team@example|other@example/u);
});

it('withholds the handoff when auth cannot supply a safe sign-in email for the initiator', async () => {
  const logs = (['debug', 'info', 'log', 'warn', 'error'] as const).map(
    (level) => vi.spyOn(console, level).mockImplementation(() => {})
  );
  const { callback } = await start(root);
  const email = 'private@example.com';
  const id = 'person';
  fake.admin.getUserById
    .mockResolvedValueOnce({ data: { user: { id } } })
    .mockResolvedValueOnce({ data: { user: { id, email: '  ' } } })
    .mockResolvedValueOnce({ data: { user: { id, email: '\u202E' + email } } })
    .mockResolvedValueOnce({ data: { user: { id: 'different', email } } })
    .mockResolvedValueOnce({
      data: { user: { id, email } },
      error: { message: email },
    })
    .mockRejectedValueOnce(new Error(email));
  for (let i = 0; i < 6; i++) {
    const { res, html } = await visit(callback);
    expect(res.status).toBe(503);
    expect(html.replace('@keyframes hold', '')).not.toMatch(
      /Mai Nguyen|@|href=|ticket=/u
    );
  }
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(
    email
  );
});

it('does not read auth for an invalid, expired or cancelled return', async () => {
  const { callback } = await start(root);
  const invalid = new URL(callback);
  invalid.searchParams.set('state', 'native1.invalid');
  for (const page of [
    await visit(invalid),
    await visit(callback, 'error=access_denied'),
  ]) {
    expect(page.html).not.toContain('signin@example.com');
  }
  try {
    vi.setSystemTime(Date.now() + 601000);
    expect((await visit(callback)).res.status).toBe(400);
  } finally {
    vi.useRealTimers();
  }
  expect(fake.admin.getUserById).not.toHaveBeenCalled();
});

it('does not show the address if the flow expires during the account lookup', async () => {
  const { callback } = await start(root);
  fake.admin.getUserById.mockImplementationOnce(async (id: string) => {
    vi.setSystemTime(Date.now() + 601000);
    return { data: { user: { id, email: 'private@example.com' } } };
  });
  try {
    const { res, html } = await visit(callback);
    expect(res.status).toBe(400);
    expect(html).not.toMatch(/private@example.com|href=|ticket=/u);
  } finally {
    vi.useRealTimers();
  }
});
