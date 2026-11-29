export class WorldsDataUnavailableError extends Error {
  constructor() {
    super('Worlds platform data is not connected');
    this.name = 'WorldsDataUnavailableError';
  }
}

/**
 * A platform request that failed. Only the HTTP status survives, so server
 * messages and response bodies never reach the surfaces.
 */
export class WorldsDataRequestError extends Error {
  readonly status: number | null;

  constructor(status: number | null) {
    super('Worlds platform request failed');
    this.name = 'WorldsDataRequestError';
    this.status = status;
  }
}

function toWorldsDataError(error: unknown) {
  if (
    error instanceof WorldsDataUnavailableError ||
    error instanceof WorldsDataRequestError
  ) {
    return error;
  }
  try {
    const status =
      typeof error === 'object' && error !== null && 'status' in error
        ? error.status
        : null;
    if (
      typeof status === 'number' &&
      Number.isInteger(status) &&
      status >= 100 &&
      status <= 599
    )
      return new WorldsDataRequestError(status);
  } catch {
    // Reading status must not allow another upstream error to escape.
  }
  return new WorldsDataRequestError(null);
}

type AsyncMethods = Record<string, (...args: never[]) => Promise<unknown>>;

/** Wraps every method so a rejection carries only a sanitized error. */
export function sanitizeRejections<Source extends AsyncMethods>(
  source: Source
): Source {
  const entries = Object.entries(source).map(([name, method]) => [
    name,
    async (...args: never[]) => {
      try {
        return await method(...args);
      } catch (error) {
        throw toWorldsDataError(error);
      }
    },
  ]);
  return Object.fromEntries(entries) as Source;
}
