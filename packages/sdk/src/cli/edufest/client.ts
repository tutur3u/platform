/**
 * Transport for the ieeai-admin EduFest operations API. Every call carries the
 * operator's own short-lived CLI token; ieeai-admin resolves the actor from it,
 * re-checks the platform level and organiser grant, and signs the Hall request.
 */
export const ACTION_PATH = '/admin/api/edufest/action';
export const VOTING_WINDOW_PATH = '/admin/api/edufest/voting-window';
export const VOTE_MONITOR_PATH = '/admin/api/edufest/vote-monitor';
export const CLI_WHOAMI_PATH = '/admin/api/cli/whoami';
export const CLI_TOKEN_PATH = '/admin/api/cli/token';
export const CLI_REVOKE_PATH = '/admin/api/cli/revoke';
export const CLI_AUTHORIZE_PATH = '/admin/cli/authorize';

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export type EdufestErrorCode =
  | 'approval_required'
  | 'bad_request'
  | 'confirmation_required'
  | 'conflict'
  | 'forbidden'
  | 'idempotency_conflict'
  | 'network'
  | 'not_found'
  | 'rate_limited'
  | 'read_only'
  | 'server'
  | 'unauthenticated';

export class EdufestApiError extends Error {
  constructor(
    readonly code: EdufestErrorCode,
    message: string,
    readonly status: number,
    readonly detail?: unknown,
    readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'EdufestApiError';
  }
}

export interface EdufestClientOptions {
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  token?: string;
}

function serverCode(body: unknown) {
  return body && typeof body === 'object' && 'error' in body
    ? String((body as { error: unknown }).error)
    : undefined;
}

/** Shown when the deployment serves the CLI read-only and a change was attempted. */
export const READ_ONLY_MESSAGE =
  'This deployment serves ttr edufest read-only. Make changes in the EduFest admin on ieeai.net in the browser.';

export function toApiError(
  status: number,
  body: unknown,
  retryAfter?: string | null
): EdufestApiError {
  const code = serverCode(body);
  // ieeai-admin answers a missing, invalid, expired or revoked token and a
  // non-organiser account identically, so the message names every cause.
  if (status === 401)
    return new EdufestApiError(
      'unauthenticated',
      'EduFest session is missing, expired or revoked, or this account is not an EduFest organiser. Run `ttr edufest login` with an organiser account.',
      status
    );
  // The sign-in exchange answers every refused code, verifier or account the
  // same way, so the message names every cause.
  if (status === 400 && code === 'invalid_grant')
    return new EdufestApiError(
      'unauthenticated',
      'Sign-in was refused: the code expired or was already used, or this account is not an EduFest organiser. Run `ttr edufest login` again with an organiser account.',
      status
    );
  if (status === 408)
    return new EdufestApiError(
      'server',
      'EduFest admin timed out reading the request. Retry the command.',
      status
    );
  if (status === 403 && code === 'cli_read_only')
    return new EdufestApiError('read_only', READ_ONLY_MESSAGE, status);
  // ieeai-admin hides the organiser surface from non-organisers with 404.
  if (status === 403 || (status === 404 && code === 'not_found'))
    return new EdufestApiError(
      'forbidden',
      'This account is not an EduFest organiser with platform admin access.',
      status
    );
  if (status === 429) {
    const seconds = Number(retryAfter);
    return new EdufestApiError(
      'rate_limited',
      'EduFest admin rate limit reached. Slow down and retry.',
      status,
      body,
      Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
    );
  }
  if (status === 409) {
    if (code === 'idempotency_conflict')
      return new EdufestApiError(
        'idempotency_conflict',
        'This request id was already used with different parameters. Drop --request-id to start a new operation.',
        status,
        body
      );
    if (code === 'approval_required')
      return new EdufestApiError(
        'approval_required',
        'The scoring lock is on: request the change with `ttr edufest changes request` and have a second organiser approve it.',
        status,
        body
      );
    return new EdufestApiError(
      'conflict',
      `The Hall refused the change (${code ?? 'conflict'}).`,
      status,
      body
    );
  }
  if (status === 400 && code === 'confirmation_required')
    return new EdufestApiError(
      'confirmation_required',
      'The Hall needs the exact confirmation value for this action.',
      status,
      body
    );
  if (status === 400 || status === 422)
    return new EdufestApiError(
      'bad_request',
      `The Hall rejected the parameters (${code ?? 'bad_request'}).`,
      status,
      body
    );
  if (status === 404)
    return new EdufestApiError('not_found', 'Not found.', status, body);
  return new EdufestApiError(
    'server',
    `EduFest admin is unavailable (HTTP ${status}).`,
    status,
    body
  );
}

async function readBody(response: Response) {
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES)
    throw new EdufestApiError('server', 'Response too large.', response.status);
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES)
    throw new EdufestApiError('server', 'Response too large.', response.status);
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export class EdufestClient {
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(private readonly options: EdufestClientOptions) {
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  get baseUrl() {
    return this.options.baseUrl;
  }

  async request<T = unknown>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    { auth = true }: { auth?: boolean } = {}
  ): Promise<T> {
    const headers = new Headers({ accept: 'application/json' });
    if (auth) {
      if (!this.options.token)
        throw new EdufestApiError(
          'unauthenticated',
          'Not signed in to EduFest admin. Run `ttr edufest login`.',
          401
        );
      headers.set('authorization', `Bearer ${this.options.token}`);
    }
    if (body !== undefined) headers.set('content-type', 'application/json');
    let response: Response;
    try {
      response = await this.fetchImpl(new URL(path, this.options.baseUrl), {
        body: body === undefined ? undefined : JSON.stringify(body),
        headers,
        method,
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new EdufestApiError(
        'network',
        `Could not reach ${this.options.baseUrl}: ${error instanceof Error ? error.message : String(error)}`,
        0
      );
    }
    // A redirect means a login page or a misrouted origin; never follow it with a token.
    if (response.status >= 300 && response.status < 400)
      throw new EdufestApiError(
        'unauthenticated',
        'EduFest admin redirected the request. Run `ttr edufest login`.',
        response.status
      );
    const data = await readBody(response);
    if (!response.ok)
      throw toApiError(
        response.status,
        data,
        response.headers.get('retry-after')
      );
    return data as T;
  }

  action<T = unknown>(
    action: string,
    params: Record<string, unknown> = {},
    requestId?: string,
    reason?: string
  ) {
    return this.request<T>('POST', ACTION_PATH, {
      action,
      params,
      ...(requestId ? { requestId } : {}),
      ...(reason ? { reason } : {}),
    });
  }

  votingWindow<T = unknown>(body: Record<string, unknown>) {
    return this.request<T>('POST', VOTING_WINDOW_PATH, body);
  }

  voteMonitor<T = unknown>() {
    return this.request<T>('GET', VOTE_MONITOR_PATH);
  }

  whoami<T = unknown>() {
    return this.request<T>('GET', CLI_WHOAMI_PATH);
  }

  revoke() {
    return this.request('POST', CLI_REVOKE_PATH, {});
  }
}
