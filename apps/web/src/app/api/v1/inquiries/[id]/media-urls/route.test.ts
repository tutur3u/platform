// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const actor = '00000000-0000-4000-8000-000000008001';
const victim = '00000000-0000-4000-8000-000000008099';
const staff = '00000000-0000-4000-8000-000000008088';
const id = '00000000-0000-4000-8000-000000008002';
const otherInquiryId = '00000000-0000-4000-8000-000000008003';

const state = vi.hoisted(() => ({
  actorId: '00000000-0000-4000-8000-000000008001',
  actorEmail: 'user@example.com',
  creatorId: '00000000-0000-4000-8000-000000008001' as string | null,
  rowId: '00000000-0000-4000-8000-000000008002',
  images: [] as string[],
  inquiryExists: true,
  sign: vi.fn(),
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
        { user: { id: state.actorId, email: state.actorEmail } },
        { id }
      ),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createDynamicAdminClient: async () => {
    const query = {
      select: () => query,
      eq: () => query,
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
    return {
      from: () => query,
      storage: { from: () => ({ createSignedUrl: state.sign }) },
    };
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.actorId = actor;
  state.actorEmail = 'user@example.com';
  state.creatorId = actor;
  state.rowId = id;
  state.images = [];
  state.inquiryExists = true;
  state.sign.mockResolvedValue({
    data: { signedUrl: 'https://example.test/signed' },
    error: null,
  });
});

async function postMediaUrls(mediaPaths: string[]) {
  const response = await POST(
    new NextRequest(`http://localhost/api/v1/inquiries/${id}/media-urls`, {
      method: 'POST',
      body: JSON.stringify({ mediaPaths }),
    }),
    { params: Promise.resolve({ id }) }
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

  it('denies non-creator users and non-creator staff on another user inquiry', async () => {
    state.creatorId = victim;
    state.images = [`${victim}/photo.png`, `${id}/photo.png`, 'photo.png'];

    state.actorId = actor;
    state.actorEmail = 'other@example.com';
    expect((await postMediaUrls([`${id}/photo.png`])).status).toBe(403);

    state.actorId = staff;
    state.actorEmail = 'staff@tuturuuu.com';
    expect((await postMediaUrls([`${victim}/photo.png`])).status).toBe(403);
    expect(state.sign).not.toHaveBeenCalled();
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
    // Bare name on requester's row never signs victim's user or inquiry folder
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
