import {
  encodePathSegment,
  getInternalApiClient,
} from '@tuturuuu/internal-api/client';
import type {
  ParentPortalItemKind,
  ParentPortalPreviewItem,
  ParentPortalRecords,
  ParentPortalInvoiceDetails,
} from './api';

/** The address of the families whose student is in no listed class. */
export const NO_CLASS = 'none';
/** Most families and releases the server takes in one request. */
const FAMILIES_PER_REQUEST = 25;
const RELEASES_PER_REQUEST = 100;

export type PortalClass = {
  id: string;
  name: string;
  /** False while the course is hidden, so its reports and marks are too. */
  published: boolean;
  students: number;
  linked: number;
};

export type ClassItem = ParentPortalPreviewItem & {
  /** The month it belongs to, as YYYY-MM. */
  month: string | null;
  expectedVersion?: string | null;
  attachment?: ParentPortalRecords | ParentPortalInvoiceDetails | null;
  attachmentDigest?: string | null;
  homework: boolean;
  /** The parent has read the notification about it. */
  seen: boolean;
};

/** One student with one parent, or with none yet. */
export type ClassFamily = {
  contactId: string;
  childName: string | null;
  linkId: string | null;
  parentId: string | null;
  parentName: string | null;
  /** Null until staff verify the parent. */
  verificationId: string | null;
  revoked: boolean;
  eligible: boolean;
  /** Null when staff cannot see every kind it counts. */
  learningUsed: number | null;
  invoicesUsed: number | null;
  items: ClassItem[];
  /** Reports nobody has approved yet. */
  pending: { id: string; title: string; month: string | null }[];
};

export type ClassFamilies = {
  families: ClassFamily[];
  /** Most results, and most invoices, one family can read back. */
  listLimit: number;
  canViewInvoices: boolean;
  canViewReports: boolean;
  canViewScores: boolean;
  canViewPosts: boolean;
  canViewAttendance: boolean;
  canComment: boolean;
};

export type SendResult =
  | {
      verificationId: string;
      published: number;
      added: { releaseId: string; version: string }[];
    }
  | { verificationId: string; error: string };

const api = getInternalApiClient();

const portal = (wsId: string) =>
  `/api/v1/workspaces/${encodePathSegment(wsId)}/parent-portal`;

const post = <T>(path: string, body: unknown) =>
  api.json<T>(path, {
    body: JSON.stringify(body),
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  });

// The overview reads every class. A few at a time leaves the connection and
// the database free for everything else.
const MAX_CLASS_READS = 4;
let reading = 0;
const queue: (() => void)[] = [];

async function inTurn<T>(run: () => Promise<T>) {
  if (reading >= MAX_CLASS_READS) {
    await new Promise<void>((resolve) => queue.push(resolve));
  } else {
    reading += 1;
  }
  try {
    return await run();
  } finally {
    const next = queue.shift();
    if (next) next();
    else reading -= 1;
  }
}

export function listPortalClasses(wsId: string) {
  return api.json<{ classes: PortalClass[]; unclassed: number }>(
    `${portal(wsId)}/classes`,
    { cache: 'no-store' }
  );
}

export function readPortalClass(wsId: string, classId: string) {
  return inTurn(() =>
    api.json<ClassFamilies>(
      `${portal(wsId)}/classes/${encodePathSegment(classId)}`,
      { cache: 'no-store' }
    )
  );
}

const parts = <T>(all: T[], size: number) =>
  Array.from({ length: Math.ceil(all.length / size) }, (_, index) =>
    all.slice(index * size, (index + 1) * size)
  );

/**
 * Publishes each family's items and answers for every family. Sending again is
 * safe: what a parent already has is left as it is. When a request fails
 * without an answer its families may still have been sent, so they come back
 * as `unknown`.
 */
export async function publishToFamilies(
  wsId: string,
  families: {
    verificationId: string;
    items: {
      kind: ParentPortalItemKind;
      source_id: string;
      digest: string;
      expectedVersion?: string | null;
      attachmentDigest?: string | null;
    }[];
  }[],
  details: boolean,
  onProgress: (done: number) => void
) {
  const results: SendResult[] = [];
  for (const batch of parts(families, FAMILIES_PER_REQUEST)) {
    try {
      const answer = await post<{ results: SendResult[] }>(
        `${portal(wsId)}/publish`,
        {
          details,
          families: batch.map(({ items, verificationId }) => ({
            verificationId,
            items: items.map((item) => ({
              kind: item.kind,
              id: item.source_id,
              digest: item.digest,
              expectedVersion: item.expectedVersion ?? null,
              ...(details && item.attachmentDigest
                ? { attachmentDigest: item.attachmentDigest }
                : {}),
            })),
          })),
        }
      );
      results.push(...answer.results);
    } catch (error) {
      const { code } = error as { code?: unknown };
      results.push(
        ...batch.map(({ verificationId }) => ({
          verificationId,
          error: typeof code === 'string' ? code : 'unknown',
        }))
      );
    }
    onProgress(results.length);
  }
  return results;
}

/** Withdraws the given items and returns how many could not be withdrawn. */
export async function withdrawReleases(
  wsId: string,
  releases: { verificationId: string; releaseId: string; version: string }[]
) {
  let failed = 0;
  for (const batch of parts(releases, RELEASES_PER_REQUEST)) {
    try {
      failed += (
        await post<{ failed: number }>(`${portal(wsId)}/withdraw`, {
          releases: batch,
        })
      ).failed;
    } catch {
      failed += batch.length;
    }
  }
  return failed;
}
