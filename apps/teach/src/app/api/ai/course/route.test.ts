import { type NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const GROUP_ID = '11111111-1111-4111-8111-111111111111';

const mocks = vi.hoisted(() => ({
  checkAiCredits: vi.fn(),
  checkRateLimit: vi.fn(),
  commit: vi.fn(),
  convertFile: vi.fn(),
  deductAiCredits: vi.fn(),
  generateObject: vi.fn(),
  google: vi.fn(() => 'google-model'),
  readPrices: vi.fn(),
  release: vi.fn(),
  requireTeachWorkspaceAccess: vi.fn(),
  serverLogger: {
    error: vi.fn(),
  },
  sessionSupabase: {
    from: vi.fn(),
  },
  withAiMemory: vi.fn(async ({ model }: { model: unknown }) => model),
}));

vi.mock('@ai-sdk/google', () => ({
  google: (...args: Parameters<typeof mocks.google>) => mocks.google(...args),
}));

vi.mock('@tuturuuu/ai/memory', () => ({
  withAiMemory: (...args: Parameters<typeof mocks.withAiMemory>) =>
    mocks.withAiMemory(...args),
}));

vi.mock('@tuturuuu/ai/tools/executors/markitdown', () => ({
  convertFileToMarkdownWithHeldCharge: (
    ...args: Parameters<typeof mocks.convertFile>
  ) => mocks.convertFile(...args),
}));

vi.mock('@tuturuuu/ai/chat/ai-data-consent', () => ({
  enforceAiDataConsent: async () => null,
}));

vi.mock('@tuturuuu/ai/credits/cap-output-tokens', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/ai/credits/cap-output-tokens')
  >()),
  readModelTokenPrices: () => mocks.readPrices(),
}));

vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: (...args: Parameters<typeof mocks.checkAiCredits>) =>
    mocks.checkAiCredits(...args),
  deductAiCredits: (...args: Parameters<typeof mocks.deductAiCredits>) =>
    mocks.deductAiCredits(...args),
}));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: (...args: Parameters<typeof mocks.checkRateLimit>) =>
    mocks.checkRateLimit(...args),
}));

vi.mock('ai', () => ({
  NoObjectGeneratedError: {
    isInstance: (error: { name?: string }) =>
      error?.name === 'AI_NoObjectGeneratedError',
  },
  generateObject: (...args: Parameters<typeof mocks.generateObject>) =>
    mocks.generateObject(...args),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (handler: unknown) => async (request: Request) =>
    (
      handler as (
        request: Request,
        context: {
          supabase: typeof mocks.sessionSupabase;
          user: { id: string };
        }
      ) => Promise<Response>
    )(request, {
      supabase: mocks.sessionSupabase,
      user: { id: 'user-1' },
    }),
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: mocks.serverLogger,
}));

vi.mock('@tuturuuu/education-core/teach/api', () => ({
  requireTeachWorkspaceAccess: (
    ...args: Parameters<typeof mocks.requireTeachWorkspaceAccess>
  ) => mocks.requireTeachWorkspaceAccess(...args),
}));

function createCourseRequest(overrides: Record<string, unknown> = {}) {
  return new Request('http://localhost/api/ai/course', {
    body: JSON.stringify({
      fileName: 'syllabus.pdf',
      groupId: GROUP_ID,
      storagePath: `workspace-1/user-groups/${GROUP_ID}/syllabus.pdf`,
      wsId: 'workspace-1',
      ...overrides,
    }),
    method: 'POST',
  }) as NextRequest;
}

/** A workspace whose module insert answers with `insertResult`. */
function mockWorkspace(insertResult: { data: unknown; error: unknown }) {
  const lookup = (data: unknown) =>
    createMaybeSingleQuery({ data, error: null });
  const insertModules = vi.fn(() => ({ select: async () => insertResult }));
  const tables: Record<string, unknown> = {
    workspace_course_module_groups: lookup({ id: 'module-group-1' }),
    workspace_course_modules: {
      insert: insertModules,
      select: () => lookup({ sort_key: 4 }),
    },
    workspace_user_groups: lookup({ id: GROUP_ID, ws_id: 'workspace-1' }),
  };
  mocks.requireTeachWorkspaceAccess.mockResolvedValue({
    normalizedWsId: 'workspace-1',
    sbAdmin: { from: (table: string) => tables[table] },
    userId: 'user-1',
  });
  return insertModules;
}

