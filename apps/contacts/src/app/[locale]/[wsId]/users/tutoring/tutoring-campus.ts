import {
  listTutoringSessions,
  type TutoringSessionRecord,
} from '@tuturuuu/internal-api';
import type { ListTutoringSessionsParams } from '@tuturuuu/internal-api/tutoring';
import {
  getTutoringLearnerPreferences,
  resolveTutoringSessionCampus,
} from '@tuturuuu/internal-api/tutoring-learner-preferences';
import {
  getTutoringCampus,
  getTutoringCampusChoices,
  type TutoringPolicy,
} from '@tuturuuu/internal-api/tutoring-policy';

import type { CampusConfirmations } from './tutoring-campus-cache';

type CampusCache = ReturnType<CampusConfirmations['forSchedule']>;
const PAGE_SIZE = 100;
const PAGE_BATCH_SIZE = 3;
const LEARNER_BATCH_SIZE = 12;

// Web also returns null when its display-only lookup fails. Only an explicit
// unset preference permits class fallback for a filtered schedule.
async function confirmLearnerCampuses(
  wsId: string,
  rows: TutoringSessionRecord[],
  signal: AbortSignal,
  cache?: CampusCache
) {
  const pending = new Set<string>();
  for (const row of rows) {
    if (row.learner_campus?.trim()) continue;
    if (!row.student_user_id) throw new Error('Missing tutoring learner');
    pending.add(row.student_user_id);
  }

  const confirmed = new Map<string, string | null>();
  const ids: string[] = [];
  for (const id of pending) {
    const label = cache?.read(id);
    if (label === undefined) ids.push(id);
    else confirmed.set(id, label);
  }
  for (let start = 0; start < ids.length; start += LEARNER_BATCH_SIZE) {
    signal.throwIfAborted();
    await Promise.all(
      ids.slice(start, start + LEARNER_BATCH_SIZE).map(async (id) => {
        const result = await getTutoringLearnerPreferences(wsId, id, {
          signal,
          maxRetries: 0,
        });
        const label = result.preferences?.campusLabel;
        if (
          result.available !== true ||
          !(label === null || (typeof label === 'string' && label.trim()))
        ) {
          throw new Error('Incomplete tutoring learner campus');
        }
        signal.throwIfAborted();
        cache?.remember(id, label);
        confirmed.set(id, label);
      })
    );
  }
  signal.throwIfAborted();
  return rows.map((row) => {
    const label = confirmed.get(row.student_user_id);
    return label === undefined ? row : { ...row, learner_campus: label };
  });
}

/** Preserve the authenticated schedule's server tie order. */
export async function loadCampusSchedule(
  wsId: string,
  query: ListTutoringSessionsParams,
  signal: AbortSignal,
  cache?: CampusCache
) {
  const read = (page: number) =>
    listTutoringSessions(
      wsId,
      { ...query, page, pageSize: PAGE_SIZE },
      { signal }
    );
  signal.throwIfAborted();
  const first = await read(1);
  const { count, totalPages } = first;
  const rows = new Map<string, TutoringSessionRecord>();
  function append(result: typeof first) {
    signal.throwIfAborted();
    if (
      !Number.isSafeInteger(count) ||
      count < 0 ||
      totalPages !== Math.max(1, Math.ceil(count / PAGE_SIZE)) ||
      result.count !== count ||
      result.totalPages !== totalPages ||
      result.pageSize !== PAGE_SIZE ||
      result.page !== Math.floor(rows.size / PAGE_SIZE) + 1 ||
      result.data.length !== Math.min(PAGE_SIZE, count - rows.size)
    ) {
      throw new Error('Incomplete tutoring schedule');
    }
    for (const row of result.data) {
      if (!row.id || rows.has(row.id))
        throw new Error('Inconsistent tutoring schedule');
      rows.set(row.id, row);
    }
  }
  append(first);
  for (let start = 2; start <= totalPages; start += PAGE_BATCH_SIZE) {
    signal.throwIfAborted();
    const length = Math.min(PAGE_BATCH_SIZE, totalPages - start + 1);
    const pages = await Promise.all(
      Array.from({ length }, (_, offset) => read(start + offset))
    );
    for (const page of pages) append(page);
  }
  const data = await confirmLearnerCampuses(
    wsId,
    [...rows.values()],
    signal,
    cache
  );
  return { ...first, data };
}

function sessionCampus(policy: TutoringPolicy, row: TutoringSessionRecord) {
  return resolveTutoringSessionCampus(
    policy,
    row.group_id,
    row.group?.name,
    row.learner_campus
  );
}

export function campusSchedulePage(
  rows: TutoringSessionRecord[],
  policy: TutoringPolicy,
  campus: string,
  page: number,
  pageSize: number
) {
  const matches = rows.filter((row) => sessionCampus(policy, row) === campus);
  const totalPages = Math.max(1, Math.ceil(matches.length / pageSize));
  const current = Math.min(Math.max(1, page), totalPages);
  const start = (current - 1) * pageSize;
  return {
    data: matches.slice(start, start + pageSize),
    count: matches.length,
    page: current,
    pageSize,
    totalPages,
  };
}

export function scheduleCampuses(
  policy: TutoringPolicy,
  groups: readonly { id: string; name?: string | null }[],
  rows: TutoringSessionRecord[],
  selected: string
) {
  const labels = new Set(getTutoringCampusChoices(policy));
  for (const group of groups) {
    const label = getTutoringCampus(policy, group.id, group.name);
    if (label) labels.add(label);
  }
  for (const row of rows) {
    const label = sessionCampus(policy, row);
    if (label) labels.add(label);
  }
  if (selected) labels.add(selected);
  return [...labels];
}
