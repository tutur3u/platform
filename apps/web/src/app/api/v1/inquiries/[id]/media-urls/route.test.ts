// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { POST } from './route';

const actor = '00000000-0000-4000-8000-000000008001';
const victim = '00000000-0000-4000-8000-000000008099';
const staff = '00000000-0000-4000-8000-000000008088';
const id = '00000000-0000-4000-8000-000000008002';
const otherInquiryId = '00000000-0000-4000-8000-000000008003';

const state = vi.hoisted(() => ({
  actorId: '00000000-0000-4000-8000-000000008001',
  actorEmail: 'user@example.com',
  actorConfirmed: true,
  creatorId: '00000000-0000-4000-8000-000000008001' as string | null,
  rowId: '00000000-0000-4000-8000-000000008002',
  images: [] as string[] | null,
  inquiryExists: true,
  publicUserCollision: false,
  publicUserLookupError: null as { message: string } | null,
  publicUserLookupThrows: false,
  authUserCollision: false,
  authUserLookupError: null as {
    status?: number;
    code?: string;
    message: string;
  } | null,
  authUserLookupThrows: false,
  usersQuerySpy: vi.fn(),
  authGetUserByIdSpy: vi.fn(),
  sign: vi.fn(),
  membership: vi.fn(),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: state.membership,
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        context: unknown,
        params: unknown
      ) => unknown
    ) =>
    async (request: NextRequest) =>
      handler(
        request,
        {
          user: {
            id: state.actorId,
            email: state.actorEmail,
            email_confirmed_at: state.actorConfirmed
              ? '2026-01-01T00:00:00Z'
              : null,
            identities: [{ provider: 'email', identity_data: {} }],
          },
        },
        { id: state.rowId }
      ),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createDynamicAdminClient: async () => ({
    from: (table: string) => {
      if (table === 'users') {
        state.usersQuerySpy();
        const userQuery = {
          select: () => userQuery,
          eq: () => userQuery,
          maybeSingle: async () => {
            if (state.publicUserLookupThrows) {
              throw new Error('users lookup connection dropped');
            }
            return {
              data: state.publicUserCollision ? { id: state.rowId } : null,
              error: state.publicUserLookupError,
            };
          },
        };
        return userQuery;
      }

      const inquiryQuery = {
        select: () => inquiryQuery,
        eq: () => inquiryQuery,
        maybeSingle: async () => ({
          data: state.inquiryExists
            ? {
                id: state.rowId,
                creator_id: state.creatorId,
                images: state.images,
              }
            : null,
          error: null,
        }),
      };
      return inquiryQuery;
    },
    auth: {
      admin: {
        getUserById: async (targetId: string) => {
          state.authGetUserByIdSpy(targetId);
          if (state.authUserLookupThrows) {
            throw new Error('auth admin network failure');
          }
          if (state.authUserLookupError) {
            return {
              data: { user: null },
              error: state.authUserLookupError,
            };
          }
          return {
            data: {
              user: state.authUserCollision ? { id: state.rowId } : null,
            },
            error: state.authUserCollision
              ? null
              : { status: 404, code: 'user_not_found', message: 'Not found' },
          };
        },
      },
    },
    storage: { from: () => ({ createSignedUrl: state.sign }) },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.actorId = actor;
  state.actorEmail = 'user@example.com';
  state.actorConfirmed = true;
  state.creatorId = actor;
  state.rowId = id;
  state.images = [];
  state.inquiryExists = true;
  state.publicUserCollision = false;
  state.publicUserLookupError = null;
  state.publicUserLookupThrows = false;
  state.authUserCollision = false;
  state.authUserLookupError = null;
  state.authUserLookupThrows = false;
  state.sign.mockResolvedValue({
    data: { signedUrl: 'https://example.test/signed' },
    error: null,
  });
  state.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
});

async function postMediaUrls(mediaPaths: string[]) {
  const response = await POST(
    new NextRequest(
      `http://localhost/api/v1/inquiries/${state.rowId}/media-urls`,
      {
        method: 'POST',
        body: JSON.stringify({ mediaPaths }),
      }
    ),
    { params: Promise.resolve({ id: state.rowId }) }
  );
  return {
    status: response.status,
    body: await response.json(),
  };
}

async function sign(path: string) {
  state.images = [path];
  const { body } = await postMediaUrls([path]);
  return body;
}

describe('POST /api/v1/inquiries/[id]/media-urls', () => {
  it('refuses cross-user attachment path listed on requester own inquiry row', async () => {
    const victimPath = `${victim}/11111111-1111-4111-8111-111111111111-secret.png`;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await sign(victimPath)).toEqual({ urls: {} });
      expect(state.sign).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
      const loggedText = JSON.stringify(warnSpy.mock.calls);
      expect(loggedText).toContain(id);
      expect(loggedText).not.toContain(victimPath);
      expect(loggedText).not.toContain('secret.png');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('refuses owned path not listed in inquiry.images and treats null images as empty', async () => {
    state.images = [`${actor}/listed.png`];
    expect((await postMediaUrls([`${actor}/unlisted.png`])).body).toEqual({
      urls: {},
    });
    expect(state.sign).not.toHaveBeenCalled();

    state.images = null;
    expect((await postMediaUrls([`${actor}/listed.png`])).body).toEqual({
      urls: {},
    });
    expect(state.sign).not.toHaveBeenCalled();
  });

  it('denies inquiry-id and bare-name forms when row.id matches an existing public.users id', async () => {
    state.rowId = victim;
    state.publicUserCollision = true;
    const victimPrefixed = `${victim}/11111111-1111-4111-8111-111111111111-secret.png`;
    const bareName = '11111111-1111-4111-8111-111111111111-secret.png';

    expect(await sign(victimPrefixed)).toEqual({ urls: {} });
    expect(await sign(bareName)).toEqual({ urls: {} });
    expect(state.sign).not.toHaveBeenCalled();
  });

  it('denies inquiry-id and bare-name forms when row.id matches an existing auth.users id', async () => {
    state.rowId = victim;
    state.authUserCollision = true;
    const victimPrefixed = `${victim}/11111111-1111-4111-8111-111111111111-secret.png`;
    const bareName = '11111111-1111-4111-8111-111111111111-secret.png';

    expect(await sign(victimPrefixed)).toEqual({ urls: {} });
    expect(await sign(bareName)).toEqual({ urls: {} });
    expect(state.sign).not.toHaveBeenCalled();
  });

  it('fails closed on public.users or auth.users collision lookup error for legacy paths', async () => {
    state.publicUserLookupError = { message: 'db timeout' };
    expect(await sign(`${id}/legacy.png`)).toEqual({ urls: {} });
    expect(await sign('legacy.png')).toEqual({ urls: {} });
    expect(state.sign).not.toHaveBeenCalled();

    state.publicUserLookupError = null;
    state.authUserLookupError = { status: 500, message: 'auth unavailable' };
    expect(await sign(`${id}/legacy.png`)).toEqual({ urls: {} });
    expect(await sign('legacy.png')).toEqual({ urls: {} });
    expect(state.sign).not.toHaveBeenCalled();
  });

  it('fails closed when auth.admin.getUserById throws during collision lookup', async () => {
    state.authUserLookupThrows = true;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await sign(`${id}/legacy.png`)).toEqual({ urls: {} });
      expect(await sign('legacy.png')).toEqual({ urls: {} });
      expect(state.sign).not.toHaveBeenCalled();
      expect(state.authGetUserByIdSpy).toHaveBeenCalledWith(id);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('fails closed when public.users collision lookup throws', async () => {
    state.publicUserLookupThrows = true;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await sign(`${id}/legacy.png`)).toEqual({ urls: {} });
      expect(await sign('legacy.png')).toEqual({ urls: {} });
      expect(state.sign).not.toHaveBeenCalled();
      expect(state.usersQuerySpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('skips user-id collision lookup when all requested paths use creator prefix', async () => {
    const ownPath = `${actor}/own-upload.png`;
    expect(await sign(ownPath)).toEqual({
      urls: { [ownPath]: 'https://example.test/signed' },
    });
    expect(state.usersQuerySpy).not.toHaveBeenCalled();
    expect(state.authGetUserByIdSpy).not.toHaveBeenCalled();
    expect(state.sign).toHaveBeenCalledTimes(1);
  });

  it('still allows creator-prefixed uploads when row.id collides with a user id', async () => {
    state.rowId = victim;
    state.publicUserCollision = true;
    const ownPath = `${actor}/own-upload.png`;
    expect(await sign(ownPath)).toEqual({
      urls: { [ownPath]: 'https://example.test/signed' },
    });
    expect(state.sign).toHaveBeenCalledTimes(1);
    expect(state.sign).toHaveBeenCalledWith(ownPath, 300);
  });

  it('runs collision lookup and signs only the owned path in a mixed creator/victim batch when row.id collides with victim', async () => {
    state.rowId = victim;
    state.publicUserCollision = true;
    const ownPath = `${actor}/own.png`;
    const victimPath = `${victim}/x.png`;
    state.images = [ownPath, victimPath];

    const result = await postMediaUrls([ownPath, victimPath]);
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      urls: { [ownPath]: 'https://example.test/signed' },
    });
    expect(state.usersQuerySpy).toHaveBeenCalled();
    expect(state.sign).toHaveBeenCalledTimes(1);
    expect(state.sign).toHaveBeenCalledWith(ownPath, 300);
  });

  it('runs collision lookup and denies a bare filename starting with creator id when row.id collides with victim', async () => {
    state.rowId = victim;
    state.publicUserCollision = true;
    const bareActorPrefixed = `${actor}.png`;

    expect(await sign(bareActorPrefixed)).toEqual({ urls: {} });
    expect(state.usersQuerySpy).toHaveBeenCalled();
    expect(state.sign).not.toHaveBeenCalled();
  });

  it('refuses foreign inquiry prefix and lookalike prefixes', async () => {
    for (const path of [
      `${otherInquiryId}/secret.png`,
      `${actor}-evil/secret.png`,
      `${id}-evil/secret.png`,
    ]) {
      expect(await sign(path)).toEqual({ urls: {} });
    }
    expect(state.sign).not.toHaveBeenCalled();
  });

  it.each([
    `${actor}/%2e%2e/foreign.png`,
    `${actor}/%252e%252e/foreign.png`,
    `${actor}/../foreign.png`,
    `${actor}/%2f../foreign.png`,
    `${actor}/%5c../foreign.png`,
    `${actor}\\foreign.png`,
    `${actor}//photo.png`,
    `/${actor}/photo.png`,
    `//${actor}/photo.png`,
    `${actor}/photo.png\n`,
    `${actor}/photo\u0000.png`,
    `${actor}/photo%20name.png`,
    'https://evil.example.test/secret.png',
    'https:evil.png',
    `${id}//photo.png`,
    `/${id}/photo.png`,
    '../secret.png',
    '..',
    '.',
    'photo%20name.png',
    'photo\\secret.png',
    `${'a'.repeat(256)}.png`,
  ])('rejects unsafe stored path %s before signing', async (path) => {
    expect(await sign(path)).toEqual({ urls: {} });
    expect(state.sign).not.toHaveBeenCalled();
  });

  it('denies inquiries with NULL creator_id even if stored path matches requester prefix', async () => {
    state.creatorId = null;
    state.images = [`${actor}/photo.png`, `${id}/photo.png`, 'photo.png'];
    const result = await postMediaUrls([`${actor}/photo.png`]);
    expect(result.status).toBe(403);
    expect(state.sign).not.toHaveBeenCalled();
  });

  it('denies other members and unverified staff addresses on another user inquiry', async () => {
    state.creatorId = victim;
    state.images = [`${victim}/photo.png`, `${id}/photo.png`, 'photo.png'];

    state.actorEmail = 'other@example.com';
    expect((await postMediaUrls([`${id}/photo.png`])).status).toBe(403);

    state.actorId = staff;
    state.actorEmail = 'staff@tuturuuu.com';
    state.actorConfirmed = false;
    expect((await postMediaUrls([`${victim}/photo.png`])).status).toBe(403);
    expect(state.sign).not.toHaveBeenCalled();
  });

  it.each(['staff@tuturuuu.com', 'staff@xwf.tuturuuu.com'])(
    'signs only the pictures listed on the inquiry for %s',
    async (email) => {
      state.actorId = staff;
      state.actorEmail = email;
      state.creatorId = victim;
      state.images = [`${victim}/photo.png`];
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      expect(
        await postMediaUrls([`${victim}/photo.png`, `${victim}/unlisted.png`])
      ).toEqual({
        status: 200,
        body: {
          urls: { [`${victim}/photo.png`]: 'https://example.test/signed' },
        },
      });
      expect(state.sign).toHaveBeenCalledExactlyOnceWith(
        `${victim}/photo.png`,
        300
      );
      expect(state.membership).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ userId: staff, wsId: ROOT_WORKSPACE_ID })
      );
    }
  );

  it.each([
    [{ ok: false, error: 'membership_missing' }, 403],
    [{ ok: false, error: 'membership_type_mismatch' }, 403],
    [{ ok: false, error: 'membership_lookup_failed' }, 500],
  ])(
    'signs nothing for staff when membership is %j',
    async (result, status) => {
      state.actorId = staff;
      state.actorEmail = 'staff@tuturuuu.com';
      state.creatorId = victim;
      state.images = [`${victim}/photo.png`];
      state.membership.mockResolvedValue(result);

      const response = await postMediaUrls([`${victim}/photo.png`]);
      expect(response.status).toBe(status);
      expect(Object.keys(response.body)).toEqual(['message']);
      expect(JSON.stringify(response.body)).not.toContain('photo.png');
      expect(state.sign).not.toHaveBeenCalled();
    }
  );

  it('gives a root workspace member without a staff address nothing', async () => {
    state.actorId = staff;
    state.actorEmail = 'member@example.com';
    state.creatorId = victim;
    state.images = [`${victim}/photo.png`];

    expect(await postMediaUrls([`${victim}/photo.png`])).toEqual({
      status: 403,
      body: { message: 'Forbidden' },
    });
    expect(state.sign).not.toHaveBeenCalled();
  });

  it('lets a staff creator open their own pictures without membership', async () => {
    state.actorId = staff;
    state.actorEmail = 'staff@tuturuuu.com';
    state.creatorId = staff;
    state.images = [`${staff}/photo.png`];
    state.membership.mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });

    expect((await postMediaUrls([`${staff}/photo.png`])).status).toBe(200);
    expect(state.membership).not.toHaveBeenCalled();
  });

  it('signs creator own prefixed upload path once with encoded segments', async () => {
    const path = `${actor}/café photo.png`;
    expect(await sign(path)).toEqual({
      urls: { [path]: 'https://example.test/signed' },
    });
    expect(state.sign).toHaveBeenCalledTimes(1);
    expect(state.sign).toHaveBeenCalledWith(
      `${actor}/caf%C3%A9%20photo.png`,
      300
    );
  });

  it('signs legacy inquiry-prefixed path directly once without fallback', async () => {
    const path = `${id}/photo name.png`;
    expect(await sign(path)).toEqual({
      urls: { [path]: 'https://example.test/signed' },
    });
    expect(state.sign).toHaveBeenCalledTimes(1);
    expect(state.sign).toHaveBeenCalledWith(`${id}/photo%20name.png`, 300);
  });

  it('signs legacy bare-name entry exclusively under the row own inquiry id folder', async () => {
    const bareName = 'legacy shot.png';
    expect(await sign(bareName)).toEqual({
      urls: { [bareName]: 'https://example.test/signed' },
    });
    expect(state.sign).toHaveBeenCalledTimes(1);
    expect(state.sign).toHaveBeenCalledWith(`${id}/legacy%20shot.png`, 300);
    expect(state.sign).not.toHaveBeenCalledWith(
      expect.stringContaining(victim),
      expect.anything()
    );
    expect(state.sign).not.toHaveBeenCalledWith(
      expect.stringContaining(otherInquiryId),
      expect.anything()
    );
  });

  it('does not fall back to a second unchecked path when signing fails and logs only inquiryId', async () => {
    state.sign.mockResolvedValueOnce({
      data: null,
      error: { message: 'missing' },
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const path = `${actor}/missing-secret.png`;
    try {
      expect(await sign(path)).toEqual({ urls: {} });
      expect(state.sign).toHaveBeenCalledTimes(1);
      expect(state.sign).toHaveBeenCalledWith(path, 300);
      expect(warnSpy).toHaveBeenCalled();
      const loggedText = JSON.stringify(warnSpy.mock.calls);
      expect(loggedText).toContain(id);
      expect(loggedText).not.toContain(path);
      expect(loggedText).not.toContain('missing-secret.png');
    } finally {
      warnSpy.mockRestore();
    }
  });
});
