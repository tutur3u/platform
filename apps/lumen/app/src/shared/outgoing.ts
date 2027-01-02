import { LumenError, offlineStopped, stoppedHere } from '../errors';
import { stoppedBeforeSending } from '../generate/chosen-model';
import type { Generator } from '../generate/types';
import { asOneWork, offlineClosings, refuseOffline } from '../net/offline';
import type { Fetch } from '../net/pinned-fetch';

/**
 * Everything of one project that goes to a model on another computer passes here. Told to stay on this computer, the
 * project ends all of it at once, uploads and replies alike, and lets nothing new out, whoever asks. Nothing that was
 * ended begins again by itself.
 */
export class Outgoing {
  private readonly underway = new Set<AbortController>();
  /** How many requests were ended so far. */
  private ended = 0;

  constructor(private readonly staysHere: () => boolean) {}

  stop() {
    for (const request of [...this.underway]) { this.ended += 1; request.abort(stoppedHere()); }
  }

  /** A `fetch` that `stop` can end until the last byte of the reply. `leaves` says which addresses are on another computer. */
  through(base: Fetch | undefined, leaves: (url: string) => boolean = () => true): Fetch {
    return async (input, init) => {
      const send = base ?? fetch;
      if (!leaves(String(input instanceof Request ? input.url : input))) return send(input, init);
      refuseOffline();
      if (this.staysHere()) throw new LumenError('project_stays_here', 409);
      const own = new AbortController();
      const asked = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      const { signal } = own;
      this.underway.add(own);
      const over = () => { this.underway.delete(own); };
      let response: Response;
      try {
        response = await Promise.race([
          send(input, { ...init, signal: asked ? AbortSignal.any([asked, signal]) : signal }),
          new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
        ]);
      } catch (error) {
        over();
        throw signal.aborted ? signal.reason : error;
      }
      if (response.body) return whole(response, response.body, signal, over);
      over();
      return response;
    };
  }

  /**
   * The same generators, which say why a request ended. A library between them and `through` can turn that reason into
   * one of its own, and a request that would have come next is refused in other words. `leaves` says which of them ask
   * a model on another computer now. One on this computer goes on, and if it fails, that has another cause.
   */
  named(generators: Generator[], leaves: (id: string) => boolean): Generator[] {
    const running = (id: string) => async <T>(steps: () => Promise<T>): Promise<T> => {
      const work = () => asOneWork(steps);
      const closings = offlineClosings();
      if (!leaves(id)) {
        // Going offline ends these as well. One that fails for another reason keeps it.
        try { return await work(); } catch (error) { throw offlineClosings() !== closings ? offlineStopped() : error; }
      }
      // Said here in its own words, before a key is read or a limit is counted.
      refuseOffline();
      const [ended, here] = [this.ended, this.staysHere()];
      try { return await work(); } catch (error) {
        // First of all: an earlier try may have left, also when the last one was refused.
        if (offlineClosings() !== closings) throw offlineStopped();
        // Refused before any words had left, which is what it says.
        if (error instanceof LumenError && stoppedBeforeSending(error.code)) throw error;
        const halfway = error instanceof LumenError && error.code === 'reply_stopped' && !here && this.staysHere();
        throw halfway || this.ended !== ended ? stoppedHere() : error;
      }
    };
    return generators.map((generator) => {
      const open = () => { if (leaves(generator.id)) refuseOffline(); };
      const { prepare, prepareStream, prepareText, room, stream } = generator;
      const run = running(generator.id);
      return {
        ...generator,
        generate: (input) => run(() => generator.generate(input)),
        ...(stream && { stream: (input, output) => run(() => stream(input, output)) }),
        ...(prepare && { prepare: async (model) => { open(); const go = await prepare(model); return (input) => run(() => go(input)); } }),
        ...(prepareStream && { prepareStream: async (model) => { open(); const go = await prepareStream(model); return (input, output) => run(() => go(input, output)); } }),
        // Loading the model comes before anything of the person's is sent.
        ...(room && { room: async (model, signal) => {
          open();
          // Looked at before, because a project that stays here has no server elsewhere any more.
          const [left, ended] = [leaves(generator.id), this.ended];
          try { return await asOneWork(() => room(model, signal)); } catch (error) {
            throw left && (this.ended !== ended || this.staysHere()) ? new LumenError('project_stays_here', 409) : error;
          }
        } }),
        ...(prepareText && { prepareText: async (model, use) => { open(); const go = await prepareText(model, use); return (input) => run(() => go(input)); } }),
      } satisfies Generator;
    });
  }
}

/** The reply as it is, which also ends with `signal`. `over` hears when nothing of it can come any more. */
function whole(response: Response, body: ReadableStream<Uint8Array>, signal: AbortSignal, over: () => void) {
  const reader = body.getReader();
  let cut = () => {};
  const end = () => { over(); signal.removeEventListener('abort', cut); };
  const kept = new ReadableStream<Uint8Array>({
    start(controller) {
      cut = () => { end(); controller.error(signal.reason); void reader.cancel(signal.reason).catch(() => {}); };
      if (signal.aborted) cut();
      else signal.addEventListener('abort', cut, { once: true });
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (signal.aborted) return;
        if (!done) return controller.enqueue(value);
        end();
        controller.close();
      } catch (error) {
        end();
        // A stream that ended already takes no other reason.
        controller.error(error);
      }
    },
    cancel(reason) { end(); return reader.cancel(reason); },
  });
  const { status, statusText, headers, url } = response;
  // The address that answered is compared with the one that was asked.
  return Object.defineProperty(new Response(kept, { status, statusText, headers }), 'url', { value: url });
}
