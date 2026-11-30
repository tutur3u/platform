import { z } from 'zod';

const googleSafetyFrame = z.object({
  promptFeedback: z.object({ blockReason: z.string().optional() }).nullish(),
  candidates: z
    .array(
      z.object({
        finishReason: z.string().optional(),
        safetyRatings: z
          .array(
            z.object({
              probability: z.enum(['NEGLIGIBLE', 'LOW']),
              blocked: z.literal(false).optional(),
            })
          )
          .nonempty(),
      })
    )
    .nonempty(),
});

export function isRatedMeetSegment(raw: unknown) {
  const frame = googleSafetyFrame.safeParse(raw);
  if (!frame.success || frame.data.promptFeedback?.blockReason) return false;
  const candidate = frame.data.candidates[0];
  return (
    !!candidate &&
    (!candidate.finishReason || candidate.finishReason === 'STOP')
  );
}

export function createMeetSegmentRelease(
  authorize: () => Promise<void | boolean>,
  emit: (text: string) => void
) {
  let pending = '';
  let remainingChecks = 12;
  let lastFlush = -Infinity;

  return async (text: string, rated: boolean) => {
    // A gap cannot be patched with later deltas without corrupting the
    // preview. The authoritative answer arrives in the completion event.
    if (!rated) remainingChecks = 0;
    if (!remainingChecks) return;
    pending += text;
    const now = performance.now();
    if (now - lastFlush >= 200 || /[.!?]\s*$/u.test(pending)) {
      remainingChecks--;
      if ((await authorize()) === false) {
        pending = '';
        remainingChecks = 0;
        return;
      }
      emit(pending);
      pending = '';
      lastFlush = performance.now();
    }
  };
}
