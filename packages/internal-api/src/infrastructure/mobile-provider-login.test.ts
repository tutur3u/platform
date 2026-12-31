import { expect, it, vi } from 'vitest';
import { getMobileProviderLogin, updateMobileProviderLogin } from './mobile';

it('reads and saves only the phone sign-in switch', async () => {
  const state = { checkedAt: '2027-01-01T04:42:00.000Z', enabled: true };
  const fetchMock = vi.fn(async () => Response.json(state));
  const options = {
    baseUrl: 'https://internal.example.com',
    fetch: fetchMock as unknown as typeof fetch,
  };
  const url =
    'https://internal.example.com/api/v1/infrastructure/mobile-provider-login';

  await expect(getMobileProviderLogin(options)).resolves.toEqual(state);
  await expect(updateMobileProviderLogin(true, options)).resolves.toEqual(
    state
  );

  expect(fetchMock).toHaveBeenNthCalledWith(
    1,
    url,
    expect.objectContaining({ cache: 'no-store' })
  );
  expect(fetchMock).toHaveBeenNthCalledWith(
    2,
    url,
    expect.objectContaining({
      body: JSON.stringify({ enabled: true }),
      method: 'PUT',
    })
  );
});
