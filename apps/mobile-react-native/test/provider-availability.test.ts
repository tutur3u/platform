// Synthetic fixtures only.
import { ProviderAvailability } from '../src/auth/provider-availability';
import { availabilityFor, headersOf, json, settingsPath } from './fakes';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('shows both once the server says so, without cookies', async () => {
  const { availability, server } = availabilityFor(() =>
    json({ otpEnabled: false, providerLoginEnabled: true })
  );
  const changed = jest.fn();
  const stop = availability.watch(changed);
  expect(availability.getSnapshot()).toEqual([]);
  await flush();
  expect(availability.getSnapshot()).toEqual(['google', 'apple']);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(server.requests.map(({ path }) => path)).toEqual([
    settingsPath('ios'),
  ]);
  expect(server.requests[0]?.init).toMatchObject({ credentials: 'omit' });
  expect(server.requests[0]?.init.method ?? 'GET').toBe('GET');
  stop();
});

test.each([
  ['off', () => json({ providerLoginEnabled: false })],
  ['missing', () => json({ otpEnabled: true })],
  ['a text', () => json({ providerLoginEnabled: 'true' })],
  ['a number', () => json({ providerLoginEnabled: 1 })],
  ['an error', () => json({ providerLoginEnabled: true }, 500)],
  ['no route', () => ({ status: 404, body: '<html></html>' })],
  ['not JSON', () => ({ status: 200, body: '<html></html>' })],
  [
    'no connection',
    () => {
      throw new TypeError('Network request failed');
    },
  ],
])('%s hides them', async (_name, answer) => {
  let on = true;
  const { availability } = availabilityFor(() =>
    on ? json({ providerLoginEnabled: true }) : answer()
  );
  await availability.refresh();
  expect(availability.getSnapshot()).not.toEqual([]);
  on = false;
  await availability.refresh();
  expect(availability.getSnapshot()).toEqual([]);
});

test('a phone without a provider asks nothing', async () => {
  const { availability, server } = availabilityFor(
    () => json({ providerLoginEnabled: true }),
    []
  );
  await availability.refresh();
  expect(server.requests).toEqual([]);
  expect(availability.getSnapshot()).toEqual([]);
});

test('coming back asks again only for an open sign-in without buttons', async () => {
  let enabled = false;
  const { availability, server } = availabilityFor(() =>
    json({ providerLoginEnabled: enabled })
  );
  availability.resume();
  expect(server.requests).toHaveLength(0);
  const stop = availability.watch(() => undefined);
  await flush();
  enabled = true;
  availability.resume();
  await flush();
  expect(availability.getSnapshot()).toEqual(['google', 'apple']);
  availability.resume();
  await flush();
  expect(server.requests).toHaveLength(2);
  stop();
});

test('an older answer never replaces a newer one', async () => {
  const waiting: ((enabled: boolean) => void)[] = [];
  const availability = new ProviderAvailability({
    supported: ['google'],
    apiBase: 'https://platform.example.test',
    platform: 'android',
    fetch: () =>
      new Promise((resolve) =>
        waiting.push((providerLoginEnabled) =>
          resolve({
            status: 200,
            headers: headersOf(),
            text: async () => JSON.stringify({ providerLoginEnabled }),
          } as Response)
        )
      ),
  });
  const reads = [availability.refresh(), availability.refresh()];
  waiting[1]?.(false);
  await reads[1];
  waiting[0]?.(true);
  await reads[0];
  expect(availability.getSnapshot()).toEqual([]);
});
