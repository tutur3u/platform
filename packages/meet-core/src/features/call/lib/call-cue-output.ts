type RoutableContext = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

/**
 * Moves cue playback to a speaker without leaving the context suspended.
 * A browser without `setSinkId` is already on the default speaker. A failed
 * switch returns to the default speaker and resumes the context, because WebKit
 * suspends it while switching and does not resume it on failure.
 */
export async function selectCueOutput(
  context: AudioContext,
  outputDeviceId: string,
  {
    isCurrent,
    replace,
  }: {
    /** False once a newer selection owns the context. */
    isCurrent: () => boolean;
    /** Swaps in a new context when this one cannot resume. */
    replace: () => Promise<void>;
  }
) {
  const routable = context as RoutableContext;
  if (!routable.setSinkId) {
    if (context.state === 'suspended') await context.resume();
    return;
  }
  // Async, so a synchronous throw is handled like a rejection.
  const select = async (sinkId: string) => routable.setSinkId!(sinkId);
  try {
    await select(outputDeviceId);
    if (context.state !== 'suspended') return;
  } catch {
    if (!isCurrent()) return;
    if (outputDeviceId) await select('').catch(() => undefined);
  }
  // The reported state can lag behind the engine, so resume without checking it.
  await context.resume().catch(replace);
}
