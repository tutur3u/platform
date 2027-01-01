import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import {
  isFleetOwner,
  MASTERMIND_FLEET_SESSIONS,
} from '@/lib/mastermind/fleet/auth';
import {
  FLEET_NO_STORE,
  fleetError,
  fleetStore,
} from '@/lib/mastermind/fleet/http';
import { readFleetAnswers, readFleetState } from '@/lib/mastermind/fleet/store';
import {
  isPlainAsk,
  workspaceFleetView,
} from '@/lib/mastermind/fleet/workspace-view';

const HEADERS = { ...FLEET_NO_STORE, vary: 'Authorization, Cookie' };

/** The ID of a personal workspace this person created, or why not. */
async function ownPersonalWorkspace(
  supabase: TypedSupabaseClient,
  userId: string,
  given: string
): Promise<string | 'refused' | 'unavailable'> {
  // Names and the alias `personal` are refused: the client knows the ID.
  const wsId = z.guid().safeParse(given);
  if (!wsId.success) return 'refused';
  const { data, error } = await supabase
    .from('workspaces')
    .select('id,personal,creator_id,deleted')
    .eq('id', wsId.data)
    .maybeSingle();
  if (error) return 'unavailable';
  return data?.personal && !data.deleted && data.creator_id === userId
    ? data.id
    : 'refused';
}

/**
 * The fleet for its owner, in their own personal workspace. It has the session
 * rules of every fleet route, and reads only. A person who isn't the owner and
 * a workspace that isn't theirs get the same answer.
 */
export const GET = withSessionAuth<{ wsId: string }>(
  async (_request, { supabase, user }, { wsId }) => {
    if (!(await isFleetOwner(user))) return fleetError('forbidden', 403);
    const workspaceId = await ownPersonalWorkspace(supabase, user.id, wsId);
    if (workspaceId === 'refused') return fleetError('forbidden', 403);
    if (workspaceId === 'unavailable') return fleetError('unavailable', 503);

    const store = await fleetStore();
    if (!store) return fleetError('unavailable', 503);
    try {
      const stored = await readFleetState(store, { cached: true });
      if (!stored) return fleetError('not_published', 404);
      const answers = await readFleetAnswers(
        store,
        stored.state.decisions.filter(isPlainAsk).map(({ id }) => id)
      );
      return NextResponse.json(
        workspaceFleetView(workspaceId, stored, answers),
        { headers: HEADERS }
      );
    } catch {
      return fleetError('unavailable', 503);
    }
  },
  {
    rateLimit: { windowMs: 60_000, maxRequests: 60 },
    ...MASTERMIND_FLEET_SESSIONS,
  }
);
