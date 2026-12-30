import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { getRequestContentViolationForRequest } from '../request-emoji-limit';
import { MAX_VISION_BOARD_REQUEST_BYTES } from '../vision-request-policy';

const boards = 'https://example.test/api/v1/workspaces/workspace/vision/boards';
const board = `${boards}/f2000000-0000-4000-8000-000000000011`;
const emoji = String.fromCodePoint(0x1f600).repeat(11);
const large = 'x'.repeat(2 * 1024 * 1024 + 1);

const validate = (url: string, method: string, payload: object) =>
  getRequestContentViolationForRequest(
    new NextRequest(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );

describe('Vision boards in the proxy guard', () => {
  it('admits a full board, and has an end', async () => {
    const full = { content: large, title: emoji, revision: 1 };
    await expect(validate(board, 'PUT', full)).resolves.toBeNull();
    const more = { content: 'x'.repeat(MAX_VISION_BOARD_REQUEST_BYTES) };
    await expect(validate(board, 'PUT', more)).resolves.toMatchObject({
      code: 'REQUEST_COMPLEXITY_EXCEEDED',
      limit: MAX_VISION_BOARD_REQUEST_BYTES,
    });
  });

  it('still checks every other field', async () => {
    await expect(
      validate(board, 'PUT', { content: '', note: emoji })
    ).resolves.toMatchObject({
      code: 'EMOJI_LIMIT_EXCEEDED',
      path: 'body.note',
    });
  });

  it.each([
    ['POST', board],
    ['PUT', boards],
    ['PUT', `${board}/trash`],
    ['PUT', `${boards}/not-an-id`],
  ])('keeps the usual limits on %s %s', async (method, url) => {
    await expect(
      validate(url, method, { content: large })
    ).resolves.toMatchObject({ code: 'REQUEST_COMPLEXITY_EXCEEDED' });
  });
});
