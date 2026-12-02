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
