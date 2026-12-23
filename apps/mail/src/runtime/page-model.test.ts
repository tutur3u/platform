import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  verifiedSession: vi.fn(),
  profile: vi.fn(),
  workspace: vi.fn(),
  invitation: vi.fn(),
  mailboxMembership: vi.fn(),
  proxy: vi.fn(),
  login: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: {
              ...(await mocks.actor()),
              id,
              email_confirmed_at: '2026-01-01',
              identities: [{ provider: 'email', identity_data: {} }],
            },
          },
          error: null,
        }),
      },
    },
    schema: () => ({
      from: () => ({
        select: () => ({
          eq: (_c1: string, mailboxId: string) => ({
            eq: (_c2: string, userId: string) => ({
              eq: () => ({
                maybeSingle: () => mocks.mailboxMembership(userId, mailboxId),
              }),
            }),
          }),
        }),
      }),
    }),
  }),
}));
vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', async () => ({
  getSatelliteAppSessionUser: mocks.actor,
  getSatelliteSupabaseSessionUser: mocks.verifiedSession,
  deferSatelliteCurrentUser: async (app: string) => ({
    read: Promise.resolve(mocks.profile(app)).then((user) => ({
      user,
      profileRead: true,
    })),
  }),
  satelliteUserForActor: (
    await vi.importActual<typeof import('@tuturuuu/satellite/auth-request')>(
      '@tuturuuu/satellite/auth-request'
    )
  ).satelliteUserForActor,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspace: mocks.workspace,
}));
vi.mock('@tuturuuu/satellite/workspace-invitation', () => ({
  getPendingWorkspaceInvitation: mocks.invitation,
}));
vi.mock('../proxy', () => ({ proxy: mocks.proxy }));
vi.mock('../app/[locale]/(auth)/login/page', () => ({ default: mocks.login }));

import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { MAIL_FOLDERS } from '../app/[locale]/(dashboard)/[wsId]/mail-folders';
import { MAIL_FUNCTION_BASE } from './mail-api-policy';
import { loadPageModel } from './page-model.server';
import { withMailRequest } from './request-context';

