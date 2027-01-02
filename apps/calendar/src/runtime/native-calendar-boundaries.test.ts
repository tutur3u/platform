// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createNativeFlow,
  hasNativeState,
  nativeFinish,
  openTicket,
  readNativeFlow,
} from '../lib/calendar/native-flow';
import { sharedFakeCalendarOAuthNonceLedger } from '../lib/calendar/calendar-oauth-nonce-ledger.test-utils';
import {
  accountId,
  auth,
  fake,
  input,
  journey,
  mount,
  post,
  request,
  returned,
  root,
  setup,
  start,
  token,
  visit,
  wsId,
} from './native-calendar.test.fixtures';

const ledger = sharedFakeCalendarOAuthNonceLedger();
beforeEach(setup);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('uses a fresh 96-bit nonce for each ticket with the same flow and code', async () => {
  const { callback, body } = await journey(root);
  const again = await returned(callback);
  const nonce = (ticket: string) =>
    Buffer.from(ticket.split('.')[1]!, 'base64url').subarray(0, 12);
  const second = again.searchParams.get('ticket')!;
  expect(openTicket(body)?.code).toBe('mock-provider-code');
  expect(openTicket({ ...body, ticket: second })?.code).toBe(
    'mock-provider-code'
  );
  expect(nonce(body.ticket)).not.toEqual(nonce(second));
});

it('refuses a state signed under a different secret', async () => {
  const { callback } = await start(root);
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'rotated-fixture');
  expect(readNativeFlow('google', callback.searchParams)).toBeNull();
  expect((await visit(callback)).res.status).toBe(400);
  expect(fake.admin.getUserById).not.toHaveBeenCalled();
});

it('refuses a ticket sealed under a different secret', async () => {
  const { body } = await journey(root);
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'rotated-fixture');
  expect(openTicket(body)).toBeNull();
  expect((await post(root, 'finish', body)).status).toBe(400);
  expect(ledger.calls).toHaveLength(0);
});

it('separates provider tickets even when both secrets are equal', async () => {
  vi.stubEnv('MICROSOFT_CLIENT_SECRET', 'mock-google-secret');
  const { body } = await journey(root);
  const switched = {
    ...body,
    ticket: body.ticket.replace(/^google\./u, 'microsoft.'),
  };
  expect(openTicket(switched)).toBeNull();
  expect((await post(root, 'finish', switched)).status).toBe(400);
  expect(ledger.calls).toHaveLength(0);
});

it('rejects signed state as a ticket', async () => {
  const { query, body } = await journey(root);
  const swapped = { ...body, ticket: query.get('state')! };
  expect(nativeFinish.safeParse(swapped).success).toBe(false);
  expect(openTicket(swapped)).toBeNull();
  expect((await post(root, 'finish', swapped)).status).toBe(400);
  expect(ledger.calls).toHaveLength(0);
});

it('rejects a ticket as signed state', async () => {
  const { body } = await journey(root);
  const params = new URLSearchParams({ state: body.ticket });
  expect(hasNativeState(params)).toBe(false);
  expect(readNativeFlow('google', params)).toBeNull();
});

it('refuses truncated tickets before consuming the flow', async () => {
  const { body } = await journey(root);
  for (const ticket of [
    body.ticket.slice(0, -1),
    body.ticket.slice(0, -24),
    body.ticket.slice(0, 22),
  ]) {
    const cut = { ...body, ticket };
    expect(openTicket(cut)).toBeNull();
    expect((await post(root, 'finish', cut)).status).toBe(400);
  }
  expect(ledger.calls).toHaveLength(0);
});

it('checks the complete reconnect identity and returns 404 for an unknown account', async () => {
  fake.account.mockResolvedValueOnce({ data: null, error: null });
  const provider = 'microsoft';
  const result = await post(root, 'start', { ...input, provider, accountId });
  expect(fake.account).toHaveBeenCalledExactlyOnceWith(
    new Map(
      Object.entries({
        user_id: 'person',
        ws_id: wsId,
        provider,
        id: accountId,
      })
    )
  );
  expect(result.status).toBe(404);
  expect(await result.json()).toEqual({ code: 'other_account' });
});

it.each(['start', 'finish'])('requires JSON for native %s', async (action) => {
  const { body } = await journey(root);
  const response = await request(root + auth + '/native/' + action, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'text/plain' },
    body: JSON.stringify(action === 'start' ? input : body),
  });
  expect(response.status).toBe(415);
  expect(await response.json()).toEqual({ code: 'forbidden' });
  expect(ledger.calls).toHaveLength(0);
});

it.each(['google', 'microsoft'])(
  'refuses a first %s grant without provider email',
  async (provider) => {
    const { body } = await journey(root, { provider });
    fake.providerEmail.mockReturnValue(null);
    const result = await post(root, 'finish', body);
    expect(result.status).toBe(502);
    expect(await result.json()).toEqual({ code: 'provider_unavailable' });
    expect(fake.lookup).not.toHaveBeenCalled();
    expect(fake.insert).not.toHaveBeenCalled();
    expect(fake.update).not.toHaveBeenCalled();
  }
);

it('refuses even correctly signed state over 4096 characters', async () => {
  const { state } = createNativeFlow(
    {
      ...input,
      provider: 'google',
      client: 'stable',
      userId: 'person',
      redirectUri: root + '/callback?x=' + 'x'.repeat(3100),
    },
    'mock-google-secret'
  );
  expect(state.length).toBeGreaterThan(4096);
  const callback = new URL(root + auth + '/callback');
  callback.searchParams.set('state', state);
  expect(readNativeFlow('google', callback.searchParams)).toBeNull();
  expect((await visit(callback)).res.status).toBe(400);
  expect(fake.admin.getUserById).not.toHaveBeenCalled();
});

it('refuses repeated authorization codes and restricts the page policy', async () => {
  const { callback } = await start(root);
  const { html, res } = await visit(callback, 'code=one&code=two');
  expect(html).toContain('result=failed');
  expect(html).not.toContain('ticket=');
  expect(fake.admin.getUserById).not.toHaveBeenCalled();
  expect(res.headers.get('cache-control')).toContain('no-store');
  const csp = res.headers.get('content-security-policy');
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("frame-ancestors 'none'");
});

it.each(['google', 'microsoft'])(
  'refuses a %s ticket for a different deployment before consumption',
  async (provider) => {
    const { body } = await journey(root, { provider });
    vi.stubEnv(
      provider === 'google' ? 'GOOGLE_REDIRECT_URI' : 'MICROSOFT_REDIRECT_URI',
      'https://calendar.example.test/callback'
    );
    const result = await post(root, 'finish', body);
    expect(result.status).toBe(400);
    expect(await result.json()).toEqual({ code: 'forbidden' });
    expect(ledger.calls).toHaveLength(0);
    expect(fake.google).not.toHaveBeenCalled();
    expect(fake.microsoft).not.toHaveBeenCalled();
  }
);

it('accepts the configured Google callback when finishing on the production mount', async () => {
  const { body } = await journey(root);
  expect((await post(mount, 'finish', body)).status).toBe(200);
  const form = new URLSearchParams(
    String(fake.google.mock.calls[0]?.[1]?.body)
  );
  expect(form.get('redirect_uri')).toBe(root + auth + '/callback');
});
