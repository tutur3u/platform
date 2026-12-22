import { expect, it, vi } from 'vitest';
import { TuturuuuUserClient } from './platform';

it('links and clears a workspace binding', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () => Response.json({}));
  const { admin } = new TuturuuuUserClient({
    accessToken: 'test-only-token',
    baseUrl: 'https://tuturuuu.com',
    fetch,
  }).external;

  await admin.bind('workspace-1', 'template-1');
  await admin.bind('workspace-1', null);

  expect(
    fetch.mock.calls.map(([url, init]) => [
      url,
      init?.method,
      JSON.parse(String(init?.body)),
    ])
  ).toEqual([
    [
      'https://tuturuuu.com/api/v1/admin/external-project-bindings/workspace-1',
      'PATCH',
      { canonicalId: 'template-1' },
    ],
    [
      'https://tuturuuu.com/api/v1/admin/external-project-bindings/workspace-1',
      'PATCH',
      { canonicalId: null },
    ],
  ]);
});
