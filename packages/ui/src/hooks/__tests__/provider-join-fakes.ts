import { vi } from 'vitest';
import * as Y from 'yjs';
import SupabaseProvider from '../supabase-provider';

// Real join path: SupabaseProvider -> internal-api createRealtimeClient ->
// CloudflareRealtimeClient -> fetch POST /api/v1/realtime/channels.
// Only fetch and WebSocket are fakes, so the counts are real join requests.

export class Socket extends EventTarget {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 0;
  constructor(readonly url: string) {
    super();
    Socket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  send() {}
  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}

export const json = (status: number, body: unknown, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
export const challengeResponse = () =>
  json(
    403,
    {
      code: 'ABUSE_CHALLENGE_REQUIRED',
      error: 'Forbidden',
      message: 'Additional verification is required before retrying.',
    },
    { 'X-Abuse-Challenge': 'turnstile' }
  );
export const ticketResponse = () =>
  json(200, {
    endpoint: 'wss://realtime.example.com/channels',
    token: 'signed',
    role: 'editor',
    user: { id: 'u', user_metadata: {} },
  });

export const server: { respond: () => Response | Promise<Response> } = {
  respond: ticketResponse,
};
const isJoin = (input: RequestInfo | URL) =>
  String(input instanceof Request ? input.url : input).includes(
    '/api/v1/realtime/channels'
  );
export const fetchMock = vi.fn(
  async (input: RequestInfo | URL, _init?: RequestInit) => {
    if (isJoin(input)) return server.respond();
    throw new Error(`unexpected request ${String(input)}`);
  }
);
export const joinRequests = () =>
  fetchMock.mock.calls.filter(([input]) => isJoin(input)).length;
/** The Turnstile header each join carried (null when none). */
export const joinTokens = () =>
  fetchMock.mock.calls
    .filter(([input]) => isJoin(input))
    .map(([input, init]) =>
      (input instanceof Request
        ? input.headers
        : new Headers((init as RequestInit | undefined)?.headers)
      ).get('x-tuturuuu-turnstile-token')
    );

export function createProvider() {
  return new SupabaseProvider(new Y.Doc(), {} as never, {
    channel: 'task-editor-1',
    tableName: 'tasks',
    columnName: 'description_yjs_state',
    id: 'task-1',
    loadState: vi.fn().mockResolvedValue(null),
    saveState: vi.fn().mockResolvedValue(true),
    resyncInterval: false,
  });
}

export function setPageVisible(visible: boolean) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: visible ? 'visible' : 'hidden',
  });
}
