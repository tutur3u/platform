import { beforeEach, expect, it, vi } from 'vitest';
import { UPSKII_MEET_MUTATION_SCOPES } from '@/lib/integrations/upskii/constants';
import { resolveExchangeTarget } from './resolve-exchange-target';

const verifyExternalAppSecret = vi.hoisted(() => vi.fn());
vi.mock('./external-apps', () => ({ verifyExternalAppSecret }));

const linkScope = 'upskii-link:write';
const consentScopes = Object.values(UPSKII_MEET_MUTATION_SCOPES);
const resolve = (requestedScopes: string[], signIn = true, appId = 'upskii') =>
  resolveExchangeTarget({
    appId,
    appSecret: 'fixture',
    signIn,
    requestedScopes,
  });

function register(
  id: string,
  requirePkce: boolean,
  allowedScopes: string[] = [linkScope, ...consentScopes]
) {
  verifyExternalAppSecret.mockResolvedValue({
    ok: true,
    app: {
      id,
      requirePkce,
      allowedScopes,
      allowedWorkspaceIds: [],
    },
  });
}

beforeEach(() => register('upskii', true));

it.each(consentScopes)(
  'filters %s to eligible link exchanges',
  async (consentScope) => {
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
    expect(
      await resolve([linkScope, consentScope], true, 'another-app')
    ).toMatchObject({
      scopes: [linkScope],
    });
    register('upskii', true, [linkScope]);
    await expect(resolve([linkScope, consentScope])).rejects.toThrow(
      'app_scope_not_allowed'
    );
  }
);