const tenant = '68b69ced-d116-452a-b9ea-8a5f068d362f';
function load(path: string, actualPath = '/en/personal/inbox') {
  return withMailRequest(
    {
      request: new Request(`https://mail.tuturuuu.com${actualPath}`),
      responseHeaders: new Headers(),
      waitUntil: () => {},
    },
    () => loadPageModel(path)
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.actor.mockResolvedValue({
    id: 'actor',
    email: 'staff@tuturuuu.com',
    access_token: 'must-not-serialize',
  });
  mocks.profile.mockResolvedValue({ id: 'actor', display_name: 'Actor' });
  mocks.workspace.mockResolvedValue({
    id: tenant,
    personal: false,
    joined: true,
  });
  mocks.invitation.mockResolvedValue(null);
  mocks.proxy.mockResolvedValue(NextResponse.next());
});
describe('Mail page authorization and projections', () => {
  it('resolves every folder in both locales and trims actor authentication objects', async () => {
    for (const prefix of ['', '/vi'])
      for (const folder of MAIL_FOLDERS) {
        const model = await load(`${prefix}/${tenant}/${folder}`);
        expect(model).toMatchObject({
          kind: 'folder',
          folder,
          actorId: 'actor',
          locale: prefix ? 'vi' : 'en',
          workspace: { wsId: tenant, connectedByDefault: false },
        });
        expect(JSON.stringify(model)).not.toContain('must-not-serialize');
        expect(mocks.workspace).toHaveBeenLastCalledWith(
          tenant,
          expect.objectContaining({
            useAdmin: true,
            user: expect.objectContaining({ id: 'actor' }),
          })
        );
      }
  });
  it('adds opted-in timing only after a signed-in folder model is admitted', async () => {
    const url = `https://mail.tuturuuu.com/${tenant}/inbox`;
    const responseHeaders = new Headers();
    const request = new Request(url, {
      headers: { 'sec-fetch-dest': 'document', 'tuturuuu-qa-timing': '1' },
    });

    const run = (headers: Headers) =>
      withMailRequest(
        { request, responseHeaders: headers, waitUntil: () => {} },
        () => loadPageModel(`/${tenant}/inbox`)
      );

    mocks.verifiedSession.mockResolvedValue({
      id: 'actor',
      app_metadata: { qa_test: true },
    });
    await expect(run(responseHeaders)).resolves.toMatchObject({
      kind: 'folder',
    });
    const timing = responseHeaders.get('server-timing');
    for (const label of [
      'actor',
      'workspace-actor',
      'staff',
      'workspace',
      'profile',
    ]) {
      expect(timing).toContain(`${label};dur=`);
    }
    expect(timing).not.toContain('must-not-serialize');

    mocks.verifiedSession.mockResolvedValue({ id: 'actor', app_metadata: {} });
    const regularHeaders = new Headers();
    await expect(run(regularHeaders)).resolves.toMatchObject({
      kind: 'folder',
    });
    expect(regularHeaders.has('server-timing')).toBe(false);

    mocks.actor.mockResolvedValue(null);
    const deniedHeaders = new Headers();
    await expect(run(deniedHeaders)).rejects.toMatchObject({
      options: { href: '/login' },
    });
    expect(deniedHeaders.has('server-timing')).toBe(false);
  });

  it('sends the page while the profile is pending, but not before access', async () => {
    mocks.profile.mockReturnValue(new Promise(() => {}));
    const access = Promise.withResolvers<unknown>();
    mocks.workspace.mockReturnValue(access.promise);
    const settled = vi.fn();
    const page = load(`/${tenant}/inbox`);
    page.then(settled, settled);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).not.toHaveBeenCalled();
    expect(mocks.profile).not.toHaveBeenCalled();
    access.resolve({ id: tenant, personal: false, joined: true });
    await expect(page).resolves.toMatchObject({ kind: 'folder' });
  });

  it.each([
    ['actor', { user: { id: 'actor', display_name: 'N' }, profileRead: true }],
    ['other', { user: null, profileRead: false }],
  ])(
    "hands the page only its own actor's profile (%s)",
    async (id, expected) => {
      mocks.profile.mockResolvedValue({ id, display_name: 'N' });
      const model = await load(`/${tenant}/inbox`);
      if (model.kind !== 'folder') throw new Error('expected a folder');
      await expect(model.workspace.profile).resolves.toEqual(expected);
    }
  );

  it('rejects anonymous callers before workspace or invitation reads', async () => {
    mocks.actor.mockResolvedValue(null);
    await expect(load(`/${tenant}/inbox`)).rejects.toMatchObject({
      options: { href: '/login' },
    });
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(mocks.invitation).not.toHaveBeenCalled();
    expect(mocks.profile).not.toHaveBeenCalled();
  });
  it('retains nonstaff personal-only policy and exact-domain check', async () => {
    for (const email of [
      'user@example.com',
      'staff@tuturuuu.com.attacker.example',
    ]) {
      mocks.actor.mockResolvedValue({ id: 'actor', email });
      await expect(load(`/${tenant}/inbox`)).rejects.toMatchObject({
        options: { href: '/not-available' },
      });
      expect(mocks.invitation).not.toHaveBeenCalled();
      mocks.workspace.mockResolvedValueOnce({
        id: tenant,
        personal: true,
        joined: true,
      });
      expect(await load('/personal/inbox')).toMatchObject({
        kind: 'folder',
        workspace: { connectedByDefault: true, workspaceSlug: 'personal' },
      });
    }
  });
  it('keeps invitation, missing workspace and nonmember branches distinct', async () => {
    const invitation = {
      id: 'invite',
      workspace: { id: tenant, name: 'Invited' },
    };
    mocks.workspace.mockResolvedValue({
      id: tenant,
      personal: false,
      joined: false,
    });
    mocks.invitation.mockResolvedValueOnce(invitation);
    expect(await load(`/${tenant}/inbox`)).toMatchObject({
      kind: 'invitation',
      invitation,
    });
    expect(mocks.profile).not.toHaveBeenCalled();
    await expect(load(`/${tenant}/inbox`)).rejects.toMatchObject({
      options: { href: '/' },
    });
    mocks.workspace.mockResolvedValue(null);
    await expect(load(`/${tenant}/inbox`)).rejects.toMatchObject({
      isNotFound: true,
    });
  });
  it('preserves home/workspace redirects, verify-token and unavailable branches', async () => {
    await expect(load('/')).rejects.toMatchObject({
      options: { href: '/personal/inbox' },
    });
    await expect(load('/vi/personal?mailbox=box')).rejects.toMatchObject({
      options: { href: `/vi/${tenant}/inbox?mailbox=box` },
    });
    expect(
      await load('/verify-token?nextUrl=%2Fpersonal%2Finbox')
    ).toMatchObject({ kind: 'verify-token' });
    expect(await load('/vi/not-available')).toMatchObject({
      kind: 'not-available',
      locale: 'vi',
    });
    await expect(load('/personal/inbox/extra')).rejects.toMatchObject({
      isNotFound: true,
    });
    await expect(load('/%ZZ/inbox')).rejects.toMatchObject({
      isNotFound: true,
    });
    await expect(
      load('https://attacker.example/personal/inbox')
    ).rejects.toThrow('Invalid Mail page origin');
  });
  it('passes login query to the canonical SSO page', async () => {
    const redirect = new Error('central SSO');
    mocks.login.mockRejectedValueOnce(redirect);
    await expect(load('/login?refresh=1&next=%2Fpersonal%2Fsent')).rejects.toBe(
      redirect
    );
    const call = mocks.login.mock.calls[0]?.[0];
    expect(await call.searchParams).toEqual({
      refresh: '1',
      next: '/personal/sent',
    });
  });
  it('runs document policy for native navigation and retains its redirect cookies', async () => {
    const denied = NextResponse.redirect('https://tuturuuu.com/login');
    denied.cookies.set('session', 'refreshed', { httpOnly: true });
    mocks.proxy.mockResolvedValueOnce(denied);
    const responseHeaders = new Headers();
    await expect(
      withMailRequest(
        {
          request: new Request(
            `https://mail.tuturuuu.com${MAIL_FUNCTION_BASE}/page`
          ),
          responseHeaders,
          waitUntil: () => {},
        },
        () => loadPageModel('/personal/inbox')
      )
    ).rejects.toMatchObject({
      options: { href: 'https://tuturuuu.com/login', statusCode: 307 },
    });
    expect(responseHeaders.getSetCookie()).toHaveLength(1);
    expect(mocks.workspace).not.toHaveBeenCalled();
  });
  it('retains refresh cookies when native page resolution redirects after middleware continuation', async () => {
    const middleware = NextResponse.next();
    middleware.cookies.set('app', 'refreshed', { httpOnly: true });
    mocks.proxy.mockResolvedValueOnce(middleware);
    const responseHeaders = new Headers();
    await expect(
      withMailRequest(
        {
          request: new Request(
            `https://mail.tuturuuu.com${MAIL_FUNCTION_BASE}/page`
          ),
          responseHeaders,
          waitUntil: () => {},
        },
        () => loadPageModel('/personal')
      )
    ).rejects.toMatchObject({ options: { href: `/${tenant}/inbox` } });
    expect(responseHeaders.getSetCookie()).toHaveLength(1);
    expect(responseHeaders.getSetCookie()[0]).toContain('app=refreshed');
  });
});

