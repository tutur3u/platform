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
    expect(await en.text()).toContain('Cancel');
    expect(sharedFakeCalendarOAuthNonceLedger().calls).toHaveLength(0);
  }
);

it('withholds the ticket if the account cannot be named', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { callback } = await start(root);
  fake.profile
    .mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ data: { display_name: ' ' } })
    .mockResolvedValueOnce({
      data: { display_name: 'untrusted' },
      error: { message: 'private' },
    })
    .mockRejectedValueOnce(new Error('private'));
  for (let i = 0; i < 4; i++) {
    const { res, html } = await visit(callback);
    expect(res.status).toBe(503);
    expect(html).not.toMatch(/ticket=|href=|untrusted|private|<script/u);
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
    const error = { code: 'private', message: 'owner@example.com' };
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
      code: 'database_error',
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
