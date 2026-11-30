import { expect, it, vi } from 'vitest';
import { createMeetSegmentRelease, isRatedMeetSegment } from './chat-segments';

it('stops the next flush when consent is withdrawn', async () => {
  const authorize = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('consent withdrawn'));
  const emit = vi.fn();
  const push = createMeetSegmentRelease(authorize, emit);
  await push('First sentence.', true);
  await expect(push('Second sentence.', true)).rejects.toThrow(
    'consent withdrawn'
  );
  expect(emit).toHaveBeenCalledExactlyOnceWith('First sentence.');
});

it('waits for completion if an unrated chunk interrupts the preview', async () => {
  const authorize = vi.fn(async () => {});
  const emit = vi.fn();
  const push = createMeetSegmentRelease(authorize, emit);
  await push('No incremental rating.', false);
  await push('Rated later.', true);
  expect(authorize).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
  expect(
    isRatedMeetSegment({
      candidates: [{ safetyRatings: [{ probability: 'LOW' }] }],
    })
  ).toBe(true);
  expect(
    isRatedMeetSegment({
      candidates: [{ safetyRatings: [{ probability: 'LOW', blocked: true }] }],
    })
  ).toBe(false);
  expect(isRatedMeetSegment({ candidates: [{}] })).toBe(false);
});

it('drops a segment invalidated during the consent lookup', async () => {
  const signal = new AbortController();
  const emit = vi.fn();
  const push = createMeetSegmentRelease(
    async () => signal.abort(new Error('expired generation')),
    emit,
    signal.signal
  );
  await expect(push('Rated segment.', true)).rejects.toThrow(
    'expired generation'
  );
  expect(emit).not.toHaveBeenCalled();
});
