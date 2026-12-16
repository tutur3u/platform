import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { buildPostgrestIlikeOrFilter } from '@tuturuuu/utils/postgrest-filter';
import type { NovaCatalogActor } from '@/lib/challenge-catalog-access';
import { firstParam, isPastLastRow, parseListPage } from '@/lib/list-query';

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

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;

export function managedChallengeIds(
  actor: Extract<
    NovaCatalogActor,
    { kind: 'global-manager' | 'assigned-manager' }
  >
): ManagedChallengeIds {
  return actor.kind === 'global-manager' ? null : [...actor.challengeIds];
}

/**
 * The query a URL asks for. A repeated parameter uses its first value, and a
 * `challengeId` that is not a UUID, such as the filter's `all`, means every
 * managed challenge.
 */
export function parseProblemQuery(params: ProblemSearchParams): ProblemQuery {
  const challengeId = firstParam(params.challengeId);

  return {
    q: firstParam(params.q),
    ...parseListPage(params),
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
  if (isPastLastRow(error)) return { problems: [], count: 0 };
  if (error) throw error;

  return { problems: data ?? [], count: count ?? 0 };
}
