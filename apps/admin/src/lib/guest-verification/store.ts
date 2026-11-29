import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  type GuestVerificationAuditEntry,
  guestVerificationAuditEntrySchema,
  type GuestVerificationClient,
  type GuestVerificationOverrideRecord,
  guestVerificationOverrideRecordSchema,
  type GuestVerificationProduct,
  type GuestVerificationScope,
  type GuestVerificationStatusResponse,
  guestVerificationStatusResponseSchema,
} from '@tuturuuu/utils/guest-verification-override';
import { z } from 'zod';

type PrivateRpcClient = {
  schema: (name: 'private') => {
    rpc: (
      fn: string,
      args?: Record<string, unknown>
    ) => Promise<{
      data: unknown;
      error: { code?: string; message?: string } | null;
    }>;
  };
};

export class GuestVerificationStoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = 'GuestVerificationStoreError';
  }
}

const STATUS_BY_CODE: Record<string, number> = {
  '22023': 400,
  '42501': 403,
};

function unwrap<T>(
  result: { data: unknown; error: { code?: string; message?: string } | null },
  schema: z.ZodType<T>
): T {
  if (result.error) {
    const status = STATUS_BY_CODE[result.error.code ?? ''] ?? 503;
    throw new GuestVerificationStoreError(
      status === 503
        ? 'Guest verification control plane unavailable'
        : (result.error.message ?? 'Request refused'),
      status,
      result.error.code
    );
  }
  const parsed = schema.safeParse(result.data);
  if (!parsed.success) {
    throw new GuestVerificationStoreError(
      'Guest verification store returned an invalid response',
      503
    );
  }
  return parsed.data;
}

const disableResultSchema = z.object({
  verificationRequired: z.literal(false),
  override: guestVerificationOverrideRecordSchema,
  audit: guestVerificationAuditEntrySchema,
});

const enableResultSchema = z.object({
  verificationRequired: z.literal(true),
  revokedCount: z.number().int().min(0),
  audit: guestVerificationAuditEntrySchema,
});

export type DisableGuestVerificationResult = {
  verificationRequired: false;
  override: GuestVerificationOverrideRecord;
  audit: GuestVerificationAuditEntry;
};

export type EnableGuestVerificationResult = {
  verificationRequired: true;
  revokedCount: number;
  audit: GuestVerificationAuditEntry;
};

function rpcClient(admin: TypedSupabaseClient) {
  return (admin as unknown as PrivateRpcClient).schema('private');
}

export async function readGuestVerificationStatus(
  admin: TypedSupabaseClient,
  options: {
    product?: GuestVerificationProduct | null;
    includeExpired?: boolean;
    auditLimit?: number;
  } = {}
): Promise<GuestVerificationStatusResponse> {
  return unwrap(
    await rpcClient(admin).rpc('guest_verification_status', {
      p_product: options.product ?? null,
      p_include_expired: options.includeExpired ?? false,
      p_audit_limit: options.auditLimit ?? 50,
    }),
    guestVerificationStatusResponseSchema
  );
}

export async function disableGuestVerification(
  admin: TypedSupabaseClient,
  input: {
    product: GuestVerificationProduct;
    scope: GuestVerificationScope;
    scopeId: string | null;
    ttlSeconds: number;
    reason: string;
    actorUserId: string;
    actorEmail: string;
    client: GuestVerificationClient;
  }
): Promise<DisableGuestVerificationResult> {
  return unwrap(
    await rpcClient(admin).rpc('guest_verification_disable', {
      p_product: input.product,
      p_scope: input.scope,
      p_scope_id: input.scopeId,
      p_ttl_seconds: input.ttlSeconds,
      p_reason: input.reason,
      p_actor_user_id: input.actorUserId,
      p_actor_email: input.actorEmail,
      p_client: input.client,
    }),
    disableResultSchema
  );
}

export async function enableGuestVerification(
  admin: TypedSupabaseClient,
  input: {
    product: GuestVerificationProduct;
    scope: GuestVerificationScope;
    scopeId: string | null;
    reason: string;
    actorUserId: string;
    actorEmail: string;
    client: GuestVerificationClient;
  }
): Promise<EnableGuestVerificationResult> {
  return unwrap(
    await rpcClient(admin).rpc('guest_verification_enable', {
      p_product: input.product,
      p_scope: input.scope,
      p_scope_id: input.scopeId,
      p_reason: input.reason,
      p_actor_user_id: input.actorUserId,
      p_actor_email: input.actorEmail,
      p_client: input.client,
    }),
    enableResultSchema
  );
}
