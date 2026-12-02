/** Time allowed for already-consented audio before an intentional disconnect. */
export const LEAVE_AUDIO_DRAIN_MS = 3000;

export async function drainBeforeDeadline(
  drain: Promise<boolean>,
  timeoutMs: number
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      drain,
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
