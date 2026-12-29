import {
  encodePathSegment,
  getInternalApiClient,
} from '@tuturuuu/internal-api/client';

/** Most reports one request takes, which is one page of the reports list. */
export const REPORTS_PER_REQUEST = 100;

/** Why a report cannot reach any parent. */
export const APP_REASONS = [
  'pending',
  'rejected',
  'generating',
  'unfinished',
  'not_ticked',
  'too_old',
  'class_hidden',
  'no_parent',
  'not_verified',
  'ineligible',
] as const;

export type AppItem = {
  kind: 'report' | 'daily';
  id: string;
  contactId: string;
};

export type AppTarget = AppItem & {
  childName: string | null;
  digest: string | null;
  reason: (typeof APP_REASONS)[number] | null;
  families: {
    verificationId: string;
    parentName: string | null;
    state: 'new' | 'changed' | 'sent' | 'seen';
  }[];
};

export type AppSendResult = AppItem & {
  /** Parents this send reached. */
  sent: number;
  error: string | null;
};

const api = getInternalApiClient();

const post = <T>(wsId: string, action: 'status' | 'send', items: AppItem[]) =>
  api.json<T>(
    `/api/v1/workspaces/${encodePathSegment(wsId)}/parent-portal/reports/${action}`,
    {
      body: JSON.stringify({ items }),
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    }
  );

export const itemOf = ({ contactId, id, kind }: AppItem): AppItem => ({
  kind,
  id,
  contactId,
});

/** Runs one request for each hundred items, in turn. */
async function inParts<T, R>(items: T[], run: (part: T[]) => Promise<R[]>) {
  const all: R[] = [];
  for (let from = 0; from < items.length; from += REPORTS_PER_REQUEST) {
    all.push(...(await run(items.slice(from, from + REPORTS_PER_REQUEST))));
  }
  return all;
}

/** For each report, whether parents have it or why it cannot be sent. */
export const readAppTargets = (wsId: string, items: AppItem[]) =>
  inParts(items.map(itemOf), async (part) => {
    const answer = await post<{ items: AppTarget[] }>(wsId, 'status', part);
    return answer.items;
  });

/** Sends to every verified parent who does not have the report as it is. */
export const sendToApp = (
  wsId: string,
  items: (AppItem & { digest: string })[]
) =>
  inParts(
    items.map((item) => ({ ...itemOf(item), digest: item.digest })),
    async (part) => {
      const answer = await post<{ results: AppSendResult[] }>(
        wsId,
        'send',
        part
      );
      return answer.results;
    }
  );
