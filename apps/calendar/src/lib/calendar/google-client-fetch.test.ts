// @vitest-environment node
import { google, OAuth2Client } from '@tuturuuu/google';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
});

function createClient(
  options: ConstructorParameters<typeof OAuth2Client>[0] = {}
) {
  const auth = new OAuth2Client(options);
  // Checked before any request: without it the client loads node-fetch, and a
  // test would reach Google.
  expect(auth.transporter.defaults.fetchImplementation).toBeTypeOf('function');
  return auth;
}

describe('Google client requests', () => {
  it('reads an API answer through the runtime fetch', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ items: [{ id: 'person@example.test' }] })
    );
    vi.stubGlobal('fetch', fetchMock);
    const auth = createClient();
    auth.setCredentials({ access_token: 'fixture-access' });

    const { data } = await google
      .calendar({ version: 'v3', auth })
      .calendarList.list();

    expect(data.items).toEqual([{ id: 'person@example.test' }]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('renews an access token through the runtime fetch', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({
        access_token: 'renewed-access',
        expires_in: 3600,
        token_type: 'Bearer',
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    const auth = createClient({ clientId: 'fixture', clientSecret: 'fixture' });
    auth.setCredentials({ refresh_token: 'fixture-refresh' });

    const { credentials } = await auth.refreshAccessToken();

    expect(credentials.access_token).toBe('renewed-access');
    expect(credentials.refresh_token).toBe('fixture-refresh');
    expect(credentials.expiry_date).toBeGreaterThan(Date.now());
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('keeps a fetch the caller passes in', () => {
    const fetchImplementation = vi.fn<typeof fetch>();
    const auth = createClient({ transporterOptions: { fetchImplementation } });

    expect(auth.transporter.defaults.fetchImplementation).toBe(
      fetchImplementation
    );
  });
});
