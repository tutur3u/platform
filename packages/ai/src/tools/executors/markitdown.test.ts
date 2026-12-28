import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureConsole } from '../../test-fixtures/provider-stream-error';
import type { MiraToolContext } from '../mira-tools';
import {
  convertFileToMarkdownWithHeldCharge,
  executeConvertFileToMarkdown,
} from './markitdown';

const {
  commitFixedAiCreditReservationMock,
  createAdminClientMock,
  releaseFixedAiCreditReservationMock,
  reserveFixedAiCreditsMock,
} = vi.hoisted(() => ({
  commitFixedAiCreditReservationMock: vi.fn(),
  createAdminClientMock: vi.fn(),
  releaseFixedAiCreditReservationMock: vi.fn(),
  reserveFixedAiCreditsMock: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: createAdminClientMock,
}));

vi.mock('../../credits/reservations', () => ({
  commitFixedAiCreditReservation: commitFixedAiCreditReservationMock,
  releaseFixedAiCreditReservation: releaseFixedAiCreditReservationMock,
  reserveFixedAiCredits: reserveFixedAiCreditsMock,
}));

function ownedAttachmentQuery() {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({
      data: { id: 'chat-1', user_id: 'user-1' },
      error: null,
    }),
  };
  return query;
}

function createContext(
  overrides: Partial<MiraToolContext> = {}
): MiraToolContext {
  return {
    userId: 'user-1',
    wsId: 'workspace-1',
    chatId: 'chat-1',
    supabase: {} as MiraToolContext['supabase'],
    timezone: 'UTC',
    ...overrides,
  };
}

