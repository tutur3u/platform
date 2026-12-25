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
  /** The comment this parent reads, which can differ from `feedback`. */
  shared_comment?: string | null;
  /** Whether the parent's copy of the invoice details matches them now. */
  shared_details?: 'current' | 'edited' | 'missing' | null;
};

export type ParentPortalLesson = {
  date: string;
  title: string | null;
  summary: string | null;
  status: 'PRESENT' | 'LATE' | 'ABSENT' | null;
  feedback: string | null;
  homework: {
    title: string;
    description: string | null;
    /** Null until a teacher has checked the item. */
    completed: boolean | null;
    score: string | null;
    /** Null when the item has no highest mark. */
    maxScore: string | null;
  }[];
  /** The lesson's single tick, for homework without listed items. */
  homeworkCompleted: boolean | null;
};

type ParentPortalReportHeading = {
  className: string | null;
  periodStart: string;
  periodEnd: string;
};

/** Parts this staff member may not see arrive empty or null. */
export type ParentPortalRecords = ParentPortalReportHeading & {
  attendance: { present: number; late: number; absent: number } | null;
  lessons: ParentPortalLesson[];
  marks:
    | {
        kind: 'test' | 'mark';
        name: string;
        value: string;
        unit: string | null;
        date: string;
        /** The comment, while it is shared with this parent. */
        feedback: string | null;
        /** True when a comment exists that this parent does not get. */
        commentNotShared: boolean;
      }[]
    | null;
};

/** The overall score of a report the family can read now, by release ID. */
export type ParentPortalReportScore = ParentPortalReportHeading & {
  id: string;
  score: string | null;
};

export type ParentPortalReportRecords = ParentPortalReportHeading & {
  /** True when the family already reads this copy. */
  saved: boolean;
  /** Echoed back to publish exactly these records; null once saved. */
  digest: string | null;
  records: ParentPortalRecords | null;
  reports: ParentPortalReportScore[];
};

/** What an invoice is for, as the family reads it once it is shared. */
export type ParentPortalInvoiceDetails = {
  reference: string;
  description: string | null;
  issuedAt: string;
  /** Set when fully paid, which also gives the family a receipt. */
  paidAt: string | null;
  months: string[];
  classes: string[];
  /** Amounts are decimal text. */
  lines: {
    name: string | null;
    unit: string | null;
    quantity: string;
    price: string;
    total: string;
  }[];
  discount: string;
  rounding: string;
  center: {
    name: string | null;
    address: string | null;
    phone: string | null;
  };
};

export type ParentPortalInvoicePreview = {
  /** What sharing the invoice now would send. */
  current: ParentPortalInvoiceDetails;
  /** Echoed back to share exactly `current`. */
  digest: string;
  /** What the family reads now, if they can read any details. */
  shared: ParentPortalInvoiceDetails | null;
};

export type ParentPortalAnnouncement = {
  id: string;
  title: string;
  body: string;
  sentAt: string;
  withdrawn: boolean;
  recipients: number;
  read: number;
};

export const EXAM_COMMENT_LIMIT = 2000;
export const ANNOUNCEMENT_TITLE_LIMIT = 120;
export const ANNOUNCEMENT_BODY_LIMIT = 2000;

const api = getInternalApiClient();

function portal(wsId: string) {
  return `/api/v1/workspaces/${encodePathSegment(wsId)}/parent-portal`;
}

function base(wsId: string) {
  return `${portal(wsId)}/families`;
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
    canViewPosts?: boolean;
    canViewAttendance?: boolean;
    canComment?: boolean;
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
    canViewPosts: result.canViewPosts ?? true,
    canViewAttendance: result.canViewAttendance ?? true,
    canComment: result.canComment ?? false,
  };
}

export function previewParentPortalReportRecords(
  wsId: string,
  verificationId: string,
  reportId: string
) {
  return api.json<ParentPortalReportRecords>(
    `${base(wsId)}/${encodePathSegment(verificationId)}/reports/${encodePathSegment(reportId)}`,
    { cache: 'no-store' }
  );
}

/** Saves a comment on one test or mark for staff; a blank one clears it. */
export function saveParentPortalComment(
  wsId: string,
  verificationId: string,
  comment: { kind: 'attempt' | 'metric'; id: string; comment: string }
) {
  return post<{ comment: string | null }>(
    `${base(wsId)}/${encodePathSegment(verificationId)}/comments`,
    comment
  );
}

/**
 * Shares the saved comment on one test or mark with this parent only, or stops
 * sharing it when `comment` is null.
 */
export function shareParentPortalComment(
  wsId: string,
  verificationId: string,
  {
    comment,
    ...source
  }: { kind: 'attempt' | 'metric'; id: string; comment: string | null }
) {
  return post<{ comment: string | null }>(
    `${base(wsId)}/${encodePathSegment(verificationId)}/comments`,
    comment === null
      ? { ...source, action: 'stop_sharing' }
      : { ...source, action: 'share', comment }
  );
}

export function previewParentPortalInvoice(
  wsId: string,
  verificationId: string,
  invoiceId: string
) {
  return api.json<ParentPortalInvoicePreview>(
    `${base(wsId)}/${encodePathSegment(verificationId)}/invoices/${encodePathSegment(invoiceId)}`,
    { cache: 'no-store' }
  );
}

export function listParentPortalAnnouncements(wsId: string) {
  return api.json<{
    /** Verified guardian accounts a new message would reach now. */
    recipients: number;
    announcements: ParentPortalAnnouncement[];
  }>(`${portal(wsId)}/announcements`, { cache: 'no-store' });
}

/** Repeating a request with the same `requestId` sends the message once. */
export function sendParentPortalAnnouncement(
  wsId: string,
  message: { requestId: string; title: string; body: string }
) {
  return post<{ id: string; recipients: number }>(
    `${portal(wsId)}/announcements`,
    message
  );
}

export function withdrawParentPortalAnnouncement(
  wsId: string,
  announcementId: string
) {
  return post<{ withdrawn: true }>(
    `${portal(wsId)}/announcements/${encodePathSegment(announcementId)}/withdraw`,
    {}
  );
}

/** Publishes exactly the items staff selected, bound to the digests they saw. */
export async function publishParentPortalItems(
  wsId: string,
  verificationId: string,
  items: (Pick<ParentPortalPreviewItem, 'kind' | 'source_id' | 'digest'> & {
    recordsDigest?: string | undefined;
    detailsDigest?: string | undefined;
  })[]
) {
  const result = await post<{ published: number }>(
    `${base(wsId)}/${encodePathSegment(verificationId)}/publish`,
    {
      items: items.map((item) => ({
        kind: item.kind,
        id: item.source_id,
        digest: item.digest,
        ...(item.recordsDigest ? { recordsDigest: item.recordsDigest } : {}),
        ...(item.detailsDigest ? { detailsDigest: item.detailsDigest } : {}),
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

/** The staff member is a guardian here, so a colleague has to do this. */
export function isOwnFamilyError(error: unknown) {
  return errorInfo(error).code === 'own_family';
}

/** The verified family or release is no longer active (404). */
export function isNotFoundError(error: unknown) {
  return errorInfo(error).status === 404;
}

/** The workspace already sent as many messages as one day allows. */
export function isDailyLimitError(error: unknown) {
  return errorInfo(error).code === 'daily_limit';
}

/** No verified guardian account can receive a message now. */
export function isNoRecipientsError(error: unknown) {
  return errorInfo(error).code === 'no_recipients';
}
