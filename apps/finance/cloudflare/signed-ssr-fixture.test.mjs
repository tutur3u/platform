import { describe, expect, it } from 'vitest';
import profiles from './native-profiles.json' with { type: 'json' };
import {
  fixtureUserId,
  fixtureWorkspaceId,
  signedSsrFixtureResponse,
} from './signed-ssr-fixture.mjs';

const origins = Object.values(profiles).map(
  ({ rootHost }) => `https://${rootHost}`
);
const paths = [
  `/api/workspaces/${fixtureWorkspaceId}/transactions?itemsPerPage=10&page=1`,
  `/api/workspaces/${fixtureWorkspaceId}/finance/overview?includeConfidential=true&view=date`,
];

it('projects the actor alias only for the requested membership', async () => {
  const url = new URL('/rest/v1/workspaces', 'https://finance-fixture.invalid');
  url.searchParams.set(
    'select',
    '*, populated:workspace_members!inner(), actor_membership:workspace_members(user_id)'
  );
  for (const [actor, expected] of [
    [fixtureUserId, [{ user_id: fixtureUserId }]],
    [fixtureWorkspaceId, []],
  ]) {
    url.searchParams.set('actor_membership.user_id', `eq.${actor}`);
    const response = signedSsrFixtureResponse(
      new Request(url, {
        headers: { accept: 'application/vnd.pgrst.object+json' },
      }),
      [],
      origins[0]
    );
    const row = await response.json();
    expect(row.actor_membership).toEqual(expected);
    expect(row).not.toHaveProperty('workspace_members');
  }
});

describe('SSR fixture credential destination fence', () => {
  it.each(origins)(
    'admits only the exact configured origin %s',
    (financeOrigin) => {
      for (const path of paths) {
        const calls = [];
        const headers = { authorization: 'Bearer synthetic-session' };
        expect(
          signedSsrFixtureResponse(
            new Request(financeOrigin + path, { headers }),
            calls,
            financeOrigin
          )
        ).toBeInstanceOf(Response);
        expect(calls).toHaveLength(1);
        for (const other of origins.filter(
          (origin) => origin !== financeOrigin
        )) {
          expect(
            signedSsrFixtureResponse(
              new Request(other + path, { headers }),
              calls,
              financeOrigin
            )
          ).toBeNull();
          expect(calls).toHaveLength(1);
        }
        expect(
          signedSsrFixtureResponse(
            new Request(financeOrigin + path),
            calls,
            financeOrigin
          )
        ).toBeNull();
      }
    }
  );
});
