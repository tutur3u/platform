import type { UIMessage } from 'ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const adminDownload = vi.fn();
  const adminList = vi.fn();
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(async () => ({ data: { id: 'chat-1' }, error: null })),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const adminSupabase = {
    from: vi.fn(() => query),
    storage: {
      from: vi.fn(() => ({ list: adminList, download: adminDownload })),
    },
  };
  return { adminDownload, adminList, adminSupabase };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.adminSupabase)),
  createClient: vi.fn(),
}));

const PRIVATE_NAME = 'Q3-layoff-plan-confidential';

function userMessage(parts: UIMessage['parts']): UIMessage {
  return { id: 'user-1', role: 'user', parts };
}

async function prepareWithStoredFile(name: string, mediaType: string) {
  mocks.adminList.mockResolvedValue({
    data: [{ name, metadata: { mediaType, size: 4 } }],
    error: null,
  });
  mocks.adminDownload.mockResolvedValue({
    data: new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], {
      type: mediaType,
    }),
    error: null,
  });
  const { latestPlainSearchQuestion, prepareProcessedMessages } =
    await import('./route-message-preparation');
  const normalizedMessages = [
    userMessage([{ type: 'text', text: 'What is the weather in Hanoi?' }]),
  ];
  const prepared = await prepareProcessedMessages(
    normalizedMessages,
    'ws-1',
    'chat-1',
    undefined,
    { actorId: 'actor-1' }
  );
  if ('error' in prepared) throw new Error('message preparation failed');
  return {
    modelInput: JSON.stringify(prepared.processedMessages),
    query: latestPlainSearchQuestion(normalizedMessages),
  };
}

describe('workspace chat Google Search question', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it.each([
    [
      `${PRIVATE_NAME}.docx`,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    [`${PRIVATE_NAME}.zip`, 'application/zip'],
  ])(
    'keeps the unsupported attachment %s out of the query',
    async (name, mediaType) => {
      const { modelInput, query } = await prepareWithStoredFile(
        name,
        mediaType
      );

      // The model input names the attachment; the search query must not.
      expect(modelInput).toContain(PRIVATE_NAME);
      expect(query).toBe('What is the weather in Hanoi?');
      expect(query).not.toContain(PRIVATE_NAME);
      expect(query).not.toContain('convert_file_to_markdown');
      expect(query).not.toContain('Attachment available');
    }
  );

  it('returns an empty query for an image-only message', async () => {
    const { latestPlainSearchQuestion } =
      await import('./route-message-preparation');
    expect(
      latestPlainSearchQuestion([
        userMessage([
          {
            type: 'file',
            mediaType: 'image/png',
            url: 'data:image/png;base64,AA==',
          },
        ]),
      ])
    ).toBe('');
  });

  it('returns an empty query for a file-only message', async () => {
    const { latestPlainSearchQuestion } =
      await import('./route-message-preparation');
    expect(
      latestPlainSearchQuestion([
        userMessage([
          {
            type: 'file',
            mediaType: 'application/pdf',
            filename: `${PRIVATE_NAME}.pdf`,
            url: 'data:application/pdf;base64,AA==',
          },
        ]),
      ])
    ).toBe('');
  });

  it('withholds the query when text comes with an inline file', async () => {
    const { latestPlainSearchQuestion } =
      await import('./route-message-preparation');
    expect(
      latestPlainSearchQuestion([
        userMessage([
          { type: 'text', text: 'Search for this' },
          {
            type: 'file',
            mediaType: 'image/png',
            filename: `${PRIVATE_NAME}.png`,
            url: 'data:image/png;base64,AA==',
          },
        ]),
      ])
    ).toBe('');
  });

  it('uses only the latest user text', async () => {
    const { latestPlainSearchQuestion } =
      await import('./route-message-preparation');
    expect(
      latestPlainSearchQuestion([
        userMessage([{ type: 'text', text: 'Older question' }]),
        {
          id: 'assistant-1',
          role: 'assistant',
          parts: [{ type: 'text', text: 'Answer' }],
        },
        userMessage([{ type: 'text', text: ' Latest question ' }]),
      ])
    ).toBe('Latest question');
    expect(latestPlainSearchQuestion([])).toBe('');
  });
});
