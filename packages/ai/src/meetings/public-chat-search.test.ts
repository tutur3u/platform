import { expect, it, vi } from 'vitest';

const generate = vi.hoisted(() => vi.fn());
vi.mock('ai', async (original) => ({
  ...(await original<typeof import('ai')>()),
  generateText: generate,
}));

import { measureMeetGeneration } from './chat-generation-usage';
import {
  MAX_GUARDED_QUERY_LENGTH,
  publicMeetSearch,
} from './public-chat-search';

it('does not call the search provider when its quota reservation is denied', async () => {
  generate.mockClear();
  const reserve = vi.fn().mockRejectedValue(new Error('Quota exhausted'));
  const search = publicMeetSearch(
    'google/gemini-3.1-flash-lite',
    256,
    AbortSignal.timeout(1000),
    'RMIT',
    [],
    reserve
  );
  await expect(search.run()).rejects.toThrow('Quota exhausted');
  expect(reserve).toHaveBeenCalledOnce();
  expect(generate).not.toHaveBeenCalled();
});

it('isolates native search from room history and records nested usage without repeating requests', async () => {
  const steps = [
    {
      providerMetadata: {
        google: {
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10 },
          groundingMetadata: { webSearchQueries: ['rmit'] },
        },
      },
    },
  ];
  generate.mockResolvedValue({
    text: 'Public answer',
    sources: [
      { sourceType: 'url', url: 'https://www.rmit.edu.vn/', title: 'RMIT' },
    ],
    steps,
  });
  const search = publicMeetSearch(
    'google/gemini-2.5-flash',
    256,
    AbortSignal.timeout(1000),
    'RMIT Vietnam'
  );
  expect(await search.run()).toMatchObject({ answer: 'Public answer' });
  expect(generate.mock.calls[0]![0].tools.google_search.type).toBe('provider');
  expect(search.steps).toMatchObject(steps);
  expect(await search.run()).toHaveProperty('error');
  expect(generate).toHaveBeenCalledOnce();
});

it('blocks participant details before calling search and sends only the question', async () => {
  generate.mockClear();
  const blocked = publicMeetSearch(
    'google/gemini-2.5-flash',
    256,
    AbortSignal.timeout(1000),
    'find Nguyen online',
    ['Anh Nguyen']
  );
  expect(await blocked.run()).toEqual({ issue: 'search_private_detail' });
  expect(generate).not.toHaveBeenCalled();
  const safe = publicMeetSearch(
    'google/gemini-2.5-flash',
    256,
    AbortSignal.timeout(1000),
    '@ttr RMIT Vietnam',
    ['Anh Nguyen']
  );
  await safe.run();
  expect(generate.mock.calls[0]![0].prompt).toContain('RMIT Vietnam');
  expect(generate.mock.calls[0]![0].prompt).not.toContain(
    'private room detail'
  );
});
it('reports unavailable grounding instead of an unverified search answer', async () => {
  generate.mockResolvedValue({ text: 'Unverified', sources: [], steps: [] });
  const search = publicMeetSearch(
    'google/gemini-2.5-flash',
    256,
    AbortSignal.timeout(1000),
    'RMIT'
  );
  expect(await search.run()).toHaveProperty('error');
});