describe('Mail page model under the /mail apex mount', () => {
  function loadMounted(path: string, requestedPath = path) {
    return withMailRequest(
      {
        request: new Request(`https://tuturuuu.com${requestedPath}`),
        appBase: '/mail',
        responseHeaders: new Headers(),
        waitUntil: () => {},
      },
      () => loadPageModel(path)
    );
  }
  it('preserves the mounted browser query and also accepts app-relative router paths', async () => {
    const origin = 'https://tuturuuu.com';
    const next = '/vi/personal/sent?q=a%2Bb&tag=1&tag=2';
    const publicPath = `/mail${next}`;
    const router = createRouter({
      routeTree: createRootRoute(),
      basepath: '/mail',
      history: createMemoryHistory({ initialEntries: [publicPath] }),
      origin,
    });
    mocks.actor.mockResolvedValue(null);

    expect(router.state.location.publicHref).toBe(publicPath);
    for (const path of [router.state.location.publicHref, next]) {
      await expect(loadMounted(path, publicPath)).rejects.toMatchObject({
        options: { href: `/mail/login?${new URLSearchParams({ next })}` },
      });
    }
  });
  it('keeps every app redirect and locale prefix under the mount', async () => {
    await expect(loadMounted('/mail')).rejects.toMatchObject({
      options: { href: '/mail/personal/inbox' },
    });
    await expect(loadMounted('/mail/vi/personal')).rejects.toMatchObject({
      options: { href: `/mail/vi/${tenant}/inbox` },
    });
    expect(await loadMounted(`/mail/vi/${tenant}/sent?q=a+b`)).toMatchObject({
      kind: 'folder',
      folder: 'sent',
      locale: 'vi',
    });
  });
  it('sends anonymous, unavailable and unjoined callers to mounted pages', async () => {
    mocks.actor.mockResolvedValue(null);
    await expect(
      loadMounted(`/mail/vi/${tenant}/sent?q=a%2Bb&tag=1&tag=2`)
    ).rejects.toMatchObject({
      options: {
        href: `/mail/login?next=${encodeURIComponent(
          `/vi/${tenant}/sent?q=a%2Bb&tag=1&tag=2`
        )}`,
      },
    });
    mocks.actor.mockResolvedValue({
      id: 'actor',
      email: 'user@example.com',
    });
    await expect(loadMounted(`/mail/${tenant}/inbox`)).rejects.toMatchObject({
      options: { href: '/mail/not-available' },
    });
    mocks.actor.mockResolvedValue({
      id: 'actor',
      email: 'staff@tuturuuu.com',
    });
    mocks.workspace.mockResolvedValue({
      id: tenant,
      personal: false,
      joined: false,
    });
    await expect(loadMounted(`/mail/${tenant}/inbox`)).rejects.toMatchObject({
      options: { href: '/mail' },
    });
  });
  it('returns mounted loader verifiers to the document proxy without a handoff token', async () => {
    const query = new URLSearchParams({ nextUrl: '/personal/sent?q=a%2Bb' });
    await expect(
      loadMounted('/mail/vi/verify-token?token=handoff-secret&' + query)
    ).rejects.toMatchObject({
      options: {
        href: 'https://tuturuuu.com/mail/verify-token?' + query,
        reloadDocument: true,
      },
    });
  });
  it('rejects paths outside the mount and passes login query through', async () => {
    await expect(loadMounted('/personal/inbox')).rejects.toMatchObject({
      isNotFound: true,
    });
    await expect(
      loadMounted('/mail/login?refresh=1&next=%2Fvi%2Fpersonal%2Fsent')
    ).rejects.toMatchObject({
      options: {
        href: 'https://tuturuuu.com/mail/login?refresh=1&next=%2Fvi%2Fpersonal%2Fsent',
        reloadDocument: true,
      },
    });
  });

  it('redirects foreign, refused, or malformed mailbox query params to inbox instead of throwing in SSR', async () => {
    const staleMailbox = '85abef4b-2fee-4eeb-b273-80e6c8d49e0b';
    const ownMailbox = '5750819e-e05e-48a4-b7d7-23997b6d9071';
    mocks.workspace.mockResolvedValue({
      id: tenant,
      personal: true,
      joined: true,
    });

    // Foreign / unknown mailbox (no membership row) on snoozed route -> redirect to inbox, strip stale params.
    mocks.mailboxMembership.mockResolvedValueOnce({ data: null, error: null });
    await expect(
      load(
        `/personal/snoozed?connected=&mailbox=${staleMailbox}&thread=t1&label=l1&folderId=f1`
      )
    ).rejects.toMatchObject({
      options: { href: '/personal/inbox?connected=' },
    });
    expect(mocks.mailboxMembership).toHaveBeenCalledWith('actor', staleMailbox);

    // Refused / thrown error during SSR membership check -> redirect instead of 500.
    mocks.mailboxMembership.mockRejectedValueOnce(
      Object.assign(new Error('Forbidden'), { status: 403 })
    );
    await expect(
      load(`/personal/snoozed?mailbox=${staleMailbox}`)
    ).rejects.toMatchObject({
      options: { href: '/personal/inbox' },
    });

    // Database error object -> redirect instead of 500.
    mocks.mailboxMembership.mockResolvedValueOnce({
      data: null,
      error: { message: 'permission denied' },
    });
    await expect(
      load(`/vi/personal/snoozed?mailbox=${staleMailbox}`)
    ).rejects.toMatchObject({
      options: { href: '/vi/personal/inbox' },
    });

    // Malformed non-UUID mailbox -> redirect without touching DB.
    mocks.mailboxMembership.mockClear();
    await expect(
      load('/personal/snoozed?mailbox=not-a-uuid')
    ).rejects.toMatchObject({
      options: { href: '/personal/inbox' },
    });
    expect(mocks.mailboxMembership).not.toHaveBeenCalled();

    // Connected mode (?connected=1) does not check managed mailbox access.
    await expect(
      load(`/personal/snoozed?connected=1&mailbox=${staleMailbox}`)
    ).resolves.toMatchObject({
      kind: 'folder',
      folder: 'snoozed',
    });
    expect(mocks.mailboxMembership).not.toHaveBeenCalled();

    // Accessible active mailbox renders normally.
    mocks.mailboxMembership.mockResolvedValueOnce({
      data: { role: 'owner' },
      error: null,
    });
    await expect(
      load(`/personal/snoozed?connected=&mailbox=${ownMailbox}`)
    ).resolves.toMatchObject({
      kind: 'folder',
      folder: 'snoozed',
    });
  });
});