const SAVED = {
  data: [{ id: 'module-1', name: 'Generated module', sort_key: 5 }],
  error: null,
};

function createMaybeSingleQuery(result: { data: unknown; error: unknown }) {
  const query = {
    eq: vi.fn(() => query),
    limit: vi.fn(() => query),
    maybeSingle: vi.fn(async () => result),
    order: vi.fn(() => query),
    select: vi.fn(() => query),
  };

  return query;
}

describe('course generation route', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();

    mocks.generateObject.mockResolvedValue({
      object: {
        modules: [
          {
            name: 'Generated module',
            sections: [
              { content: 'First section content.', title: 'First section' },
              { content: 'Second section content.', title: 'Second section' },
            ],
          },
        ],
      },
      usage: { inputTokens: 900, outputTokens: 300 },
    });
    // One credit pays 333 input tokens or 40 output tokens.
    mocks.readPrices.mockResolvedValue({
      inputPricePerToken: 0.000_000_3,
      outputPricePerToken: 0.000_002_5,
    });
    mocks.checkRateLimit.mockResolvedValue({ allowed: true, headers: {} });
    mocks.commit.mockResolvedValue(100);
    mocks.release.mockResolvedValue(undefined);
    mocks.checkAiCredits.mockResolvedValue({
      allowed: true,
      maxOutputTokens: null,
      remainingCredits: 2000,
    });
    mocks.deductAiCredits.mockResolvedValue({
      creditsDeducted: 7,
      success: true,
    });
    mocks.convertFile.mockResolvedValue({
      charge: { commit: mocks.commit, release: mocks.release },
      markdown: '# Source syllabus',
      ok: true,
      title: 'Syllabus',
      truncated: false,
    });
  });

  it('requires group update and view permissions before reading storage files', async () => {
    mocks.requireTeachWorkspaceAccess.mockResolvedValue(
      NextResponse.json(
        { message: 'Insufficient permissions' },
        { status: 403 }
      )
    );

    const { POST } = await import('./route');
    const response = await POST(createCourseRequest());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message: 'Insufficient permissions',
    });
    expect(mocks.requireTeachWorkspaceAccess).toHaveBeenCalledWith({
      context: {
        supabase: mocks.sessionSupabase,
        user: { id: 'user-1' },
      },
      permission: ['update_user_groups', 'view_user_groups'],
      wsId: 'workspace-1',
    });
    expect(mocks.convertFile).not.toHaveBeenCalled();
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it('normalizes authorized group storage paths before conversion', async () => {
    const groupLookup = createMaybeSingleQuery({
      data: { id: GROUP_ID, ws_id: 'workspace-1' },
      error: null,
    });
    const moduleGroupLookup = createMaybeSingleQuery({
      data: { id: 'module-group-1' },
      error: null,
    });
    const maxSortKeyLookup = createMaybeSingleQuery({
      data: { sort_key: 4 },
      error: null,
    });
    const modulesTable = {
      insert: vi.fn(() => ({
        select: vi.fn(async () => ({
          data: [{ id: 'module-1', name: 'Generated module', sort_key: 5 }],
          error: null,
        })),
      })),
      select: vi.fn(() => maxSortKeyLookup),
    };
    const sbAdmin = {
      from: vi.fn((table: string) => {
        if (table === 'workspace_user_groups') {
          return groupLookup;
        }

        if (table === 'workspace_course_module_groups') {
          return moduleGroupLookup;
        }

        if (table === 'workspace_course_modules') {
          return modulesTable;
        }

        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    mocks.requireTeachWorkspaceAccess.mockResolvedValue({
      normalizedWsId: 'workspace-1',
      sbAdmin,
      userId: 'user-1',
    });

    const { POST } = await import('./route');
    const response = await POST(
      createCourseRequest({
        storagePath: `user-groups/${GROUP_ID}/syllabus.pdf`,
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      createdModules: [{ id: 'module-1', name: 'Generated module' }],
      metadata: {
        title: 'Syllabus',
        totalModules: 1,
      },
    });
    expect(mocks.convertFile).toHaveBeenCalledWith(
      {
        fileName: 'syllabus.pdf',
        maxCharacters: 120_000,
        storagePath: `workspace-1/user-groups/${GROUP_ID}/syllabus.pdf`,
      },
      expect.objectContaining({
        supabase: mocks.sessionSupabase,
        userId: 'user-1',
        wsId: 'workspace-1',
      })
    );

    const convertContext = mocks.convertFile.mock.calls[0]?.[1];
    expect(
      convertContext.canReadUserGroupStorage({
        groupId: GROUP_ID,
        storagePath: `workspace-1/user-groups/${GROUP_ID}/syllabus.pdf`,
        wsId: 'workspace-1',
      })
    ).toBe(true);
    expect(
      convertContext.canReadUserGroupStorage({
        groupId: '22222222-2222-4222-8222-222222222222',
        storagePath: `workspace-1/user-groups/${GROUP_ID}/syllabus.pdf`,
        wsId: 'workspace-1',
      })
    ).toBe(false);
  });

  it.each([
    `workspace-1/user-groups/${GROUP_ID}/../other/secret.pdf`,
    `workspace-1/user-groups/${GROUP_ID}/%2e%2e/other/secret.pdf`,
    `workspace-1/user-groups/${GROUP_ID}/%2E%2E/other/secret.pdf`,
    `workspace-1/user-groups/${GROUP_ID}/%2e./other/secret.pdf`,
    `workspace-1/user-groups/${GROUP_ID}/.%2e/other/secret.pdf`,
    `workspace-1/user-groups/${GROUP_ID}/%2fother/secret.pdf`,
    `workspace-2/user-groups/${GROUP_ID}/secret.pdf`,
    `https://storage.test/workspace-1/user-groups/${GROUP_ID}/secret.pdf`,
  ])(
    'rejects invalid group object path before conversion: %s',
    async (storagePath) => {
      mocks.requireTeachWorkspaceAccess.mockResolvedValue({
        normalizedWsId: 'workspace-1',
        sbAdmin: {},
        userId: 'user-1',
      });

      const { POST } = await import('./route');
      const response = await POST(createCourseRequest({ storagePath }));

      expect(response.status).toBe(403);
      expect(mocks.convertFile).not.toHaveBeenCalled();
      expect(mocks.generateObject).not.toHaveBeenCalled();
    }
  );

  it('writes the course with the platform model and charges both steps once it is saved', async () => {
    const insertModules = mockWorkspace(SAVED);
    const { POST } = await import('./route');
    const response = await POST(createCourseRequest());

    expect(response.status).toBe(200);
    expect((await response.json()).metadata.creditsCharged).toBe(107);
    expect(mocks.google).toHaveBeenCalledWith('gemini-3.5-flash-lite');
    expect(mocks.commit).toHaveBeenCalledOnce();
    expect(insertModules.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.commit.mock.invocationCallOrder[0]!
    );
    expect(insertModules.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.deductAiCredits.mock.invocationCallOrder[0]!
    );
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it('gives the credits back and keeps provider text private when the AI fails', async () => {
    mockWorkspace(SAVED);
    mocks.generateObject.mockRejectedValue(
      new Error('model not found: private-document-sentinel')
    );
    using logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { POST } = await import('./route');
    const response = await POST(createCourseRequest());

    expect(response.status).toBe(500);
    const message =
      "We couldn't create the course. You weren't charged. Please try again in a few minutes.";
    await expect(response.json()).resolves.toEqual({
      code: 'COURSE_NOT_CREATED',
      error: message,
      message,
    });
    expect(mocks.release).toHaveBeenCalledExactlyOnceWith('course_not_created');
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(mocks.deductAiCredits).not.toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toContain('sentinel');
  });

  it('gives the credits back when the course cannot be saved', async () => {
    mockWorkspace({
      data: null,
      error: { code: '23514', message: 'sentinel' },
    });
    using logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { POST } = await import('./route');
    const response = await POST(createCourseRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: 'COURSE_NOT_CREATED' });
    expect(mocks.release).toHaveBeenCalledOnce();
    expect(mocks.commit).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledWith('Failed to generate course', {
      code: '23514',
      errorName: 'UnknownError',
      step: 'module insert',
    });
  });

  it.each([
    [undefined, 500, 'COURSE_FILE_NOT_READ'],
    ['INSUFFICIENT_CREDITS', 403, 'COURSE_CREDITS_INSUFFICIENT'],
  ])(
    'stops before the AI when conversion fails with %s',
    async (code, status, expected) => {
      mockWorkspace(SAVED);
      mocks.convertFile.mockResolvedValue({
        code,
        error: 'internal',
        ok: false,
      });
      const { POST } = await import('./route');
      const response = await POST(createCourseRequest());

      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ code: expected });
      expect(mocks.generateObject).not.toHaveBeenCalled();
      expect(mocks.commit).not.toHaveBeenCalled();
    }
  );

  it('allows ten tries per person in ten minutes', async () => {
    mockWorkspace(SAVED);
    mocks.checkRateLimit.mockResolvedValue(
      Response.json({}, { headers: { 'Retry-After': '240' }, status: 429 })
    );
    const { POST } = await import('./route');
    const response = await POST(createCourseRequest());

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('240');
    expect(await response.json()).toMatchObject({
      code: 'COURSE_TOO_MANY_TRIES',
    });
    expect(mocks.checkRateLimit).toHaveBeenCalledExactlyOnceWith(
      'teach:course-generation:user:user-1',
      { maxRequests: 10, windowMs: 600_000 }
    );
    expect(mocks.convertFile).not.toHaveBeenCalled();
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it('limits the answer to 32,000 tokens and 120 seconds', async () => {
    mockWorkspace(SAVED);
    using timeout = vi.spyOn(AbortSignal, 'timeout');
    const { POST } = await import('./route');
    expect((await POST(createCourseRequest())).status).toBe(200);
    expect(timeout).toHaveBeenCalledWith(120_000);
    expect(mocks.generateObject).toHaveBeenCalledWith(
      expect.objectContaining({
        abortSignal: timeout.mock.results[0]?.value,
        maxOutputTokens: 32_000,
      })
    );
  });

  it.each(['shortened', 'unreadable', 'late'])(
    'saves and charges nothing for a %s answer',
    async (kind) => {
      const insertModules = mockWorkspace(SAVED);
      using _logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      using timeout = vi.spyOn(AbortSignal, 'timeout');
      if (kind === 'shortened') {
        mocks.generateObject.mockResolvedValue({
          finishReason: 'length',
          object: { modules: [{ content: 'Half', name: 'Half a course' }] },
          usage: {},
        });
      } else if (kind === 'unreadable') {
        mocks.generateObject.mockRejectedValue(
          Object.assign(new Error('no object'), {
            finishReason: 'length',
            name: 'AI_NoObjectGeneratedError',
          })
        );
      } else {
        timeout.mockReturnValue(AbortSignal.abort());
        mocks.generateObject.mockRejectedValue(new Error('aborted'));
      }
      const { POST } = await import('./route');
      const response = await POST(createCourseRequest());

      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: 'COURSE_TOO_LONG' });
      expect(insertModules).not.toHaveBeenCalled();
      expect(mocks.commit).not.toHaveBeenCalled();
      expect(mocks.deductAiCredits).not.toHaveBeenCalled();
      expect(mocks.release).toHaveBeenCalledOnce();
    }
  );

  it('writes a course of four modules on a plan with 4,096 tokens per request', async () => {
    const names = ['One', 'Two', 'Three', 'Four'];
    const insertModules = mockWorkspace({
      data: names.map((name) => ({ id: name, name, sort_key: 5 })),
      error: null,
    });
    mocks.checkAiCredits.mockResolvedValue({
      allowed: true,
      maxOutputTokens: 4096,
      remainingCredits: 1000,
    });
    mocks.generateObject.mockImplementation(async ({ maxOutputTokens }) => ({
      finishReason: maxOutputTokens < 10_000 ? 'length' : 'stop',
      object: {
        modules: names.map((name) => ({
          name,
          sections: [{ content: 'Content.', title: 'Section' }],
        })),
      },
      usage: { inputTokens: 9000, outputTokens: 10_000 },
    }));
    const { POST } = await import('./route');
    const response = await POST(createCourseRequest());

    expect(response.status).toBe(200);
    expect((await response.json()).metadata.totalModules).toBe(4);
    expect(insertModules).toHaveBeenCalled();
    expect(mocks.deductAiCredits).toHaveBeenCalledOnce();
  });

  it.each(['shortened', 'unreadable'])(
    'names the credits when they end a %s answer',
    async (kind) => {
      const insertModules = mockWorkspace(SAVED);
      mocks.checkAiCredits.mockResolvedValue({
        allowed: true,
        remainingCredits: 125,
      });
      using _logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      if (kind === 'shortened') {
        mocks.generateObject.mockResolvedValue({
          finishReason: 'length',
          object: { modules: [{ content: 'Half', name: 'Half a course' }] },
          usage: {},
        });
      } else {
        mocks.generateObject.mockRejectedValue(
          Object.assign(new Error('no object'), {
            finishReason: 'length',
            name: 'AI_NoObjectGeneratedError',
          })
        );
      }
      const { POST } = await import('./route');
      const response = await POST(createCourseRequest());

      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        code: 'COURSE_CREDITS_INSUFFICIENT',
      });
      expect(insertModules).not.toHaveBeenCalled();
      expect(mocks.commit).not.toHaveBeenCalled();
      expect(mocks.deductAiCredits).not.toHaveBeenCalled();
      expect(mocks.release).toHaveBeenCalledOnce();
    }
  );

  it('leaves room for the input in the balance and charges what was used', async () => {
    mockWorkspace(SAVED);
    mocks.checkAiCredits.mockResolvedValue({
      allowed: true,
      remainingCredits: 125,
    });
    const { POST } = await import('./route');
    expect((await POST(createCourseRequest())).status).toBe(200);

    // The whole balance would pay 5,000 output tokens.
    const { maxOutputTokens, prompt, system } =
      mocks.generateObject.mock.calls[0]![0];
    const inputCredits = (system + prompt).length / 3 / 333;
    expect(maxOutputTokens).toBeGreaterThan(4000);
    expect(maxOutputTokens / 40 + inputCredits).toBeLessThan(125);
    expect(mocks.deductAiCredits).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        inputTokens: 900,
        modelId: 'google/gemini-3.5-flash-lite',
        outputTokens: 300,
        userId: 'user-1',
        wsId: 'workspace-1',
      })
    );
  });

  it.each(['refused', 'unavailable'])(
    'keeps a saved course when the charge for its AI step is %s',
    async (kind) => {
      mockWorkspace(SAVED);
      if (kind === 'refused') {
        mocks.deductAiCredits.mockResolvedValue({
          creditsDeducted: 0,
          errorCode: 'INSUFFICIENT_CREDITS',
          success: false,
        });
      } else {
        mocks.deductAiCredits.mockRejectedValue(new Error(kind));
      }
      using logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { POST } = await import('./route');
      const response = await POST(createCourseRequest());

      expect(response.status).toBe(200);
      expect((await response.json()).metadata.creditsCharged).toBe(100);
      expect(logged).toHaveBeenCalledWith(
        'Failed to charge the course AI step'
      );
    }
  );

  it.each([
    ['CREDITS_EXHAUSTED', 403, 'COURSE_CREDITS_INSUFFICIENT'],
    ['DAILY_LIMIT_REACHED', 403, 'COURSE_CREDITS_INSUFFICIENT'],
    ['NO_BALANCE', 403, 'COURSE_CREDITS_INSUFFICIENT'],
    ['CREDIT_CHECK_FAILED', 500, 'COURSE_NOT_CREATED'],
    ['MODEL_NOT_ALLOWED', 500, 'COURSE_NOT_CREATED'],
  ])(
    'stops before the AI and charges nothing on %s',
    async (errorCode, status, code) => {
      mockWorkspace(SAVED);
      mocks.checkAiCredits.mockResolvedValue({ allowed: false, errorCode });
      using _logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { POST } = await import('./route');
      const response = await POST(createCourseRequest());

      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ code });
      expect(mocks.generateObject).not.toHaveBeenCalled();
      expect(mocks.deductAiCredits).not.toHaveBeenCalled();
      expect(mocks.release).toHaveBeenCalledOnce();
    }
  );

  it.each([
    ['a balance below one module', 20, '# Source syllabus'],
    ['a document that uses up the balance', 100, 'a'.repeat(600_000)],
  ])('stops before the AI for %s', async (_, remainingCredits, markdown) => {
    mockWorkspace(SAVED);
    mocks.checkAiCredits.mockResolvedValue({ allowed: true, remainingCredits });
    mocks.convertFile.mockResolvedValue({
      charge: { commit: mocks.commit, release: mocks.release },
      markdown,
      ok: true,
    });
    const { POST } = await import('./route');
    const response = await POST(createCourseRequest());

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: 'COURSE_CREDITS_INSUFFICIENT',
    });
    expect(mocks.generateObject).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
  });

  it('does not name the credits when the price cannot be read', async () => {
    mockWorkspace(SAVED);
    mocks.readPrices.mockResolvedValue({
      inputPricePerToken: null,
      outputPricePerToken: null,
    });
    using _logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { POST } = await import('./route');
    const response = await POST(createCourseRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: 'COURSE_NOT_CREATED' });
    expect(mocks.generateObject).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
  });
});
