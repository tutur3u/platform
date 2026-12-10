interface DocumentHydrationOptions {
  load: () => Promise<number[] | null>;
  apply: (state: Uint8Array) => void;
  isActive: () => boolean;
  onLoaded: () => void;
  onError: (error: unknown) => void;
  /**
   * Abandon a read that has not settled after this long, so one hung request
   * (e.g. an edge 504 after a long wait) cannot pin every later load.
   */
  timeoutMs?: number;
}

export const DOCUMENT_HYDRATION_TIMEOUT_MS = 15_000;

export class DocumentHydrationTimeoutError extends Error {
  constructor() {
    super('Collaboration document load timed out');
    this.name = 'DocumentHydrationTimeoutError';
  }
}

/** Coalesces durable reads and fences late completion after resource teardown. */
export class DocumentHydration {
  private pending: Promise<boolean> | undefined;

  constructor(private readonly options: DocumentHydrationOptions) {}

  load(): Promise<boolean> {
    if (this.pending) return this.pending;
    this.pending = this.read().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async read(): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutMs = this.options.timeoutMs ?? DOCUMENT_HYDRATION_TIMEOUT_MS;
      const state = await Promise.race([
        this.options.load(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new DocumentHydrationTimeoutError()),
            timeoutMs
          );
        }),
      ]);
      if (!this.options.isActive()) return false;
      if (state?.length) this.options.apply(Uint8Array.from(state));
      this.options.onLoaded();
      return true;
    } catch (error) {
      if (this.options.isActive()) this.options.onError(error);
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