describe('executeConvertFileToMarkdown', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('MARKITDOWN_ENDPOINT_URL', 'http://markitdown:8000/markitdown');
    vi.stubEnv('MARKITDOWN_ENDPOINT_SECRET', 'secret');

    reserveFixedAiCreditsMock.mockResolvedValue({
      success: true,
      reservationId: 'reservation-1',
      remainingCredits: 900,
      errorCode: null,
    });
    commitFixedAiCreditReservationMock.mockResolvedValue({
      success: true,
      remainingCredits: 900,
      creditsDeducted: 100,
      errorCode: null,
    });
    releaseFixedAiCreditReservationMock.mockResolvedValue({
      success: true,
      remainingCredits: 1000,
      errorCode: null,
    });
  });

  it.each([
    ['fetch error', null, 'Failed to reach MarkItDown conversion service.'],
    ['HTTP error', 502, 'MarkItDown conversion failed (status 502).'],
    ['JSON error', 200, 'MarkItDown conversion failed.'],
  ] as const)(
    'keeps private upstream data out of logs on %s',
    async (kind, status, expected) => {
      const sentinel = 'private-document-sentinel';
      createAdminClientMock.mockResolvedValue({ rpc: vi.fn() });
      const fetchMock = vi.fn();
      if (status === null) {
        fetchMock.mockRejectedValue(new TypeError(sentinel));
      } else {
        const response = new Response(sentinel, { status });
        if (status === 200) {
          vi.spyOn(response, 'json').mockRejectedValue(
            new SyntaxError(sentinel)
          );
        }
        fetchMock.mockResolvedValue(response);
      }
      vi.stubGlobal('fetch', fetchMock);
      using captured = captureConsole();

      const result = await executeConvertFileToMarkdown(
        { url: 'https://youtu.be/dQw4w9WgXcQ' },
        createContext()
      );

      captured.expectNoPrompt(sentinel);
      expect(result).toEqual({ ok: false, error: expected });
      expect(console.error).toHaveBeenCalledExactlyOnceWith(
        'MarkItDown conversion failed',
        {
          category: kind,
          status,
          requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        }
      );
    }
  );

  it('resolves a re-keyed chat attachment by its original filename', async () => {
    const rekeyed = '0b046a4f-8fc5-41bf-8b2b-1ec94abd0362-123456_report.docx';
    const list = vi.fn().mockResolvedValue({
      data: [{ id: 'file-1', name: rekeyed }],
      error: null,
    });
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.test/signed-report' },
      error: null,
    });
    createAdminClientMock.mockResolvedValue({
      from: ownedAttachmentQuery,
      rpc: vi.fn(),
      storage: { from: vi.fn().mockReturnValue({ createSignedUrl, list }) },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          markdown: '# Converted',
          title: 'Report',
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = (await executeConvertFileToMarkdown(
      { storagePath: 'report.docx' },
      createContext()
    )) as Record<string, unknown>;

    expect(result.ok).toBe(true);
    expect(result.storagePath).toBe(
      `workspace-1/chats/ai/resources/chat-1/${rekeyed}`
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'http://markitdown:8000/markitdown',
      expect.objectContaining({
        body: expect.stringContaining('"filename":"report.docx"'),
      })
    );
  });

  it('treats a filename passed as storagePath as a current chat attachment', async () => {
    const list = vi.fn().mockResolvedValue({
      data: [{ id: 'file-1', name: '123456_report.docx' }],
      error: null,
    });
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.test/signed-report' },
      error: null,
    });
    createAdminClientMock.mockResolvedValue({
      from: ownedAttachmentQuery,
      rpc: vi.fn(),
      storage: {
        from: vi.fn().mockReturnValue({
          createSignedUrl,
          list,
        }),
      },
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          markdown: '# Converted report',
          title: 'Report',
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = (await executeConvertFileToMarkdown(
      { storagePath: 'report.docx' },
      createContext()
    )) as Record<string, unknown>;

    expect(result.ok).toBe(true);
    expect(result.storagePath).toBe(
      'workspace-1/chats/ai/resources/chat-1/123456_report.docx'
    );
    expect(list).toHaveBeenCalledWith(
      'workspace-1/chats/ai/resources/chat-1',
      expect.objectContaining({ limit: 100 })
    );
    expect(createSignedUrl).toHaveBeenCalledWith(
      'workspace-1/chats/ai/resources/chat-1/123456_report.docx',
      120
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'http://markitdown:8000/markitdown',
      expect.objectContaining({
        body: expect.stringContaining('"filename":"report.docx"'),
      })
    );
  });

  it('charges conversion credits for direct YouTube URLs before calling the sidecar', async () => {
    const list = vi.fn();
    const createSignedUrl = vi.fn();
    createAdminClientMock.mockResolvedValue({
      rpc: vi.fn(),
      storage: {
        from: vi.fn().mockReturnValue({
          createSignedUrl,
          list,
        }),
      },
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          markdown: '# Video transcript',
          title: 'Video title',
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = (await executeConvertFileToMarkdown(
      { url: 'https://youtu.be/dQw4w9WgXcQ' },
      createContext()
    )) as Record<string, unknown>;

    expect(result.ok).toBe(true);
    expect(result.url).toBe('https://youtu.be/dQw4w9WgXcQ');
    expect(result.title).toBe('Video title');
    expect(result.markdown).toBe('# Video transcript');
    expect(result.creditsCharged).toBe(100);
    expect(result.metadataOnly).toBeUndefined();
    expect(result.storagePath).toBeNull();
    expect(list).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
    expect(reserveFixedAiCreditsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 100,
        metadata: expect.objectContaining({
          sourceType: 'youtube_url',
          sourceUrl: 'https://youtu.be/dQw4w9WgXcQ',
        }),
        wsId: 'workspace-1',
      }),
      expect.any(Object)
    );
    expect(commitFixedAiCreditReservationMock).toHaveBeenCalledWith(
      'reservation-1',
      expect.objectContaining({
        sourceType: 'youtube_url',
        sourceUrl: 'https://youtu.be/dQw4w9WgXcQ',
      }),
      expect.any(Object)
    );
    const reserveCallOrder =
      reserveFixedAiCreditsMock.mock.invocationCallOrder[0];
    const fetchCallOrder = fetchMock.mock.invocationCallOrder[0];
    expect(reserveCallOrder).toBeDefined();
    expect(fetchCallOrder).toBeDefined();
    expect(reserveCallOrder as number).toBeLessThan(fetchCallOrder as number);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://markitdown:8000/markitdown',
      expect.objectContaining({
        body: expect.stringContaining('"url":"https://youtu.be/dQw4w9WgXcQ"'),
      })
    );
  });

  it('denies user-group files when the caller did not prove group read access', async () => {
    const result = (await executeConvertFileToMarkdown(
      {
        storagePath: 'workspace-1/user-groups/group-1/syllabus.pdf',
      },
      createContext()
    )) as Record<string, unknown>;

    expect(result).toEqual({
      ok: false,
      error: 'You do not have permission to read this user-group file.',
    });
    expect(createAdminClientMock).not.toHaveBeenCalled();
    expect(reserveFixedAiCreditsMock).not.toHaveBeenCalled();
  });

  it.each([
    'workspace-1/user-groups/group-1/../group-2/secret.pdf',
    'workspace-1/user-groups/group-1/%2e%2e/group-2/secret.pdf',
    'workspace-1/user-groups/group-1/%2E%2E/group-2/secret.pdf',
    'workspace-1/user-groups/group-1/%2e./group-2/secret.pdf',
    'workspace-1/user-groups/group-1/.%2e/group-2/secret.pdf',
    'workspace-1/user-groups/group-1/%2fgroup-2/secret.pdf',
    'workspace-1\\user-groups\\group-1\\secret.pdf',
    'workspace-2/user-groups/group-1/secret.pdf',
  ])(
    'rejects unsafe or cross-workspace storage path %s before admin access',
    async (storagePath) => {
      const result = (await executeConvertFileToMarkdown(
        { storagePath },
        createContext({ canReadUserGroupStorage: () => true })
      )) as Record<string, unknown>;

      expect(result.ok).toBe(false);
      expect(createAdminClientMock).not.toHaveBeenCalled();
      expect(reserveFixedAiCreditsMock).not.toHaveBeenCalled();
    }
  );

  it('rejects encoded traversal from the current chat folder before admin access', async () => {
    const result = (await executeConvertFileToMarkdown(
      {
        storagePath: 'workspace-1/chats/ai/resources/chat-1/%2e%2e/secret.pdf',
      },
      createContext()
    )) as Record<string, unknown>;

    expect(result.ok).toBe(false);
    expect(createAdminClientMock).not.toHaveBeenCalled();
    expect(reserveFixedAiCreditsMock).not.toHaveBeenCalled();
  });

  it.each([
    ['syllabus.pdf', 'syllabus.pdf'],
    // A literal percent name is signed with its once-encoded key, the same
    // key the storage provider wrote it under.
    ['literal%41.pdf', 'literal%2541.pdf'],
  ])(
    'converts user-group file %s only after caller-provided storage authorization',
    async (name, signedName) => {
      const createSignedUrl = vi.fn().mockResolvedValue({
        data: { signedUrl: 'https://storage.test/signed-syllabus' },
        error: null,
      });
      const canReadUserGroupStorage = vi.fn().mockResolvedValue(true);
      createAdminClientMock.mockResolvedValue({
        rpc: vi.fn(),
        storage: {
          from: vi.fn().mockReturnValue({
            createSignedUrl,
            list: vi.fn(),
          }),
        },
      });

      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: true,
            markdown: '# Converted syllabus',
            title: 'Syllabus',
          }),
          { status: 200 }
        )
      );
      vi.stubGlobal('fetch', fetchMock);

      const result = (await executeConvertFileToMarkdown(
        {
          storagePath: `workspace-1/user-groups/group-1/${name}`,
        },
        createContext({ canReadUserGroupStorage })
      )) as Record<string, unknown>;

      expect(result.ok).toBe(true);
      expect(result.storagePath).toBe(
        `workspace-1/user-groups/group-1/${name}`
      );
      expect(canReadUserGroupStorage).toHaveBeenCalledWith({
        groupId: 'group-1',
        storagePath: `workspace-1/user-groups/group-1/${name}`,
        wsId: 'workspace-1',
      });
      expect(createSignedUrl).toHaveBeenCalledWith(
        `workspace-1/user-groups/group-1/${signedName}`,
        120
      );
      expect(reserveFixedAiCreditsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 100,
          wsId: 'workspace-1',
        }),
        expect.any(Object)
      );
    }
  );

  it('treats a YouTube URL passed as storagePath as a direct URL', async () => {
    createAdminClientMock.mockResolvedValue({
      rpc: vi.fn(),
      storage: {
        from: vi.fn(),
      },
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          markdown: '# Video transcript',
          title: 'Video title',
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = (await executeConvertFileToMarkdown(
      { storagePath: 'https://youtu.be/dQw4w9WgXcQ' },
      createContext()
    )) as Record<string, unknown>;

    expect(result.ok).toBe(true);
    expect(result.url).toBe('https://youtu.be/dQw4w9WgXcQ');
    expect(result.markdown).toBe('# Video transcript');
    expect(result.creditsCharged).toBe(100);
    expect(reserveFixedAiCreditsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 100,
        metadata: expect.objectContaining({
          sourceType: 'youtube_url',
          sourceUrl: 'https://youtu.be/dQw4w9WgXcQ',
        }),
      }),
      expect.any(Object)
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'http://markitdown:8000/markitdown',
      expect.objectContaining({
        body: expect.stringContaining('"url":"https://youtu.be/dQw4w9WgXcQ"'),
      })
    );
  });

  it('rejects non-YouTube direct URLs before reserving credits', async () => {
    const result = (await executeConvertFileToMarkdown(
      { url: 'https://example.com/article' },
      createContext()
    )) as Record<string, unknown>;

    expect(result).toEqual({
      ok: false,
      error:
        'Invalid URL for MarkItDown. Direct URL conversion currently supports HTTPS YouTube links only.',
    });
    expect(createAdminClientMock).not.toHaveBeenCalled();
    expect(reserveFixedAiCreditsMock).not.toHaveBeenCalled();
  });

  it('still rejects full storage paths outside the current workspace', async () => {
    createAdminClientMock.mockResolvedValue({
      rpc: vi.fn(),
      storage: {
        from: vi.fn(),
      },
    });

    const result = (await executeConvertFileToMarkdown(
      {
        storagePath:
          'other-workspace/chats/ai/resources/chat-1/123456_report.docx',
      },
      createContext()
    )) as Record<string, unknown>;

    expect(result).toEqual({
      ok: false,
      error: 'Invalid storagePath for current workspace.',
    });
    expect(createAdminClientMock).not.toHaveBeenCalled();
    expect(reserveFixedAiCreditsMock).not.toHaveBeenCalled();
  });
});

