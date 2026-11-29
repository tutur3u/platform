import {
  createInternalApiClient,
  type InternalApiClientOptions,
} from '@tuturuuu/internal-api/client';

export const GUEST_VERIFICATION_PRODUCTS = ['meet'] as const;
export type GuestVerificationProduct =
  (typeof GUEST_VERIFICATION_PRODUCTS)[number];
export type GuestVerificationScope = 'product' | 'workspace' | 'room';

export interface GuestVerificationOverrideRecord {
  id: string;
  product: GuestVerificationProduct;
  scope: GuestVerificationScope;
  scopeId: string | null;
  reason: string;
  createdBy: string;
  createdByEmail?: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
  active: boolean;
  status: 'active' | 'revoked' | 'expired';
}

export interface GuestVerificationAuditEntry {
  id: number | string;
  occurredAt: string;
  action: 'disable' | 'enable';
  product: GuestVerificationProduct;
  scope: GuestVerificationScope;
  scopeId: string | null;
  overrideId: string | null;
  actorUserId: string;
  actorEmail: string;
  reason: string;
  expiresAt: string | null;
  client: 'admin-ui' | 'cli' | 'api';
}

export interface GuestVerificationStatusResult {
  products: GuestVerificationProduct[];
  evaluatedAt: string;
  overrides: GuestVerificationOverrideRecord[];
  audit: GuestVerificationAuditEntry[];
}

export interface GuestVerificationDisableInput {
  product: GuestVerificationProduct;
  scope: GuestVerificationScope;
  scopeId: string | null;
  ttlSeconds: number;
  reason: string;
}

export interface GuestVerificationDisableResult {
  ok: true;
  verificationRequired: false;
  override: GuestVerificationOverrideRecord;
  audit: GuestVerificationAuditEntry;
}

export interface GuestVerificationEnableInput {
  product: GuestVerificationProduct;
  scope: GuestVerificationScope;
  scopeId: string | null;
  reason: string;
}

export interface GuestVerificationEnableResult {
  ok: true;
  verificationRequired: true;
  revokedCount: number;
  audit: GuestVerificationAuditEntry;
}

export type GuestVerificationApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string };

const BASE = '/api/v1/infrastructure/guest-verification';

/**
 * Staff-only control plane for temporary guest verification overrides.
 * Server enforces verified @tuturuuu.com staff + root workspace membership on
 * every call.
 */
export class GuestVerificationAdminClient {
  private api;
  constructor(options: InternalApiClientOptions) {
    this.api = createInternalApiClient(options);
  }

  private async request<T>(
    path: string,
    init: { method?: 'GET' | 'POST'; body?: unknown } = {}
  ): Promise<GuestVerificationApiResult<T>> {
    const response = await this.api.fetch(path, {
      method: init.method ?? 'GET',
      cache: 'no-store',
      ...(init.body === undefined
        ? {}
        : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(init.body),
          }),
    });
    const body = (await response.json().catch(() => null)) as
      | (Record<string, unknown> & { error?: unknown })
      | null;
    if (response.ok && body) {
      return { ok: true, status: response.status, data: body as T };
    }
    return {
      ok: false,
      status: response.status,
      error:
        typeof body?.error === 'string' && body.error
          ? body.error
          : `http_${response.status}`,
    };
  }

  status(
    options: {
      product?: GuestVerificationProduct;
      includeExpired?: boolean;
      auditLimit?: number;
    } = {}
  ) {
    const query = new URLSearchParams();
    if (options.product) query.set('product', options.product);
    if (options.includeExpired) query.set('includeExpired', '1');
    if (options.auditLimit) query.set('auditLimit', String(options.auditLimit));
    const suffix = query.size ? `?${query}` : '';
    return this.request<GuestVerificationStatusResult>(`${BASE}${suffix}`);
  }

  disable(input: GuestVerificationDisableInput) {
    return this.request<GuestVerificationDisableResult>(BASE, {
      method: 'POST',
      body: {
        action: 'disable',
        ...input,
        client: 'cli',
      },
    });
  }

  enable(input: GuestVerificationEnableInput) {
    return this.request<GuestVerificationEnableResult>(BASE, {
      method: 'POST',
      body: {
        action: 'enable',
        ...input,
        client: 'cli',
      },
    });
  }
}
