import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());
describe('required MFA browser navigation', () => {
  it('reloads the current route once when simultaneous requests require verification', async () => {
    const reload = vi.fn();
    vi.stubGlobal('window', {
      location: { pathname: '/workspace/tasks', reload },
    });
    const { parseInternalApiError } = await import('./internal-api-error');
    const response = () =>
      Response.json(
        { code: 'MFA_REQUIRED', error: 'MFA verification required' },
        { status: 403 }
      );
    expect(await parseInternalApiError(response())).toMatchObject({
      status: 403,
      code: 'MFA_REQUIRED',
    });
    await parseInternalApiError(response());
    expect(reload).toHaveBeenCalledOnce();
  });
  it.each(['/login', '/vi/login'])(
    'does not reload the verification surface %s',
    async (pathname) => {
      const reload = vi.fn();
      vi.stubGlobal('window', { location: { pathname, reload } });
      const { parseInternalApiError } = await import('./internal-api-error');
      await parseInternalApiError(
        Response.json({ code: 'MFA_REQUIRED' }, { status: 403 })
      );
      expect(reload).not.toHaveBeenCalled();
    }
  );
  it('does not navigate for temporary assurance lookup failures', async () => {
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { pathname: '/workspace', reload } });
    const { parseInternalApiError } = await import('./internal-api-error');
    await parseInternalApiError(
      Response.json({ code: 'AUTH_UNAVAILABLE' }, { status: 503 })
    );
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('duplicate citation recovery', () => {
  const id = 'c4f7f9d2-5b72-4a02-8867-39850ec60c44';

  it('carries a valid authorized duplicate id for source reuse', async () => {
    const { parseInternalApiError } = await import('./internal-api-error');
    expect(
      await parseInternalApiError(
        Response.json(
          { code: 'DUPLICATE_SOURCE', existingId: id },
          { status: 409 }
        )
      )
    ).toMatchObject({ code: 'DUPLICATE_SOURCE', existingId: id });
  });

  it.each([
    [409, 'DUPLICATE_SOURCE', '/other-workspace/item'],
    [409, 'VERSION_CONFLICT', id],
    [403, 'DUPLICATE_SOURCE', id],
  ])(
    'ignores unrelated or malformed recovery ids',
    async (status, code, existingId) => {
      const { parseInternalApiError } = await import('./internal-api-error');
      expect(
        (
          await parseInternalApiError(
            Response.json({ code, existingId }, { status })
          )
        ).existingId
      ).toBeUndefined();
    }
  );
});

describe('billing that keeps a workspace', () => {
  const url = 'https://pay.example/ws/billing';

  it.each([
    ['WORKSPACE_PLAN_ACTIVE', url, url],
    ['WORKSPACE_PLAN_ACTIVE', 'javascript:alert(1)', undefined],
    ['WORKSPACE_BILLING_OPEN', url, undefined],
  ])(
    'reads the billing address of %s (%s)',
    async (code, billingUrl, expected) => {
      const { parseInternalApiError } = await import('./internal-api-error');
      const response = Response.json({ billingUrl, code }, { status: 409 });
      expect((await parseInternalApiError(response)).billingUrl).toBe(expected);
    }
  );
});

describe('payment of an invoice', () => {
  const id = 'c4f7f9d2-5b72-4a02-8867-39850ec60c44';

  it.each([
    ['PAYMENT_HAS_INVOICE', id, id],
    ['PAYMENT_HAS_INVOICE', '../other-workspace', undefined],
    ['PAYMENT_HAS_INVOICE', undefined, undefined],
    ['OTHER', id, undefined],
  ])('reads the invoice id of %s (%s)', async (code, invoiceId, expected) => {
    const { parseInternalApiError } = await import('./internal-api-error');
    const response = Response.json({ code, invoiceId }, { status: 409 });
    expect((await parseInternalApiError(response)).invoiceId).toBe(expected);
  });
});

describe('retry hints', () => {
  const respond = (body: unknown, headers: HeadersInit = {}, status = 429) =>
    new Response(JSON.stringify(body), { status, headers });

  it('carries the Retry-After header as retryAfter seconds', async () => {
    const { parseInternalApiError } = await import('./internal-api-error');
    expect(
      await parseInternalApiError(
        respond({ message: 'Limit' }, { 'Retry-After': '1800' })
      )
    ).toMatchObject({ status: 429, message: 'Limit', retryAfter: 1800 });
  });
  it('falls back to a retryAfter body field and keeps the code', async () => {
    const { parseInternalApiError } = await import('./internal-api-error');
    expect(
      await parseInternalApiError(
        respond({
          message: 'Limit',
          code: 'PROFILE_UPLOAD_LIMIT',
          retryAfter: 90,
        })
      )
    ).toMatchObject({ code: 'PROFILE_UPLOAD_LIMIT', retryAfter: 90 });
  });
  it('reads the room action envelope retryAfterSeconds field', async () => {
    const { parseInternalApiError } = await import('./internal-api-error');
    expect(
      await parseInternalApiError(
        respond({
          error: 'Busy',
          code: 'PLAYGROUND_BUSY',
          retryAfterSeconds: 5,
        })
      )
    ).toMatchObject({ code: 'PLAYGROUND_BUSY', retryAfter: 5 });
  });
  it('ignores missing or non-numeric retry hints', async () => {
    const { parseInternalApiError } = await import('./internal-api-error');
    expect(
      (await parseInternalApiError(respond({}, {}, 503))).retryAfter
    ).toBeUndefined();
    expect(
      (
        await parseInternalApiError(
          respond({}, { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' })
        )
      ).retryAfter
    ).toBeUndefined();
  });
});

describe('envelope error codes', () => {
  it('reads the code nested under error and keeps a string message', async () => {
    const { parseInternalApiError } = await import('./internal-api-error');
    const nested = await parseInternalApiError(
      Response.json(
        { error: { code: 'feedback_disabled' } },
        { status: 503, headers: { 'Retry-After': '300' } }
      )
    );
    expect(nested).toMatchObject({
      status: 503,
      code: 'feedback_disabled',
      retryAfter: 300,
    });
    expect(nested.message).toBe('Internal API request failed: 503');
    const flat = await parseInternalApiError(
      Response.json({ error: 'Nope' }, { status: 400 })
    );
    expect(flat).toMatchObject({ message: 'Nope', code: undefined });
  });
});

describe('guard refusal provenance', () => {
  it('records the guard reason only when the proxy wrote one', async () => {
    const { parseInternalApiError } = await import('./internal-api-error');
    const proxy = await parseInternalApiError(
      Response.json(
        { error: 'Unauthorized' },
        {
          status: 401,
          headers: { 'X-Tuturuuu-Guard-Reason': 'app-session-unauthenticated' },
        }
      )
    );
    expect(proxy).toMatchObject({
      status: 401,
      guardReason: 'app-session-unauthenticated',
    });
    const handler = await parseInternalApiError(
      Response.json({ message: 'Unauthorized' }, { status: 401 })
    );
    expect(handler.status).toBe(401);
    expect(handler.guardReason).toBeUndefined();
  });
});
