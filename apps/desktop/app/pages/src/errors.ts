/**
 * An expected failure with a stable code. The UI and CLI translate the code;
 * `detail` must already be safe to show (never a raw request or response).
 */
export class LumenError extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
    readonly detail?: string
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'LumenError';
  }
}

/** Ended while it was under way, because its project was told to stay on this computer. What had left is with the other side. */
const STOPPED_HERE = 'stays_here_stopped';
export const stoppedHere = () => new LumenError(STOPPED_HERE, 409);
export const isStoppedHere = (error: unknown) => error instanceof LumenError && error.code === STOPPED_HERE;