describe('convertFileToMarkdownWithHeldCharge', () => {
  const convert = () =>
    convertFileToMarkdownWithHeldCharge(
      { url: 'https://youtu.be/dQw4w9WgXcQ' },
      createContext()
    );

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('MARKITDOWN_ENDPOINT_URL', 'http://markitdown:8000/markitdown');
    vi.stubEnv('MARKITDOWN_ENDPOINT_SECRET', 'secret');
    createAdminClientMock.mockResolvedValue({ rpc: vi.fn() });
    reserveFixedAiCreditsMock.mockResolvedValue({
      success: true,
      reservationId: 'reservation-1',
      remainingCredits: 900,
      errorCode: null,
    });
    commitFixedAiCreditReservationMock.mockResolvedValue({
      success: true,
      remainingCredits: 900,
    });
    releaseFixedAiCreditReservationMock.mockResolvedValue({ success: true });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ markdown: '# Converted', title: 'T' }))
    );
  });

  it('leaves the credits held until the caller settles them', async () => {
    const result = await convert();
    expect(result).toMatchObject({ ok: true, markdown: '# Converted' });
    expect(reserveFixedAiCreditsMock).toHaveBeenCalledOnce();
    expect(commitFixedAiCreditReservationMock).not.toHaveBeenCalled();
    expect(releaseFixedAiCreditReservationMock).not.toHaveBeenCalled();

    if (!result.ok) throw new Error('unreachable');
    expect(await result.charge.commit()).toBe(100);
    expect(commitFixedAiCreditReservationMock).toHaveBeenCalledOnce();
    expect(releaseFixedAiCreditReservationMock).not.toHaveBeenCalled();
  });

  it('gives the credits back with the reason of the caller', async () => {
    const result = await convert();
    if (!result.ok) throw new Error('unreachable');
    await result.charge.release('course_not_created');
    expect(releaseFixedAiCreditReservationMock).toHaveBeenCalledExactlyOnceWith(
      'reservation-1',
      expect.objectContaining({ reason: 'course_not_created' }),
      expect.anything()
    );
    expect(commitFixedAiCreditReservationMock).not.toHaveBeenCalled();
  });

  it('repeats a commit whose answer was lost', async () => {
    commitFixedAiCreditReservationMock.mockRejectedValueOnce(new Error('lost'));
    const result = await convert();
    if (!result.ok) throw new Error('unreachable');
    expect(await result.charge.commit()).toBe(100);
    expect(releaseFixedAiCreditReservationMock).not.toHaveBeenCalled();
  });

  it('reports no charge and releases when the credits cannot be taken', async () => {
    commitFixedAiCreditReservationMock.mockResolvedValue({
      success: false,
      errorCode: 'RESERVATION_EXPIRED',
    });
    using _logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await convert();
    if (!result.ok) throw new Error('unreachable');
    expect(await result.charge.commit()).toBe(0);
    expect(releaseFixedAiCreditReservationMock).toHaveBeenCalledOnce();
  });

  it('releases a failed conversion itself and names missing credits', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 502 }))
    );
    using _logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await convert()).ok).toBe(false);
    expect(releaseFixedAiCreditReservationMock).toHaveBeenCalledOnce();

    reserveFixedAiCreditsMock.mockResolvedValue({
      success: false,
      errorCode: 'INSUFFICIENT_CREDITS',
    });
    expect(await convert()).toMatchObject({
      code: 'INSUFFICIENT_CREDITS',
      ok: false,
    });
    expect(releaseFixedAiCreditReservationMock).toHaveBeenCalledOnce();
  });
});