it.each([
  ['Bo Li', 'Who is Bo Li?'],
  ['李伟', '李伟是谁？'],
])(
  'blocks short and unspaced participant names: %s',
  async (name, question) => {
    generate.mockClear();
    const search = publicMeetSearch(
      'google/gemini-3.1-flash-lite',
      256,
      AbortSignal.timeout(1000),
      question,
      [name]
    );
    expect(await search.run()).toEqual({ issue: 'search_private_detail' });
    expect(generate).not.toHaveBeenCalled();
  }
);
it('keeps grounded sources usable while marking missing billing coverage incomplete', async () => {
  generate.mockResolvedValue({
    text: 'Grounded',
    sources: [{ sourceType: 'url', url: 'https://www.rmit.edu.vn/' }],
    steps: [
      {
        providerMetadata: {
          google: {
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 },
          },
        },
        toolCalls: [],
      },
    ],
  });
  const search = publicMeetSearch(
    'google/gemini-3.1-flash-lite',
    256,
    AbortSignal.timeout(1000),
    'RMIT'
  );
  expect(await search.run()).toMatchObject({ answer: 'Grounded' });
  expect(
    measureMeetGeneration(search.steps, {
      id: 'google/gemini-3.1-flash-lite',
      providerModelId: 'gemini-3.1-flash-lite',
      inputPricePerToken: 0.25 / 1e6,
      outputPricePerToken: 1.5 / 1e6,
      cacheReadPricePerToken: null,
      tieredPricing: false,
    })
  ).toMatchObject({
    costUsd: null,
    searchCount: 1,
    usage: { available: true },
  });
});
it('retains unknown usage when a provider attempt fails and does not issue a duplicate attempt', async () => {
  generate.mockClear();
  generate.mockRejectedValue(new Error('Connection lost'));
  const search = publicMeetSearch(
    'google/gemini-3.1-flash-lite',
    256,
    AbortSignal.timeout(1000),
    'RMIT'
  );
  await expect(search.run()).rejects.toThrow('Connection lost');
  expect(search.steps).toEqual([{}]);
  expect(await search.run()).toHaveProperty('error');
  expect(generate).toHaveBeenCalledOnce();
});

it('claims one search before an asynchronous reservation permits concurrent tool calls', async () => {
  generate.mockClear();
  generate.mockResolvedValue({ text: 'Result', sources: [], steps: [] });
  let release!: () => void;
  const reserve = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      })
  );
  const search = publicMeetSearch(
    'google/gemini-3.1-flash-lite',
    256,
    AbortSignal.timeout(1000),
    'RMIT',
    [],
    reserve
  );
  const first = search.run();
  const second = await search.run();
  expect(second).toHaveProperty('error');
  expect(reserve).toHaveBeenCalledOnce();
  release();
  await first;
  expect(generate).toHaveBeenCalledOnce();
});

it('keeps known answer usage when Google rejects grounding before generation', async () => {
  const { APICallError } = await import('ai');
  generate.mockRejectedValueOnce(
    new APICallError({
      message: 'Google Search grounding is not available on this billing tier',
      url: 'https://example.test',
      requestBodyValues: {},
      statusCode: 403,
      responseBody: JSON.stringify({
        error: {
          code: 403,
          status: 'PERMISSION_DENIED',
          message: 'Google Search grounding requires enabled billing.',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
              domain: 'googleapis.com',
              reason: 'BILLING_DISABLED',
              metadata: { service: 'generativelanguage.googleapis.com' },
            },
          ],
        },
      }),
    })
  );
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const search = publicMeetSearch(
      'google/gemini-3.1-flash-lite',
      256,
      AbortSignal.timeout(1000),
      'RMIT'
    );
    await expect(search.run()).resolves.toEqual({
      issue: 'search_grounding_unavailable',
    });
    expect(search.groundingDenied()).toBe(true);
    expect(search.unavailable()).toBe(false);
    expect(search.steps).toEqual([]);
    const measured = measureMeetGeneration(
      [
        {
          providerMetadata: {
            google: {
              usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
            },
          },
        },
        ...search.steps,
      ],
      {
        id: 'google/gemini-3.1-flash-lite',
        providerModelId: 'gemini-3.1-flash-lite',
        inputPricePerToken: 0.001,
        outputPricePerToken: 0.001,
        cacheReadPricePerToken: null,
        tieredPricing: false,
      }
    );
    expect(measured).toMatchObject({
      searchCount: 0,
      usage: { available: true, inputTokens: 10, outputTokens: 5 },
    });
    expect(warn).toHaveBeenCalledWith(
      'Meet Mira Google Search request failed',
      {
        code: 'search_grounding_unavailable',
      }
    );
  } finally {
    warn.mockRestore();
  }
});

