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
