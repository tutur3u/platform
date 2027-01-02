import {
  readMeetAiRefusal,
  isPublicMeetAiRefusalCode,
  type MeetAiRefusal,
} from './meet-ai-refusal';
export class InternalApiError extends Error {
  workspaceRequest?: { baseUrl: string; workspaceId: string };
  meetAiRefusal?: MeetAiRefusal;
  declare readonly canaryBlock?: { id: string; email: string };
  /**
   * `X-Tuturuuu-Guard-Reason` of a proxy/guard refusal: set only when the
   * request was refused in front of the route handler, which never ran.
   */
  guardReason?: string;
  /** The invoice of a payment that can't be deleted, if the caller may view it. */
  invoiceId?: string;
  /** Where the caller can end the billing that keeps a workspace. */
  billingUrl?: string;

  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    /** Seconds until a rate/budget limit resets, from `Retry-After` or the body. */
    public readonly retryAfter?: number,
    public readonly existingId?: string,
    public readonly billingStatus?: 'unknown' | 'settled'
  ) {
    super(message);
    this.name = 'InternalApiError';
  }
}

const workspaceRequests = new WeakMap<
  Response,
  NonNullable<InternalApiError['workspaceRequest']>
>();

export function recordWorkspaceFailure(response: Response, requestUrl: string) {
  if (response.status !== 403 && response.status !== 404) return response;
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return response;
  }
  const match = url.pathname.match(
    /^(.*?)\/api\/(?:v1\/)?workspaces\/([^/]+)/u
  );
  if (match) {
    workspaceRequests.set(response, {
      baseUrl: url.origin + match[1],
      workspaceId: match[2]!,
    });
  }
  return response;
}

let mfaNavigationStarted = false;

/** Reload the current browser route so its auth proxy can retain the return
 * destination and send the user to enrollment/verification. Never reload the
 * login surface itself or mutate server/CLI navigation. */
function routeRequiredMfa(code: string | undefined) {
  if (
    code !== 'MFA_REQUIRED' ||
    typeof window === 'undefined' ||
    mfaNavigationStarted ||
    /(?:^|\/)login(?:\/|$)/.test(window.location.pathname)
  )
    return;
  mfaNavigationStarted = true;
  window.location.reload();
}

export async function parseInternalApiError(response: Response) {
  const fallbackMessage = `Internal API request failed: ${response.status}`;
  let code: string | undefined;
  let retryAfter: number | undefined;
  let existingId: string | undefined;
  let billingStatus: 'unknown' | 'settled' | undefined;
  let message: string;
  let refusal: MeetAiRefusal | undefined;
  let canaryBlock: InternalApiError['canaryBlock'];
  let invoiceId: string | undefined;
  let billingUrl: string | undefined;
  try {
    const data = (await response.json()) as {
      code?: string;
      error?: string | { code?: unknown };
      message?: string;
      retryAfter?: number;
      retryAfterSeconds?: number;
      existingId?: unknown;
      block?: { id?: unknown; email?: unknown };
      invoiceId?: unknown;
      billingUrl?: unknown;
      billingStatus?: unknown;
      refusal?: unknown;
    };
    // Envelope errors nest the code: `{ error: { code } }`.
    const nested =
      data.error && typeof data.error === 'object'
        ? data.error.code
        : undefined;
    code = data.code ?? (typeof nested === 'string' ? nested : undefined);
    refusal = readMeetAiRefusal(data.refusal);
    if (
      response.status === 409 &&
      code === 'blocked' &&
      typeof data.block?.id === 'string' &&
      typeof data.block.email === 'string'
    ) {
      canaryBlock = { id: data.block.id, email: data.block.email };
    }
    if (data.billingStatus === 'unknown' || data.billingStatus === 'settled')
      billingStatus = data.billingStatus;
    if (
      response.status === 409 &&
      code === 'DUPLICATE_SOURCE' &&
      typeof data.existingId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        data.existingId
      )
    )
      existingId = data.existingId;
    if (
      code === 'PAYMENT_HAS_INVOICE' &&
      typeof data.invoiceId === 'string' &&
      /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.invoiceId)
    )
      invoiceId = data.invoiceId;
    if (
      code === 'WORKSPACE_PLAN_ACTIVE' &&
      typeof data.billingUrl === 'string' &&
      /^https?:\/\//i.test(data.billingUrl)
    )
      billingUrl = data.billingUrl;
    const header = Number(response.headers?.get?.('retry-after'));
    // Room action envelopes name the hint `retryAfterSeconds`.
    const body = Number(data.retryAfter ?? data.retryAfterSeconds);
    retryAfter = [header, body].find((n) => Number.isFinite(n) && n > 0);
    const challenge = response.headers?.get?.('x-abuse-challenge');
    if (code === 'ABUSE_CHALLENGE_REQUIRED' || challenge) {
      message = [
        data.message || 'Additional verification is required before retrying.',
        'This API request needs a browser verification challenge that the CLI cannot complete automatically.',
        'Open Tuturuuu in a browser to complete verification, then retry the CLI command.',
      ].join(' ');
    } else
      message =
        data.message ||
        (typeof data.error === 'string' ? data.error : '') ||
        fallbackMessage;
  } catch {
    message = fallbackMessage;
  }
  routeRequiredMfa(code);
  const error = new InternalApiError(
    message,
    response.status,
    code,
    retryAfter,
    existingId,
    billingStatus
  );
  if (
    refusal &&
    (refusal.code === code || (code && !isPublicMeetAiRefusalCode(code)))
  )
    error.meetAiRefusal = refusal;
  // Keep the administrator-only address out of serialized errors.
  if (canaryBlock)
    Object.defineProperty(error, 'canaryBlock', { value: canaryBlock });
  if (invoiceId) error.invoiceId = invoiceId;
  if (billingUrl) error.billingUrl = billingUrl;
  const guardReason = response.headers?.get?.('x-tuturuuu-guard-reason');
  if (guardReason) error.guardReason = guardReason;
  const workspaceRequest = workspaceRequests.get(response);
  if (workspaceRequest) error.workspaceRequest = workspaceRequest;
  return error;
}
