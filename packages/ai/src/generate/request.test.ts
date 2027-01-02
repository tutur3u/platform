import { expect, it } from 'vitest';
import {
  MAX_BODY_BYTES,
  MAX_PROMPT_LENGTH,
  MAX_SYSTEM_PROMPT_LENGTH,
  readGenerateRequest,
} from './request';

const read = (body: string, headers: Record<string, string> = {}) =>
  readGenerateRequest(
    new Request('https://example.test/api/ai/generate', {
      body,
      headers,
      method: 'POST',
    })
  );

const status = async (...args: Parameters<typeof read>) => {
  const result = await read(...args);
  return result instanceof Response ? result.status : 'accepted';
};

it('accepts text up to the limits and refuses longer text', async () => {
  const body = (prompt: number, system: number) =>
    JSON.stringify({
      configs: { systemPrompt: 'é'.repeat(system) },
      prompt: 'é'.repeat(prompt),
    });

  expect(await status(body(MAX_PROMPT_LENGTH, MAX_SYSTEM_PROMPT_LENGTH))).toBe(
    'accepted'
  );
  expect(await status(body(MAX_PROMPT_LENGTH + 1, 0))).toBe(413);
  expect(await status(body(1, MAX_SYSTEM_PROMPT_LENGTH + 1))).toBe(413);
});

it('refuses a declared size above the limit', async () => {
  expect(
    await status('{}', { 'content-length': String(MAX_BODY_BYTES + 1) })
  ).toBe(413);
});

it.each(['{', '[]', 'null', '{"prompt":1}', '{"configs":{"wsId":1}}'])(
  'answers 400 for the body %s',
  async (body) => {
    expect(await status(body)).toBe(400);
  }
);

it('keeps optional fields optional', async () => {
  expect(await read('{"prompt":"Hi","configs":null}')).toEqual({
    configs: null,
    prompt: 'Hi',
  });
});
