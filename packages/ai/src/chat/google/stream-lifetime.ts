import { consumeStream } from 'ai';
import { after } from 'next/server';
import { aiErrorName } from '../../request-error-metadata';

export type RegisterRequestWork = (work: Promise<unknown>) => void;

function registerOrWarn(register: RegisterRequestWork, work: Promise<unknown>) {
  try {
    register(work);
  } catch (error) {
    // Outside a request scope (or without a waitUntil binding) the work still
    // runs; only the lifetime extension is unavailable.
    console.warn('AI chat request work could not extend the request.', {
      errorName: aiErrorName(error),
    });
  }
}

/**
 * Runs `run` as work that must finish even when the client disconnects, and
 * registers it with the request lifetime immediately, while the caller is
 * still inside its request scope.
 *
 * A streaming handler returns its Response before this work settles. Once it
 * returns, vinext clears the request context, and work registered after the
 * response has ended is not guaranteed to extend the Worker, so the
 * registration cannot wait until the work starts its own sub-tasks.
 * `run` receives a registrar for those sub-tasks (for example the chat route's
 * stream consumption and credit finalization); the registered promise settles
 * only after `run` and every sub-task it registered have settled.
 */
export function runDetachedRequestWork<T>(
  run: (registerRequestWork: RegisterRequestWork) => Promise<T>,
  register: RegisterRequestWork = after
): Promise<T> {
  const pending = new Set<Promise<unknown>>();
  let drained = false;
  const track: RegisterRequestWork = (work) => {
    if (drained) {
      registerOrWarn(register, work);
      return;
    }
    const settled = work.then(
      () => undefined,
      (error) => {
        console.error('AI chat request work failed.', {
          errorName: aiErrorName(error),
        });
      }
    );
    pending.add(settled);
    void settled.finally(() => pending.delete(settled));
  };
  const root = run(track);
  const drain = (async () => {
    await root.then(
      () => undefined,
      () => undefined
    );
    while (pending.size > 0) await Promise.all([...pending]);
    drained = true;
  })();
  registerOrWarn(register, drain);
  return root;
}

/**
 * Builds the `consumeSseStream` callback for `toUIMessageStreamResponse`.
 *
 * `streamText` awaits `onFinish` and `onAbort` before its stream closes, so the
 * server-side consumption promise settles only after the assistant message and
 * credit persistence settle. Registering it with the request's `after()` keeps
 * the runtime alive for that work after the client disconnects: Next maps it to
 * the platform `waitUntil`, and the start-bridge `next/server` shim maps it to
 * the Cloudflare Worker `ctx.waitUntil`, where the isolate may otherwise stop
 * once the response stream closes.
 */
export function createPersistingSseStreamConsumer(
  register: RegisterRequestWork = after,
  onSettled?: () => Promise<void>
) {
  return ({ stream }: { stream: ReadableStream }) => {
    // `onSettled` runs inside the same registered request lifetime, so
    // finalization (for example releasing a credit reservation) is covered by
    // the same bounded `waitUntil` as the stream consumption itself.
    const consumption = onSettled
      ? consumeStream({ stream }).finally(onSettled)
      : consumeStream({ stream });
    registerOrWarn(register, consumption);
    return consumption;
  };
}

export async function disposeChatRequest(
  finalizeCreditReservation: (() => Promise<void>) | null,
  releaseClaimedPersistenceLease: (() => Promise<void>) | null
) {
  await finalizeCreditReservation?.();
  await releaseClaimedPersistenceLease?.().catch((error) => {
    console.error('Failed to release AI persistence request lease.', {
      errorName: aiErrorName(error),
    });
  });
}
