import { type AuthServer, endDeviceSession, endDeviceSessions } from '../index';

type Reply = { status: number; body?: unknown } | Error | 'never';

const EXCHANGED: Reply = { status: 200, body: { access_token: 'access-a' } };

function makeServer(reply: (url: string, body: string) => Reply) {
  const fetch = jest.fn<
    ReturnType<AuthServer['fetch']>,
    Parameters<AuthServer['fetch']>
  >(async (url, init) => {
    const answer = reply(url, init.body);
    if (answer === 'never') return new Promise(() => undefined);
    if (answer instanceof Error) throw answer;
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      text: async () => JSON.stringify(answer.body ?? {}),
    };
  });
  const server: AuthServer = {
    authUrl: 'https://auth.example.test/auth/v1',
    apiKey: 'public-key',
    fetch,
    timeoutMs: 20,
  };
  return { fetch, server };
}

const isExchange = (url: string) => url.includes('/token?');

describe('endDeviceSession', () => {
  it("ends the given account's session on this device only", async () => {
    const { fetch, server } = makeServer((url) =>
      isExchange(url) ? EXCHANGED : { status: 204 }
    );

    await expect(endDeviceSession(server, 'refresh-a')).resolves.toBe('ended');

    expect(fetch).toHaveBeenCalledTimes(2);
    const [exchange, logout] = fetch.mock.calls;
    expect(exchange![0]).toBe(
      'https://auth.example.test/auth/v1/token?grant_type=refresh_token'
    );
    expect(JSON.parse(exchange![1].body)).toEqual({
      refresh_token: 'refresh-a',
    });
    expect(exchange![1].headers.Authorization).toBeUndefined();
    expect(logout![0]).toBe(
      'https://auth.example.test/auth/v1/logout?scope=local'
    );
    expect(logout![1].headers.Authorization).toBe('Bearer access-a');
  });

  it.each<[string, Reply]>([
    ['no connection', new Error('offline')],
    ['a server fault', { status: 503 }],
    ['no answer', 'never'],
    ['a refusal without a reason', { status: 401 }],
  ])('cannot confirm it after %s', async (_, failure) => {
    const atExchange = makeServer(() => failure);
    await expect(endDeviceSession(atExchange.server, 'r')).resolves.toBe(
      'unconfirmed'
    );
    expect(atExchange.fetch).toHaveBeenCalledTimes(1);

    const atLogout = makeServer((url) =>
      isExchange(url) ? EXCHANGED : failure
    );
    await expect(endDeviceSession(atLogout.server, 'r')).resolves.toBe(
      'unconfirmed'
    );
  });

  it('counts a session the server no longer knows as ended', async () => {
    const gone = makeServer(() => ({
      status: 400,
      body: { error_code: 'refresh_token_not_found' },
    }));
    await expect(endDeviceSession(gone.server, 'r')).resolves.toBe('ended');
    expect(gone.fetch).toHaveBeenCalledTimes(1);
  });

  it('cannot confirm anything without a saved token', async () => {
    const { fetch, server } = makeServer(() => EXCHANGED);
    await expect(endDeviceSession(server, ' ')).resolves.toBe('unconfirmed');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('endDeviceSessions', () => {
  it('ends the others when one account gets no answer', async () => {
    const { fetch, server } = makeServer((url, body) => {
      if (!isExchange(url)) return { status: 204 };
      return body.includes('refresh-b') ? new Error('offline') : EXCHANGED;
    });
    await expect(
      endDeviceSessions(server, ['refresh-a', 'refresh-b', 'refresh-c'])
    ).resolves.toBe('unconfirmed');
    expect(fetch.mock.calls.filter(([url]) => !isExchange(url))).toHaveLength(
      2
    );
  });
});
