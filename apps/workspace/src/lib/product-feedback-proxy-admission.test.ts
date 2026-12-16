// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { FEEDBACK_REQUEST_BYTES } from './product-feedback-limits';

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  getMalformedSupabaseAuthCookieNames: () => [],
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(async () => null),
}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  requestCarriesAppSessionCredential: () => false,
}));
vi.mock('@tuturuuu/auth/proxy', () => ({
  createCentralizedAuthProxy: () => vi.fn(),
  createMountedAppAuth: () => ({
    isMounted: () => false,
    resolveSession: vi.fn(),
    auth: vi.fn(),
  }),
  propagateAuthCookies: vi.fn(),
}));
vi.mock('@tuturuuu/satellite/auth-request', () => ({
  getSatelliteAppSessionUserFromRequest: vi.fn(async () => null),
}));
vi.mock('./workspace', () => ({
  getWorkspaceDefaultWorkspace: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isPersonalWorkspace: vi.fn(),
  isWorkspaceUuidLiteral: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));
vi.mock('./locale-proxy', () => ({ handleLocale: vi.fn() }));

import { proxy } from '../proxy';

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

beforeEach(() => vi.clearAllMocks());

it('forwards a large feedback body unread so the admitting handler owns the read', async () => {
  const { req, pull } = feedbackRequest(
    FEEDBACK_REQUEST_BYTES - 1,
    String(FEEDBACK_REQUEST_BYTES - 1)
  );
  const response = await proxy(req);
  expect(response.headers.get('x-middleware-next')).toBe('1');
  expect(pull).not.toHaveBeenCalled();
  expect(req.bodyUsed).toBe(false);
});

it('forwards an undeclared feedback body unread', async () => {
  const { req, pull } = feedbackRequest(FEEDBACK_REQUEST_BYTES + 1);
  const response = await proxy(req);
  expect(response.headers.get('x-middleware-next')).toBe('1');
  expect(pull).not.toHaveBeenCalled();
});

it('answers an oversized declared length with 413 at the proxy, unread', async () => {
  const { req, pull } = feedbackRequest(16, String(FEEDBACK_REQUEST_BYTES + 1));
  const response = await proxy(req);
  expect(response.status).toBe(413);
  expect(pull).not.toHaveBeenCalled();
});
