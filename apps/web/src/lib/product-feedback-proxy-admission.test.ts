// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { createFeedbackSubmissionHandler } from './product-feedback-handlers';
import { FEEDBACK_REQUEST_BYTES } from './product-feedback-limits';

const f = vi.hoisted(() => ({ cost: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  getMalformedSupabaseAuthCookieNames: () => [],
}));
vi.mock('@tuturuuu/auth/proxy', () => ({
  createCentralizedAuthProxy: () => vi.fn(),
  propagateAuthCookies: vi.fn(),
}));
vi.mock('@tuturuuu/auth/cli-session', () => ({
  verifyCliAccessToken: vi.fn(),
}));
vi.mock('@tuturuuu/utils/user-helper', () => ({
  getUserDefaultWorkspace: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isPersonalWorkspace: vi.fn(),
  isWorkspaceUuidLiteral: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));
vi.mock('@/lib/locale-proxy', () => ({ handleLocale: vi.fn() }));
vi.mock('@/lib/api-cost-guard', () => ({ guardApiCost: f.cost }));

import { proxy } from '../proxy';

const actor = '11111111-1111-4111-8111-111111111111';
const admit = vi.fn<(actor: string) => Promise<number | null>>();
const submit = vi.fn();
const handler = createFeedbackSubmissionHandler({
  actor: async () => actor,
  enabled: () => true,
  mediaEnabled: () => true,
  admit,
  submit,
});

/** A feedback POST whose attachment body records every pull from its source. */
function feedbackRequest(bytes: number, length?: string) {
  const pull = vi.fn((controller: ReadableStreamDefaultController) => {
    controller.enqueue(new Uint8Array(bytes));
    controller.close();
  });
  const req = new NextRequest('https://app.test/api/v1/product-feedback', {
    method: 'POST',
    headers: {
      authorization: 'Bearer fixture-user',
      'content-type': 'application/json',
      'user-agent': 'Dart/3.12 (dart:io)',
      ...(length === undefined ? {} : { 'content-length': length }),
    },
    body: new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 }),
    duplex: 'half',
  } as ConstructorParameters<typeof NextRequest>[1]);
  return { req, pull };
}

async function dispatch(req: NextRequest) {
  const ingress = await proxy(req);
  if (ingress.headers.get('x-middleware-next') !== '1') return ingress;
  return handler(req);
}

beforeEach(() => {
  vi.clearAllMocks();
  f.cost.mockResolvedValue(null);
});

it('answers a rate-limited account with 429 without reading its attachment body', async () => {
  admit.mockResolvedValue(30);
  const { req, pull } = feedbackRequest(
    FEEDBACK_REQUEST_BYTES - 1,
    String(FEEDBACK_REQUEST_BYTES - 1)
  );
  const response = await dispatch(req);
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('30');
  expect(admit).toHaveBeenCalledWith(actor);
  expect(pull).not.toHaveBeenCalled();
  expect(req.bodyUsed).toBe(false);
  expect(submit).not.toHaveBeenCalled();
});

it('answers an oversized declared length with 413 at the proxy, unread', async () => {
  const { req, pull } = feedbackRequest(16, String(FEEDBACK_REQUEST_BYTES + 1));
  const response = await proxy(req);
  expect(response.status).toBe(413);
  expect(pull).not.toHaveBeenCalled();
  expect(admit).not.toHaveBeenCalled();
});

it('leaves an undeclared body unread at the proxy and bounded by the admitted handler', async () => {
  admit.mockResolvedValue(null);
  const { req, pull } = feedbackRequest(FEEDBACK_REQUEST_BYTES + 1);
  const ingress = await proxy(req);
  expect(ingress.headers.get('x-middleware-next')).toBe('1');
  expect(pull).not.toHaveBeenCalled();
  const response = await handler(req);
  expect(admit).toHaveBeenCalledOnce();
  expect(response.status).toBe(413);
  expect(submit).not.toHaveBeenCalled();
});
