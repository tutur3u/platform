import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { buildPostgrestIlikeOrFilter } from '@tuturuuu/utils/postgrest-filter';
import type { NovaCatalogActor } from '@/lib/challenge-catalog-access';

export type ProblemSearchParams = Partial<
  Record<'q' | 'page' | 'pageSize' | 'challengeId', string | string[]>
>;

export interface ProblemQuery {
  q?: string;
  page: number;
  pageSize: number;
  challengeId?: string;
}

/** Managers limited to their challenges, or `null` for every challenge. */
type ManagedChallengeIds = readonly string[] | null;

const MAX_PAGE = 100_000;
const MAX_PAGE_SIZE = 100;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;
/** PostgREST: the requested offset is past the last row. */
const RANGE_NOT_SATISFIABLE = 'PGRST103';

export function managedChallengeIds(
  actor: Extract<
    NovaCatalogActor,
    { kind: 'global-manager' | 'assigned-manager' }
  >
): ManagedChallengeIds {
  return actor.kind === 'global-manager' ? null : [...actor.challengeIds];
}

function positiveInteger(
  value: string | undefined,
  fallback: number,
  max: number
) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? Math.min(parsed, max)
    : fallback;
}

/**
 * The query a URL asks for. A repeated parameter uses its first value, and a
 * `challengeId` that is not a UUID, such as the filter's `all`, means every
 * managed challenge.
 */
export function parseProblemQuery(params: ProblemSearchParams): ProblemQuery {
  const first = (value?: string | string[]) =>
    Array.isArray(value) ? value[0] : value;
  const challengeId = first(params.challengeId);

  return {
    q: first(params.q),
    page: positiveInteger(first(params.page), 1, MAX_PAGE),
    pageSize: positiveInteger(first(params.pageSize), 10, MAX_PAGE_SIZE),
    challengeId:
      challengeId && UUID.test(challengeId)
        ? challengeId.toLowerCase()
        : undefined,
  };
}

/** The challenges the filter offers: the ones the manager can manage. */
export async function getManagedChallenges(
  sbAdmin: TypedSupabaseClient,
  challengeIds: ManagedChallengeIds
) {
  if (challengeIds?.length === 0) return [];

  let query = sbAdmin
    .schema('private')
    .from('nova_challenges')
    .select('id, title');
  if (challengeIds) query = query.in('id', challengeIds);

  const { data, error } = await query.order('title');
  if (error) throw error;
  return data ?? [];
}

/**
 * One page of the problems in the manager's challenges. A failed read throws
 * to the error boundary: repeating it inside the request would hold the page
 * open and multiply database calls.
 */
export async function getManagedProblems(
  sbAdmin: TypedSupabaseClient,
  challengeIds: ManagedChallengeIds,
  { q, page, pageSize, challengeId }: ProblemQuery
) {
  if (
    challengeIds &&
    (challengeIds.length === 0 ||
      (challengeId && !challengeIds.includes(challengeId)))
  )
    return { problems: [], count: 0 };

  let query = sbAdmin
    .schema('private')
    .from('nova_problems')
    .select(
      `*,
    test_cases:nova_problem_test_cases(*),
    challenge:nova_challenges(id, title)
    `,
      { count: 'exact' }
    );
  if (challengeId) query = query.eq('challenge_id', challengeId);
  else if (challengeIds) query = query.in('challenge_id', challengeIds);
  if (q)
    query = query.or(buildPostgrestIlikeOrFilter(['title', 'description'], q));

  const start = (page - 1) * pageSize;
  const { data, error, count } = await query
    .order('title', { ascending: false })
    .range(start, start + pageSize - 1);
  if (error?.code === RANGE_NOT_SATISFIABLE) return { problems: [], count: 0 };
  if (error) throw error;

  return { problems: data ?? [], count: count ?? 0 };
}
