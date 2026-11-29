import {
  GUEST_VERIFICATION_PRODUCTS,
  guestVerificationMutationSchema,
  guestVerificationProductSchema,
} from '@tuturuuu/utils/guest-verification-override';
import { connection, NextResponse } from 'next/server';
import { authorizeGuestVerificationStaffRequest } from '@/lib/guest-verification/authorization';
import {
  disableGuestVerification,
  enableGuestVerification,
  GuestVerificationStoreError,
  readGuestVerificationStatus,
} from '@/lib/guest-verification/store';

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' };

function errorResponse(error: unknown, operation: string) {
  if (error instanceof GuestVerificationStoreError && error.status !== 503) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status, headers: NO_STORE }
    );
  }
  console.error(`Guest verification ${operation} failed`, {
    errorType: error instanceof Error ? error.name : 'unknown',
    code:
      error instanceof GuestVerificationStoreError && error.code
        ? error.code.slice(0, 16)
        : null,
  });
  return NextResponse.json(
    { error: 'Guest verification control plane unavailable' },
    { status: 503, headers: NO_STORE }
  );
}

export async function GET(request: Request) {
  await connection();
  const access = await authorizeGuestVerificationStaffRequest(request, {
    method: 'GET',
  });
  if (!access.ok) return access.response;

  const params = new URL(request.url).searchParams;
  const rawProduct = params.get('product');
  let product: (typeof GUEST_VERIFICATION_PRODUCTS)[number] | null = null;
  if (rawProduct !== null && rawProduct !== '') {
    const parsed = guestVerificationProductSchema.safeParse(rawProduct);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Unsupported product' },
        { status: 400, headers: NO_STORE }
      );
    }
    product = parsed.data;
  }

  const rawLimit = params.get('auditLimit');
  const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 50;
  const auditLimit = Number.isInteger(parsedLimit)
    ? Math.max(1, Math.min(200, parsedLimit))
    : 50;

  try {
    const status = await readGuestVerificationStatus(access.sbAdmin, {
      product,
      includeExpired: params.get('includeExpired') === '1',
      auditLimit,
    });
    return NextResponse.json(
      { products: [...GUEST_VERIFICATION_PRODUCTS], ...status },
      { status: 200, headers: NO_STORE }
    );
  } catch (error) {
    return errorResponse(error, 'status');
  }
}

export async function POST(request: Request) {
  await connection();
  const access = await authorizeGuestVerificationStaffRequest(request, {
    method: 'POST',
  });
  if (!access.ok) return access.response;

  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.startsWith('application/json')) {
    return NextResponse.json(
      { error: 'JSON body required' },
      { status: 400, headers: NO_STORE }
    );
  }

  const rawBody = await request.json().catch(() => undefined);
  const parsed = guestVerificationMutationSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid guest verification request' },
      { status: 400, headers: NO_STORE }
    );
  }

  const input = parsed.data;
  const client =
    access.authMode === 'cookie' ? 'admin-ui' : (input.client ?? 'cli');

  try {
    if (input.action === 'disable') {
      const result = await disableGuestVerification(access.sbAdmin, {
        product: input.product,
        scope: input.scope,
        scopeId: input.scopeId ?? null,
        ttlSeconds: input.ttlSeconds,
        reason: input.reason,
        actorUserId: access.user.id,
        actorEmail: access.user.email,
        client,
      });
      return NextResponse.json(
        { ok: true, ...result },
        { status: 201, headers: NO_STORE }
      );
    }

    const result = await enableGuestVerification(access.sbAdmin, {
      product: input.product,
      scope: input.scope,
      scopeId: input.scopeId ?? null,
      reason: input.reason,
      actorUserId: access.user.id,
      actorEmail: access.user.email,
      client,
    });
    return NextResponse.json(
      { ok: true, ...result },
      { status: 200, headers: NO_STORE }
    );
  } catch (error) {
    return errorResponse(error, input.action);
  }
}
