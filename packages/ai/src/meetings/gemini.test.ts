import { APICallError } from 'ai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateMeetArtifact, meetNotesSchema } from './gemini';

const mocks = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: mocks.generateText,
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  mocks.generateText.mockReset();
});

describe('Meet generation error boundary', () => {
  it('reports missing configuration without contacting the provider', async () => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', '');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      generateMeetArtifact({ transcript: 'Synthetic test' })
    ).rejects.toMatchObject({ status: 500 });
    expect(mocks.generateText).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('Meet AI generation failed', {
      reason: 'missing_configuration',
      providerStatus: null,
    });
  });
  it('reports internal failures separately without exposing their details', async () => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic-test-key');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.generateText.mockRejectedValue(
      new TypeError('sensitive-internal-detail')
    );
    await expect(
      generateMeetArtifact({ transcript: 'Synthetic test' })
    ).rejects.toMatchObject({
      status: 500,
      reason: 'runtime_error',
      message: 'Meeting AI processing failed',
    });
    expect(log).toHaveBeenCalledWith('Meet AI generation failed', {
      reason: 'runtime_error',
      providerStatus: null,
    });
  });
  it('unwraps provider failure with fixed diagnostics and no provider details', async () => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic-test-key');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.generateText.mockRejectedValue(
      new APICallError({
        message: 'API key not valid: sensitive-detail',
        url: 'https://example.invalid',
        requestBodyValues: {},
        statusCode: 400,
      })
    );
    await expect(
      generateMeetArtifact({ transcript: 'Synthetic test' })
    ).rejects.toMatchObject({
      status: 502,
      reason: 'invalid_api_key',
      providerStatus: 400,
      message: 'Meeting AI provider request failed',
    });
    expect(log).toHaveBeenCalledWith('Meet AI generation failed', {
      reason: 'invalid_api_key',
      providerStatus: 400,
    });
  });
});

it('reads old meeting notes and includes a grounded time reference for new suggestions', async () => {
  const notes = {
    incomplete: false,
    summary: 'Review on Friday',
    decisions: [],
    actionItems: [],
    openQuestions: [],
  };
  expect(meetNotesSchema.parse(notes).calendarSuggestions).toEqual([]);
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic-test-key');
  mocks.generateText.mockResolvedValue({
    text: '',
    output: notes,
    providerMetadata: {},
  });
  await generateMeetArtifact({
    transcript: 'Review on Friday',
    meetingStartedAt: '2026-09-15T02:00:00Z',
    timezone: 'Asia/Ho_Chi_Minh',
  });
  const request = mocks.generateText.mock.calls[0]?.[0];
  expect(JSON.parse(request.prompt)).toMatchObject({
    meetingStartedAt: '2026-09-15T02:00:00Z',
    timezone: 'Asia/Ho_Chi_Minh',
  });
  expect(request.system).toContain('Never invent a duration');
  expect(request.system).not.toContain('Write the notes in');
});

it('writes the notes in the room language the host set', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic-test-key');
  mocks.generateText.mockResolvedValue({
    text: '',
    output: {
      incomplete: false,
      summary: 'Ôn tập',
      decisions: [],
      actionItems: [],
      openQuestions: [],
    },
    providerMetadata: {},
  });
  await generateMeetArtifact({ transcript: 'Review', language: 'vi' });
  await generateMeetArtifact({ transcript: 'Ôn tập', language: 'en' });
  const [inVietnamese, inEnglish] = mocks.generateText.mock.calls.map(
    ([call]) => call.system
  );
  expect(inVietnamese).toMatch(/^Write the notes in Vietnamese\. /);
  expect(inEnglish).toMatch(/^Write the notes in English\. /);
});

it('transcribes a batch in one provider call and preserves file indices', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic-test-key');
  mocks.generateText.mockResolvedValue({
    text: '',
    output: {
      transcripts: [
        { index: 1, text: 'Second' },
        { index: 0, text: 'First' },
      ],
    },
    providerMetadata: {},
  });
  const audioSegments = [new Uint8Array([1]), new Uint8Array([2])];
  const result = await generateMeetArtifact({ audioSegments });
  expect(result.transcripts).toEqual(['First', 'Second']);
  expect(result.notes).toBeNull();
  expect(mocks.generateText).toHaveBeenCalledOnce();
  const content = mocks.generateText.mock.calls[0]?.[0].messages[0].content;
  expect(
    content
      .filter((part: { type: string }) => part.type === 'file')
      .map((part: { data: Uint8Array }) => part.data)
  ).toEqual(audioSegments);
});
