import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { EdufestClient } from './client';
import { confirmationCode, loginWithBrowser } from './login';

/** Minimal authorization server for the loopback PKCE contract. */
async function authServer(organiser = true) {
  const issued = new Map<string, { challenge: string; redirect: string }>();
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    const input = text ? JSON.parse(text) : {};
    const record = issued.get(input.code);
    issued.delete(input.code);
    const verified =
      record &&
      record.redirect === input.redirect_uri &&
      createHash('sha256').update(input.code_verifier).digest('base64url') ===
        record.challenge;
    response.writeHead(verified && organiser ? 200 : 400, {
      'content-type': 'application/json',
    });
    response.end(
      JSON.stringify(
        verified && organiser
          ? {
              token: 't'.repeat(43),
              expiresAt: Date.now() + 3_600_000,
              user: { id: 'organiser-1', email: 'ops@example.test' },
            }
          : // Every refused exchange answers the same way.
            { error: 'invalid_grant' }
      )
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** Plays the browser: approve on the admin page, then follow the redirect. */
  const browser = (tamper?: (url: URL) => void) => (authorize: string) => {
    const url = new URL(authorize);
    const redirect = new URL(url.searchParams.get('redirect_uri')!);
    const code = `code-${issued.size + 1}`;
    issued.set(code, {
      challenge: url.searchParams.get('code_challenge')!,
      redirect: redirect.toString(),
    });
    redirect.searchParams.set('code', code);
    redirect.searchParams.set('state', url.searchParams.get('state')!);
    tamper?.(redirect);
    void fetch(redirect).catch(() => undefined);
  };
  return {
    browser,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    origin,
  };
}

let close: (() => Promise<void>) | undefined;
afterEach(() => close?.());

describe('EduFest CLI login', () => {
  it('rejects an unapproved origin before opening a browser or starting an exchange', async () => {
    let touched = false;
    await expect(
      loginWithBrowser({
        baseUrl: 'https://unapproved.example',
        open: () => {
          touched = true;
        },
        fetch: async () => {
          touched = true;
          return Response.json({});
        },
        print: () => {},
      })
    ).rejects.toThrow(/not approved/u);
    expect(touched).toBe(false);
  });

  it('derives the approval code the admin page shows from the request state', () => {
    expect(confirmationCode('a1b2c3d4e5f6')).toBe('A1B2-C3D4');
  });

  it('prints the approval code for the request it opened', async () => {
    const server = await authServer();
    close = server.close;
    const printed: string[] = [];
    let state = '';
    await loginWithBrowser({
      baseUrl: server.origin,
      fetch: globalThis.fetch,
      open: (url) => {
        state = new URL(url).searchParams.get('state')!;
        server.browser()(url);
      },
      print: (line) => printed.push(line),
    });
    expect(printed.join('\n')).toContain(confirmationCode(state));
  });

  it('exchanges a loopback PKCE code for a short-lived organiser token', async () => {
    const server = await authServer();
    close = server.close;
    const opened: string[] = [];
    const session = await loginWithBrowser({
      baseUrl: server.origin,
      fetch: globalThis.fetch,
      open: (url) => {
        opened.push(url);
        server.browser()(url);
      },
      print: () => {},
    });
    const authorize = new URL(opened[0]!);
    expect(authorize.pathname).toBe('/admin/cli/authorize');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('redirect_uri')).toMatch(
      /^http:\/\/127\.0\.0\.1:\d+\/callback$/u
    );
    expect(session).toMatchObject({
      baseUrl: server.origin,
      user: { id: 'organiser-1' },
    });
    expect(session.expiresAt).toBeLessThanOrEqual(Date.now() + 12 * 3_600_000);
  });

  it('reports a signed-in account without the organiser grant', async () => {
    const server = await authServer(false);
    close = server.close;
    await expect(
      loginWithBrowser({
        baseUrl: server.origin,
        fetch: globalThis.fetch,
        open: server.browser(),
        print: () => {},
      })
    ).rejects.toThrow(/not an EduFest organiser/u);
  });

  it('ignores a callback with the wrong state', async () => {
    const server = await authServer();
    close = server.close;
    let sent = 0;
    const login = loginWithBrowser({
      baseUrl: server.origin,
      fetch: globalThis.fetch,
      open: (url) => {
        server.browser((redirect) =>
          redirect.searchParams.set('state', 'forged')
        )(url);
        sent++;
        setTimeout(() => server.browser()(url), 50);
      },
      print: () => {},
    });
    await expect(login).resolves.toMatchObject({ user: { id: 'organiser-1' } });
    expect(sent).toBe(1);
  });

  it.skipIf(Boolean(process.versions.bun))(
    'refuses the default credential transport under Node before any request',
    () => {
      expect(() => new EdufestClient({ baseUrl: 'http://127.0.0.1' })).toThrow(
        /requires Bun/u
      );
    }
  );
});
