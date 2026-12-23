import assert from 'node:assert/strict';
import test from 'node:test';
import {
  financeRuntime,
  profile,
  profiles,
} from './native-runtime-fixture.mjs';
import {
  fixtureWorkspaceId,
  fixtureWorkspaceName,
  signedSsrFixtureResponse,
  syntheticMountedSessionHeaders,
} from './signed-ssr-fixture.mjs';

test(
  'the emitted Finance Worker names a page by its verified session',
  { skip: profile.rootHost !== profiles.production.rootHost, timeout: 90_000 },
  async (t) => {
    const origin = 'https://tuturuuu.com';
    const base = '/finance';
    let calls = [];
    const runtime = await financeRuntime(t, {
      financeOrigin: origin,
      // Three page loads together need a little over 100 calls.
      operationBudget: 200,
      fixtureResponse: (request) =>
        signedSsrFixtureResponse(request, calls, origin, base, {
          verifiedTotp: true,
        }),
    });

    /** The labels and permission reads of one page load. */
    async function load(login) {
      calls = [];
      const headers = syntheticMountedSessionHeaders(
        runtime.secret,
        'aal2',
        login
      );
      let url = `${origin}${base}/${fixtureWorkspaceId}`;
      let page = await runtime.fetch(url, { headers });
      for (let hop = 0; hop < 4 && [307, 308].includes(page.status); hop++) {
        await page.text();
        url = new URL(page.headers.get('location'), url).href;
        page = await runtime.fetch(url, { headers });
      }
      const html = await page.text();
      assert.equal(page.status, 200, url);
      assert.ok(html.includes(fixtureWorkspaceName));
      const label = (name) => {
        const found = html.match(
          new RegExp(`\\b${name}:\\s*"([a-f0-9]{64})"`, 'u')
        );
        assert.ok(found, `The page has no ${name} label`);
        return found[1];
      };
      assert.ok(calls.includes('/rest/v1/workspace_user_linked_users'));
      return { access: label('access'), session: label('session') };
    }

    const first = await load();
    // A renewal issues a new token for the same session.
    assert.deepEqual(await load({ age: 60 }), first);
    const other = await load({
      sessionId: '1c9ee5a0-7f7e-4a3f-9d0a-3f6f3a1b2c4d',
    });
    assert.notEqual(other.session, first.session);
    assert.notEqual(other.access, first.access);
    assert.deepEqual(runtime.unexpected, []);
  }
);