it.each([400, 403])(
  'retains unknown Search usage for an ambiguous HTTP %i',
  async (statusCode) => {
    const { APICallError } = await import('ai');
    const message =
      'Request cannot use grounding while account or billing is unavailable';
    generate.mockRejectedValueOnce(
      new APICallError({
        message,
        url: 'https://example.test',
        requestBodyValues: {},
        statusCode,
        responseBody: JSON.stringify({
          error: {
            code: statusCode,
            status:
              statusCode === 400 ? 'INVALID_ARGUMENT' : 'PERMISSION_DENIED',
            message,
            details: [],
          },
        }),
      })
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const search = publicMeetSearch(
        'google/gemini-3.1-flash-lite',
        256,
        AbortSignal.timeout(1000),
        'RMIT'
      );
      await expect(search.run()).rejects.toThrow(message);
      expect(search.groundingDenied()).toBe(false);
      expect(search.steps).toEqual([{}]);
      expect(warn).toHaveBeenCalledWith(
        'Meet Mira Google Search request failed'
      );
    } finally {
      warn.mockRestore();
    }
  }
);

it('searches a topic-titled room with an @mira question and sends only the question', async () => {
  generate.mockReset();
  generate.mockResolvedValue({
    text: 'RMIT is a university.',
    sources: [
      { sourceType: 'url', url: 'https://www.rmit.edu.vn/', title: 'RMIT' },
    ],
    steps: [{}],
  });
  const search = publicMeetSearch(
    'google/gemini-3.1-flash-lite',
    256,
    AbortSignal.timeout(1000),
    '@mira RMIT có bao nhiêu cơ sở năm 2026?',
    { phrases: ['RMIT rehearsal'], names: ['Nguyễn Văn Nam', 'Lê Minh'] }
  );
  expect(await search.run()).toMatchObject({ answer: 'RMIT is a university.' });
  const prompt = generate.mock.calls[0]![0].prompt as string;
  expect(prompt).toContain('"RMIT có bao nhiêu cơ sở năm 2026?"');
  expect(prompt).not.toMatch(/@mira/iu);
});

it('still refuses a room-title phrase before calling search', async () => {
  generate.mockReset();
  const search = publicMeetSearch(
    'google/gemini-3.1-flash-lite',
    256,
    AbortSignal.timeout(1000),
    '@mira who is in the RMIT rehearsal?',
    { phrases: ['RMIT rehearsal'], names: [] }
  );
  expect(await search.run()).toEqual({ issue: 'search_private_detail' });
  expect(generate).not.toHaveBeenCalled();
});

it.each([
  ['a participant name', 'who is Phúc', { names: ['Võ Hoàng Phúc'] }],
  ['a workspace name', 'Acme revenue', { workspaces: ['Acme Holdings'] }],
  ['a title run', 'Acme layoffs news', { phrases: ['Acme layoffs Q3'] }],
  ['a sensitive title word', 'layoffs 2026', { phrases: ['Acme layoffs Q3'] }],
  ['an email', 'who is minh@example.com', {}],
  ['a phone number', 'who owns 0912345678', {}],
  [
    'the meeting id',
    'meeting 3f2b6c1e-8a4d-4b7e-9c0f-1a2b3c4d5e6f',
    { identifiers: ['3f2b6c1e-8a4d-4b7e-9c0f-1a2b3c4d5e6f'] },
  ],
  ['a room link', 'open meet.tuturuuu.com/r/bs91fqmvp', {}],
  ['a disguised name', 'who is Ph​úc Nguyеn', { names: ['Nguyen Phuc'] }],
])('does not call the search provider for %s', async (_, question, privacy) => {
  generate.mockReset();
  const search = publicMeetSearch(
    'google/gemini-3.1-flash-lite',
    256,
    AbortSignal.timeout(1000),
    `@mira ${question}`,
    privacy
  );
  expect(await search.run()).toEqual({ issue: 'search_private_detail' });
  expect(generate).not.toHaveBeenCalled();
  expect(search.steps).toEqual([]);
});

