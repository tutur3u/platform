import { beforeEach, expect, it, vi } from 'vitest';
import { resolveExchangeTarget } from './resolve-exchange-target';

const verifyExternalAppSecret = vi.hoisted(() => vi.fn());
vi.mock('./external-apps', () => ({ verifyExternalAppSecret }));

const linkScope = 'upskii-link:write';
const consentScope = 'upskii:meet:submit';
const resolve = (requestedScopes: string[], signIn = true) =>
  resolveExchangeTarget({
    appId: 'upskii',
    appSecret: 'fixture',
    signIn,
    requestedScopes,
  });

function register(id: string, requirePkce: boolean) {
  verifyExternalAppSecret.mockResolvedValue({
    ok: true,
    app: {
      id,
      requirePkce,
      allowedScopes: [linkScope, consentScope],
      allowedWorkspaceIds: [],
    },
  });
}

beforeEach(() => register('upskii', true));

it('issues a mutation grant only on an explicitly scoped Upskii PKCE link exchange', async () => {
  expect(await resolve([linkScope, consentScope])).toMatchObject({
    scopes: [linkScope, consentScope],
    requirePkce: true,
  });
  expect(await resolve([])).toMatchObject({ scopes: [linkScope] });
  expect(await resolve([linkScope, consentScope], false)).toMatchObject({
    scopes: [linkScope],
  });
  expect(await resolve([consentScope])).toMatchObject({ scopes: [] });
  register('upskii', false);
  expect(await resolve([linkScope, consentScope])).toMatchObject({
    scopes: [linkScope],
  });
  register('another-app', true);
  expect(await resolve([linkScope, consentScope])).toMatchObject({
    scopes: [linkScope],
  });
});
