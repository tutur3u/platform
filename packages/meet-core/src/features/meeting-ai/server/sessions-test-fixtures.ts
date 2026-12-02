export const finishSessionRequest = (
  sessionId: string,
  overrides: Record<string, unknown>
) =>
  new Request('https://meet.tuturuuu.com/api/meet-ai/test', {
    method: 'POST',
    body: JSON.stringify({
      action: 'finish',
      sessionId,
      expectedChunks: 1,
      ...overrides,
    }),
  });

/** A saved speech chunk attributed to one account, as notes require. */
export const spokenBy = (accountId: string) => ({
  speaker: { accountId, displayName: 'Host', kind: 'microphone' },
});
export const spokenChunk = (accountId: string, transcript: string) => ({
  status: 'completed',
  start_seconds: 0,
  transcript,
  usage: spokenBy(accountId),
});