it('constrains the search to the question and its reply language', async () => {
  generate.mockReset();
  generate.mockResolvedValue({
    text: 'Answer',
    sources: [{ sourceType: 'url', url: 'https://example.org/' }],
    steps: [{}],
  });
  const search = publicMeetSearch(
    'google/gemini-3.1-flash-lite',
    256,
    AbortSignal.timeout(1000),
    '@mira giá vàng hôm nay',
    {},
    undefined,
    undefined,
    'Vietnamese'
  );
  await search.run();
  const call = generate.mock.calls[0]![0];
  expect(JSON.parse(call.prompt)).toEqual({
    query: 'giá vàng hôm nay',
    answerLanguage: 'Vietnamese',
  });
  expect(call.system).toMatch(/do not add names/i);
  expect(call.tools).toHaveProperty('google_search');
});

it('discards an answer when a query Google ran names a private detail', async () => {
  generate.mockReset();
  const steps = [
    {
      providerMetadata: {
        google: {
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 },
          groundingMetadata: {
            webSearchQueries: ['salary', 'Nguyen salary Acme'],
          },
        },
      },
    },
  ];
  generate.mockResolvedValue({
    text: 'Private answer',
    sources: [{ sourceType: 'url', url: 'https://example.org/' }],
    steps,
  });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const search = publicMeetSearch(
      'google/gemini-3.1-flash-lite',
      256,
      AbortSignal.timeout(1000),
      'average salary in Vietnam',
      { names: ['Anh Nguyen'] }
    );
    expect(await search.run()).toEqual({ issue: 'search_withheld' });
    expect(search.answer()).toBe('');
    expect(search.sources).toEqual([]);
    expect(search.unavailable()).toBe(false);
    // The provider attempt ran, so its usage stays billable.
    expect(search.steps).toMatchObject(steps);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Nguyen');
  } finally {
    warn.mockRestore();
  }
});

it('withholds an answer whose query is longer than the guard reads', async () => {
  generate.mockReset();
  generate.mockResolvedValue({
    text: 'Answer',
    sources: [{ sourceType: 'url', url: 'https://example.org/' }],
    steps: [
      {
        providerMetadata: {
          google: {
            groundingMetadata: {
              webSearchQueries: ['a'.repeat(MAX_GUARDED_QUERY_LENGTH + 1)],
            },
          },
        },
      },
    ],
  });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const search = publicMeetSearch(
      'google/gemini-3.1-flash-lite',
      256,
      AbortSignal.timeout(1000),
      'average rainfall in Hanoi',
      {}
    );
    expect(await search.run()).toEqual({ issue: 'search_withheld' });
  } finally {
    warn.mockRestore();
  }
});

it('reports a search that ran more queries than were reserved, by count only', async () => {
  generate.mockReset();
  generate.mockResolvedValue({
    text: 'Answer',
    sources: [{ sourceType: 'url', url: 'https://example.org/' }],
    steps: [
      {
        providerMetadata: {
          google: {
            groundingMetadata: {
              webSearchQueries: Array.from({ length: 12 }, (_, i) => `q${i}`),
            },
          },
        },
      },
    ],
  });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const search = publicMeetSearch(
      'google/gemini-3.1-flash-lite',
      256,
      AbortSignal.timeout(1000),
      'weather in Hanoi'
    );
    await search.run();
    expect(warn).toHaveBeenCalledWith(
      'Meet Mira Google Search ran more queries than reserved',
      { queries: 12, reserved: 10 }
    );
  } finally {
    warn.mockRestore();
  }
});

it('withholds the provider dispatch when consent or workspace policy changes', async () => {
  generate.mockClear();
  const check = vi.fn(async () => false);
  const search = publicMeetSearch(
    'google/gemini-3.1-flash-lite',
    256,
    AbortSignal.timeout(1000),
    'What is the EduFest schedule?',
    [],
    check
  );
  await expect(search.run()).resolves.toEqual({ issue: 'search_unavailable' });
  expect(check).toHaveBeenCalledOnce();
  expect(generate).not.toHaveBeenCalled();
  expect(search.steps).toEqual([]);
});
