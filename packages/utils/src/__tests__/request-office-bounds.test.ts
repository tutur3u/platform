import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { MAX_OFFICE_CONTENT_REQUEST_BYTES } from '../office-request-policy';
import { getRequestContentViolationForRequest } from '../request-emoji-limit';

const items = 'https://example.test/api/v1/workspaces/workspace/office/items';
const save = `${items}/f2000000-0000-4000-8000-000000000011/content`;
const emoji = String.fromCodePoint(0x1f600).repeat(11);
const bytes = 'x'.repeat(2 * 1024 * 1024);
const nodes = Array.from({ length: 10_001 }, () => null);
let deep: unknown = null;
for (let depth = 0; depth < 34; depth++) deep = { child: deep };

function validate(url: string, method: string, payload: object) {
  return getRequestContentViolationForRequest(
    new NextRequest(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
}

describe('Office opaque content in the proxy guard', () => {
  it.each([
    ['POST', items],
    ['PUT', save],
  ])('admits bounded Office content on %s %s', async (method, url) => {
    await expect(
      validate(url, method, { content: { bytes, nodes, deep, emoji } })
    ).resolves.toBeNull();
    await expect(
      validate(url, method, {
        content: 'x'.repeat(MAX_OFFICE_CONTENT_REQUEST_BYTES),
      })
    ).resolves.toMatchObject({
      code: 'REQUEST_COMPLEXITY_EXCEEDED',
      limit: MAX_OFFICE_CONTENT_REQUEST_BYTES,
    });
  });

  it('still validates fields outside the top-level Office content', async () => {
    await expect(
      validate(items, 'POST', { title: emoji, content: { emoji } })
    ).resolves.toMatchObject({
      code: 'EMOJI_LIMIT_EXCEEDED',
      path: 'body.title',
    });
    await expect(
      validate(save, 'PUT', { content: { deep }, extra: { content: nodes } })
    ).resolves.toMatchObject({ code: 'REQUEST_COMPLEXITY_EXCEEDED' });
  });

  it.each([
    ['PUT', items],
    ['POST', save],
    ['PUT', `${save}/extra`],
    ['PUT', `${items}/not-a-guid/content`],
    ['POST', items.replace('/office/items', '/documents')],
  ])('preserves all generic limits on %s %s', async (method, url) => {
    for (const content of [bytes, nodes, deep]) {
      await expect(validate(url, method, { content })).resolves.toMatchObject({
        code: 'REQUEST_COMPLEXITY_EXCEEDED',
      });
    }
    await expect(
      validate(url, method, { content: emoji })
    ).resolves.toMatchObject({
      code: 'EMOJI_LIMIT_EXCEEDED',
      path: 'body.content',
    });
  });
});
