import { isOfflineOn, isStoppedHere, LumenError, NotSent } from '../errors';
import { type Fetch, secureInit } from '../net/pinned-fetch';
import { isLoopbackBaseURL } from '../local-ai/catalog';
import { failedResponseCode } from './local-errors';

/** What the server did with a request, for telling a person what to do next. */
export interface LocalReply {
  /** The server accepted the request and began to answer. */
  answered?: boolean;
  /** The cause of a refusal, as one of Lumen's error codes. */
  cause?: string;
  /** How the model's reply ended, in the server's word for it. */
  ending?: string;
  /** The model declined, in a field of its own beside its words. */
  declined?: boolean;
}

/**
 * Sends a chat request with Lumen's own headers and no others. The library that writes it adds those that are set on
 * this computer for another service (`OPENAI_CUSTOM_HEADERS`), and they can hold a key or replace any of these.
 */
export const withOwnHeaders = (send: Fetch, key: string): Fetch => (input, init) =>
  send(input, { ...init, headers: { accept: 'application/json', authorization: `Bearer ${key}`, 'content-type': 'application/json' } });

/**
 * A `fetch` that only reaches the configured local server: the same origin, under the
 * base URL's path or Ollama's own `/api/` routes. No redirects are followed, and of a
 * failed response only the status is kept, and in `reply` the kind of failure. A server on this computer is asked
 * directly: a proxy that the environment names could be another computer.
 */
export function localFetch(baseURL: string, base: Fetch = fetch, reply?: LocalReply): Fetch {
  const root = new URL(baseURL);
  const prefix = root.pathname.replace(/\/+$/, '');
  const way = isLoopbackBaseURL(baseURL) ? { proxy: false as const } : {};
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const allowedPath = url.pathname === prefix || url.pathname.startsWith(`${prefix}/`) || url.pathname.startsWith('/api/');
    if (url.origin !== root.origin || url.username || url.password || !allowedPath) {
      throw new LumenError('blocked_host', 502, 'Refused to connect to an unexpected address');
    }
    let response: Response;
    try {
      response = await base(input, { ...secureInit(init), ...way });
    } catch (error) {
      if (isStoppedHere(error) || isOfflineOn(error)) throw error;
      if (error instanceof NotSent) {
        if (reply) reply.cause = error.code;
        throw error;
      }
      // Lumen itself let no further try out. The library that asked would only say that the connection failed.
      if (reply && error instanceof LumenError && (error.code === 'reply_stopped' || error.code === 'web_ours')) reply.cause = error.code;
      const failure = new Error('Network request failed');
      if (error instanceof Error) failure.name = error.name;
      throw failure;
    }
    if (reply) reply.answered = response.ok;
    if (response.ok) return response;
    if (reply) reply.cause = await failedResponseCode(response);
    return new Response(null, { status: response.status });
  };
}
