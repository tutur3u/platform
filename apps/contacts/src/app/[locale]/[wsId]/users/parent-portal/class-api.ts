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
const ITEMS_PER_FAMILY = 100;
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
  /** The day of a daily report, as YYYY-MM-DD. */
  day: string | null;
  /** Approved before the center began sharing reports; staff choose it. */
  older: boolean;
  homework: boolean;
  /** The parent has read the notification about it. */
  seen: boolean;
};

export type BlockedReport = {
  kind: 'report' | 'daily';
  id: string;
  title: string | null;
  month: string | null;
  day: string | null;
  reason: 'pending' | 'rejected' | 'generating' | 'unfinished' | 'not_ticked';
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
  /** Reports that cannot be sent, each with the reason. */
  pending: BlockedReport[];
};

export type ClassFamilies = {
  families: ClassFamily[];
  /** Most results, and most invoices, one family can read back. */
  listLimit: number;
  canViewDaily: boolean;
  canViewInvoices: boolean;
  canViewReports: boolean;
  canViewScores: boolean;
  canViewPosts: boolean;
  canViewAttendance: boolean;
  canComment: boolean;
};

export type SendResult = {
  verificationId: string;
  published: number;
  added: { releaseId: string; version: string }[];
  /** Why some or all of the items were refused. */
  error?: string;
};
/** A request shares every item of a family or refuses them all. */
type SendAnswer = Pick<SendResult, 'verificationId'> & Partial<SendResult>;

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
 * Publishes each family's items and answers for every family, a hundred items
 * of one family at a time. Sending again is safe: what a parent already has is
 * left as it is. When a request fails without an answer its families may still
 * have been sent, so they come back as `unknown`.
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
  const answers = new Map<string, SendResult>();
  const add = (results: SendAnswer[]) => {
    for (const result of results) {
      const before = answers.get(result.verificationId);
      // What one round shared stays shared, even when another is refused.
      const error = before?.error ?? result.error;
      answers.set(result.verificationId, {
        verificationId: result.verificationId,
        published: (before?.published ?? 0) + (result.published ?? 0),
        added: [...(before?.added ?? []), ...(result.added ?? [])],
        ...(error ? { error } : {}),
      });
    }
  };
  // One request names a family once, so the rest of a long list follows later.
  const most = Math.max(0, ...families.map(({ items }) => items.length));
  const rounds = Array.from(
    { length: Math.ceil(most / ITEMS_PER_FAMILY) },
    (_, round) =>
      families
        .map((family) => ({
          ...family,
          items: family.items.slice(
            round * ITEMS_PER_FAMILY,
            (round + 1) * ITEMS_PER_FAMILY
          ),
        }))
        .filter(({ items }) => items.length > 0)
  );
  for (const batch of rounds.flatMap((round) =>
    parts(round, FAMILIES_PER_REQUEST)
  )) {
    try {
      const answer = await post<{ results: SendAnswer[] }>(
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
      add(answer.results);
    } catch (error) {
      const { code } = error as { code?: unknown };
      add(
        batch.map(({ verificationId }) => ({
          verificationId,
          error: typeof code === 'string' ? code : 'unknown',
        }))
      );
    }
    onProgress(answers.size);
  }
  return [...answers.values()];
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
