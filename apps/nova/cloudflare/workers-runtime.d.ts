// Keep Cloudflare's Worker entrypoint types local to the runtime module.
declare module 'cloudflare:workers' {
  export abstract class WorkerEntrypoint<Env> {
    protected readonly env: Env;
    protected readonly ctx: {
      waitUntil(work: Promise<unknown>): void;
    };
  }
}
