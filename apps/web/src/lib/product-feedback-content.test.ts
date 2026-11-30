// @vitest-environment node
import { validateRequestEmojiLimit } from '@tuturuuu/utils/request-emoji-limit';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import {
  createFeedbackSubmissionHandler,
  type FeedbackSubmissionDependencies,
} from './product-feedback-handlers';

// image-transform (via product-feedback-input) is server-only.
vi.mock('server-only', () => ({}));

const actor = '11111111-1111-4111-8111-111111111111';
const receipt = {
  id: '22222222-2222-4222-8222-222222222222',
  createdAt: '2026-10-22T00:00:00Z',
};
const valid = {
  title: 'Subject',
  body: 'Details',
  idempotencyKey: '33333333-3333-4333-8333-333333333333',
};
const overEmoji = { ...valid, title: 'Bug '.concat('\u{1F600}'.repeat(11)) };
const url = 'https://web.example.test/api/v1/product-feedback';
const init = (body: unknown) => ({
  method: 'POST',
  headers: {
    authorization: 'Bearer fixture-user',
    'content-type': 'application/json',
  },
  body: JSON.stringify(body),
});
function dependencies(): FeedbackSubmissionDependencies {
  return {
    actor: vi.fn(async () => actor),
    enabled: () => true,
    mediaEnabled: () => true,
    admit: vi.fn(async () => null),
    submit: vi.fn(async () => ({ status: 'accepted', receipt })),
  };
}

describe('feedback intake request-content validation', () => {
  it('rejects an over-emoji field with the proxy response and persists nothing', async () => {
    const deps = dependencies();
    const response = await createFeedbackSubmissionHandler(deps)(
      new Request(url, init(overEmoji))
    );
    const proxy = await validateRequestEmojiLimit(
      new NextRequest(url, init(overEmoji))
    );
    expect(proxy?.status).toBe(400);
    expect(response.status).toBe(proxy?.status);
    const body = await response.json();
    expect(body).toEqual(await proxy?.json());
    expect(body).toMatchObject({
      code: 'EMOJI_LIMIT_EXCEEDED',
      field: 'body.title',
      limit: 10,
    });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(deps.submit).not.toHaveBeenCalled();
  });

  it('applies the shared walker to every text field, not only the title', async () => {
    const deps = dependencies();
    const response = await createFeedbackSubmissionHandler(deps)(
      new Request(url, init({ ...valid, body: '\u{1F525}'.repeat(11) }))
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: 'EMOJI_LIMIT_EXCEEDED',
      field: 'body.body',
    });
    expect(deps.submit).not.toHaveBeenCalled();
  });

  it('accepts a payload within the content rules', async () => {
    const deps = dependencies();
    const response = await createFeedbackSubmissionHandler(deps)(
      new Request(url, init({ ...valid, title: 'Ok \u{1F600}'.repeat(3) }))
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(receipt);
    expect(deps.submit).toHaveBeenCalledOnce();
  });

  it('runs the limiter, then the bounded read, then content validation', async () => {
    const limited = dependencies();
    vi.mocked(limited.admit).mockResolvedValue(42);
    const unread = new Request(url, init(overEmoji));
    const getReader = vi.spyOn(unread.body!, 'getReader');
    const denied = await createFeedbackSubmissionHandler(limited)(unread);
    expect(denied.status).toBe(429);
    expect(getReader).not.toHaveBeenCalled();

    const oversized = dependencies();
    const tooLarge = await createFeedbackSubmissionHandler(oversized)(
      new Request(url, init({ ...overEmoji, body: 'x'.repeat(2850001) }))
    );
    expect(tooLarge.status).toBe(413);
    expect(oversized.admit).toHaveBeenCalledOnce();

    const admitted = dependencies();
    const read = new Request(url, init(overEmoji));
    const reader = vi.spyOn(read.body!, 'getReader');
    const rejected = await createFeedbackSubmissionHandler(admitted)(read);
    expect(rejected.status).toBe(400);
    expect(vi.mocked(admitted.admit).mock.invocationCallOrder[0]).toBeLessThan(
      reader.mock.invocationCallOrder[0]!
    );
    expect(admitted.submit).not.toHaveBeenCalled();
    for (const deps of [limited, oversized])
      expect(deps.submit).not.toHaveBeenCalled();
  });
});
