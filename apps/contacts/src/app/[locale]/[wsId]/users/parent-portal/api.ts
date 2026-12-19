import {
  encodePathSegment,
  getInternalApiClient,
} from '@tuturuuu/internal-api/client';

export type ParentPortalFamily = {
  link_id: string;
  contact_id: string;
  child_name: string | null;
  parent_name: string | null;
  accepted_at: string;
  verification_id: string | null;
  verified_at: string | null;
  revoked_at: string | null;
  /** Releases the guardian can read right now. */
  active_releases: number;
  /** Releases on record that stay hidden until re-published or withdrawn. */
  hidden_releases?: number;
  /**
   * False while the guardian cannot read this child (archived, rebound, or
   * suspended).
   */
  eligible?: boolean;
};

export type ParentPortalPage = { limit: number; offset: number; total: number };

export type ParentPortalUsage = {
  learning: number;
  learningMax: number;
  invoices: number | null;
  invoicesMax: number;
};

export type ParentPortalItemKind = 'report' | 'attempt' | 'metric' | 'invoice';

export type ParentPortalPreviewItem = {
  kind: ParentPortalItemKind;
  source_id: string;
  title: string | null;
  grade: string | null;
  result?: string | null;
  feedback?: string | null;
  invoice_created_at?: string | null;
  amount: string | null;
  paid_amount: string | null;
  currency: string | null;
  digest: string;
  release_id: string | null;
  release_state:
    | 'unpublished'
    | 'published'
    | 'changed'
    | 'revoked'
    | 'unavailable';
  published_at: string | null;
};

const api = getInternalApiClient();

function base(wsId: string) {
  return `/api/v1/workspaces/${encodePathSegment(wsId)}/parent-portal/families`;
}

function post<T>(path: string, body: unknown) {
  return api.json<T>(path, {
    body: JSON.stringify(body),
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  });
}

export const FAMILIES_PAGE_SIZE = 50;
export const PREVIEW_PAGE_SIZE = 100;

// Defaults are left out of the URL so the plain first page keeps one stable
// address.
function withQuery(
  path: string,
  query: Record<string, string | number | undefined>
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '' && value !== 0) {
      params.set(key, String(value));
    }
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

export async function listParentPortalFamilies(
  wsId: string,
  options: { offset?: number | undefined; search?: string | undefined } = {}
) {
  const result = await api.json<{
    families: ParentPortalFamily[];
    page?: ParentPortalPage;
  }>(
    withQuery(base(wsId), {
      offset: options.offset,
      q: options.search?.trim(),
    }),
    { cache: 'no-store' }
  );
  return {
    families: result.families,
    page: result.page ?? {
      limit: FAMILIES_PAGE_SIZE,
      offset: options.offset ?? 0,
      total: result.families.length,
    },
  };
}

export async function verifyParentPortalFamily(wsId: string, linkId: string) {
  const result = await post<{ verificationId: string }>(base(wsId), {
    linkId,
  });
  return result.verificationId;
}

export async function previewParentPortalFamily(
  wsId: string,
  verificationId: string,
  options: {
    kind?: ParentPortalItemKind | undefined;
    offset?: number | undefined;
  } = {}
) {
  const result = await api.json<{
    items: ParentPortalPreviewItem[];
    page?: ParentPortalPage;
    usage?: ParentPortalUsage | null;
    canViewInvoices?: boolean;
    canViewReports?: boolean;
    canViewScores?: boolean;
  }>(
    withQuery(`${base(wsId)}/${encodePathSegment(verificationId)}`, {
      kind: options.kind,
      offset: options.offset,
    }),
    { cache: 'no-store' }
  );
  const usage = result.usage ?? null;
  return {
    items: result.items,
    page: result.page ?? {
      limit: PREVIEW_PAGE_SIZE,
      offset: options.offset ?? 0,
      total: result.items.length,
    },
    usage,
    canViewInvoices:
      result.canViewInvoices ?? (usage !== null && usage.invoices !== null),
    // Servers before per-kind permissions showed every learning kind.
    canViewReports: result.canViewReports ?? true,
    canViewScores: result.canViewScores ?? true,
  };
}

/** Publishes exactly the items staff selected, bound to the digests they saw. */
export async function publishParentPortalItems(
  wsId: string,
  verificationId: string,
  items: Pick<ParentPortalPreviewItem, 'kind' | 'source_id' | 'digest'>[]
) {
  const result = await post<{ published: number }>(
    `${base(wsId)}/${encodePathSegment(verificationId)}/publish`,
    {
      items: items.map((item) => ({
        kind: item.kind,
        id: item.source_id,
        digest: item.digest,
      })),
    }
  );
  return result.published;
}

export async function revokeParentPortal(
  wsId: string,
  verificationId: string,
  releaseId?: string
) {
  await post<{ revoked: true }>(
    `${base(wsId)}/${encodePathSegment(verificationId)}/revoke`,
    // A family-wide withdrawal is always asked for explicitly.
    releaseId ? { releaseId } : { scope: 'family' }
  );
}

function errorInfo(error: unknown) {
  if (typeof error !== 'object' || error === null) return {};
  const { code, status } = error as { code?: unknown; status?: unknown };
  return {
    code: typeof code === 'string' ? code : undefined,
    status: typeof status === 'number' ? status : undefined,
  };
}

/** The preview changed under the staff member (409 without a refusal code). */
export function isStalePreviewError(error: unknown) {
  const { code, status } = errorInfo(error);
  return status === 409 && code === undefined;
}

/** The workspace's parent portal is switched off for this workspace. */
export function isPortalDisabledError(error: unknown) {
  return errorInfo(error).code === 'portal_disabled';
}

/** Publishing would exceed what a guardian can read back per list. */
export function isGuardianLimitError(error: unknown) {
  return errorInfo(error).code === 'guardian_limit';
}

/** The child is not currently eligible, so nothing new can be shared. */
export function isFamilyUnavailableError(error: unknown) {
  return errorInfo(error).code === 'family_unavailable';
}

/** The verified family or release is no longer active (404). */
export function isNotFoundError(error: unknown) {
  return errorInfo(error).status === 404;
}
