import { type Fetch, OfflineError, type RawResponse, send } from './request';

export interface AuthorizedOptions {
  /** Null when signed out; throws OfflineError if it can't refresh now. */
  readonly token: () => Promise<string | null>;
  readonly fetch: Fetch;
}

/**
 * Sends one request with the signed-in person's access token. Null means that
 * nobody is signed in and nothing was sent. `beforeSend` runs once the token is
 * known, because getting one can take a while; it throws to send nothing.
 */
export async function authorized(
  { token, fetch }: AuthorizedOptions,
  url: string,
  {
    limitMs,
    ...init
  }: {
    readonly method: string;
    readonly body?: string;
    readonly headers?: Record<string, string>;
    /** How long to wait, when the usual time is too short. */
    readonly limitMs?: number;
  },
  beforeSend: () => void = () => {}
): Promise<RawResponse | null> {
  const bearer = await token().catch((error: unknown) => {
    if (error instanceof OfflineError) throw new NotSentError();
    throw error;
  });
  if (!bearer) return null;
  beforeSend();
  return send(
    fetch,
    url,
    {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body !== undefined && { 'Content-Type': 'application/json' }),
        ...init.headers,
        Authorization: `Bearer ${bearer}`,
      },
    },
    limitMs
  );
}

/** Offline before the request itself left the phone. */
export class NotSentError extends OfflineError {}

export const joinUrl = (base: string, path: string) =>
  base.replace(/\/+$/, '') + path;
