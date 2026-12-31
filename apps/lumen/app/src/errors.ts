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

/** Refused right before a request to a local program left. Its code reaches the person as it is. */
export class NotSent extends LumenError {}
/** The program at a local address did not prove that the model runs on this computer, so nothing was sent. */
export const NOT_HERE: ReadonlySet<string> = new Set(['local_model_elsewhere', 'local_link_on', 'local_link_unknown', 'local_server_unknown', 'local_proxy']);

/** Ended while it was under way, because its project was told to stay on this computer. What had left is with the other side. */
const STOPPED_HERE = 'stays_here_stopped';
export const stoppedHere = () => new LumenError(STOPPED_HERE, 409);
/** The same, because all of Lumen went offline. */
const OFFLINE_STOPPED = 'offline_stopped';
export const offlineStopped = () => new LumenError(OFFLINE_STOPPED, 409);
export const isStoppedHere = (error: unknown) => error instanceof LumenError && (error.code === STOPPED_HERE || error.code === OFFLINE_STOPPED);

/** Refused before anything left, because all of Lumen is offline. The last two are programs on this computer that could pass the words on. */
export const OFFLINE_CODES = ['offline_on', 'offline_lmstudio', 'offline_unproven'] as const;
export const offlineOn = (code: (typeof OFFLINE_CODES)[number] = 'offline_on') => new LumenError(code, 409);
export const isOfflineOn = (error: unknown) => error instanceof LumenError && (OFFLINE_CODES as readonly string[]).includes(error.code);
