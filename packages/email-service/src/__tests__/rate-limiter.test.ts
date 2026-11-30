import { describe, expect, it } from 'vitest';
import { EmailRateLimiter } from '../protection/rate-limiter';
import type { EmailMetadata } from '../types';

describe('EmailRateLimiter', () => {
  it('should allow emails within limit', async () => {
    const limiter = new EmailRateLimiter({
      workspacePerMinute: 10,
    });
    const metadata: EmailMetadata = { wsId: 'ws-1' };

    const result = await limiter.checkRateLimits(metadata);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBeLessThanOrEqual(10);
  });

  it('should block emails exceeding limit', async () => {
    const limiter = new EmailRateLimiter({
      workspacePerMinute: 1,
    });
    const metadata: EmailMetadata = { wsId: 'ws-blocked' };

    // Simulate sending one email
    await limiter.incrementCounters(metadata, ['test1@example.com']);

    // Check next email -> Should be blocked
    const result = await limiter.checkRateLimits(metadata);

    expect(result.allowed).toBe(false);
    // limitType might be 'workspace_minute' or similar
    expect(result.limitType).toBeDefined();
    expect(result.limit).toBe(1);
    expect(result.usage).toBeGreaterThanOrEqual(1);
  });
  it('reserves the last lesson slot once and releases rejected delivery capacity', async () => {
    const limiter = new EmailRateLimiter({ workspacePerMinute: 1 });
    const metadata = { wsId: 'lesson-reservation' };
    const recipients = ['class@example.test'];
    const [first, second] = await Promise.all([
      limiter.reserveLessonDelivery(metadata, recipients),
      limiter.reserveLessonDelivery(metadata, recipients),
    ]);

    expect(first.allowed).toBe(true);
    expect(second).toMatchObject({
      allowed: false,
      rateLimit: { limitType: 'workspace_minute', retryAfter: 60, usage: 1 },
    });
    if (!first.allowed) throw new Error('Expected a reservation');
    await first.refund();
    const next = await limiter.reserveLessonDelivery(metadata, recipients);
    expect(next.allowed).toBe(true);
    await first.refund();
    expect((await limiter.checkRateLimits(metadata)).allowed).toBe(false);
  });

  it('refunds delivery capacity while retaining the provider attempt budget', async () => {
    const limiter = new EmailRateLimiter({ workspacePerMinute: 1 });
    const metadata = { wsId: 'lesson-provider-attempt-budget' };
    const recipients = ['provider-budget@example.test'];
    for (const _attempt of [1, 2]) {
      const reservation = await limiter.reserveLessonDelivery(
        metadata,
        recipients
      );
      if (!reservation.allowed) throw new Error('Expected a provider attempt');
      await reservation.refund();
    }

    expect((await limiter.checkRateLimits(metadata)).allowed).toBe(true);
    expect(
      await limiter.reserveLessonDelivery(metadata, recipients)
    ).toMatchObject({
      allowed: false,
      rateLimit: { limitType: 'workspace_minute', usage: 2 },
    });
  });

  it('should respect user rate limits', async () => {
    const limiter = new EmailRateLimiter({
      workspacePerMinute: 100,
      userPerMinute: 2,
    });
    const metadata: EmailMetadata = { wsId: 'ws-user-limit', userId: 'user-1' };

    // Send 2 emails (allowed)
    await limiter.incrementCounters(metadata, ['test1@example.com']);
    await limiter.incrementCounters(metadata, ['test2@example.com']);

    // Check next email -> Should be blocked by user limit
    const result = await limiter.checkRateLimits(metadata);

    expect(result.allowed).toBe(false);
    expect(result.limitType).toContain('user');
    expect(result.limit).toBe(2);
  });
});
