import {
  hasTutoringLearnerPreferences,
  parseTutoringLearnerPreferencesInput,
  type TutoringLearnerPreferencesResponse,
} from '@tuturuuu/internal-api/tutoring-learner-preferences';
import {
  getTutoringCampusChoices,
  readTutoringPolicyConfigRows,
  TUTORING_POLICY_CONFIG_ID,
} from '@tuturuuu/internal-api/tutoring-policy';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  isMissingLearnerPreferencesTable,
  readTutoringLearnerPreferences,
} from '@/lib/tutoring/learner-preferences';
import {
  createTutoringRequestClient,
  resolveTutoringRouteAccess,
} from '@/lib/tutoring/route-access';

interface Params {
  params: Promise<{ wsId: string; userId: string }>;
}

const TABLE = 'workspace_tutoring_learner_preferences';
const UserIdSchema = z.string().uuid();
const NO_STORE = { 'Cache-Control': 'private, no-store' };

type Access = Awaited<ReturnType<typeof resolveTutoringRouteAccess>>;

/**
 * Shared checks after the ENABLE_TUTORING gate: the actor holds `permission`
 * and the learner belongs to the workspace. Returns a response on failure.
 */
async function authorize(
  access: Access,
  userId: string,
  permission: 'view_user_groups' | 'update_user_groups_scores'
) {
  if (!access.permissions)
    return {
      response: NextResponse.json({ message: 'Not found' }, { status: 404 }),
    };
  if (access.permissions.withoutPermission(permission))
    return {
      response: NextResponse.json(
        { message: 'Insufficient permissions' },
        { status: 403 }
      ),
    };
  if (!UserIdSchema.safeParse(userId).success)
    return {
      response: NextResponse.json(
        { message: 'Learner not found' },
        { status: 404 }
      ),
    };

  const sbAdmin = await createAdminClient();
  const [learner, policyRows] = await Promise.all([
    sbAdmin
      .from('workspace_users')
      .select('id')
      .eq('ws_id', access.normalizedWsId)
      .eq('id', userId)
      .maybeSingle(),
    sbAdmin
      .from('workspace_configs')
      .select('id,value')
      .eq('ws_id', access.normalizedWsId)
      .like('id', `${TUTORING_POLICY_CONFIG_ID}%`),
  ]);
  if (learner.error || policyRows.error) {
    console.error('Failed to load tutoring learner preferences context', {
      error: learner.error ?? policyRows.error,
      wsId: access.normalizedWsId,
    });
    return {
      response: NextResponse.json(
        { message: 'Failed to load learner preferences' },
        { status: 500 }
      ),
    };
  }
  if (!learner.data)
    return {
      response: NextResponse.json(
        { message: 'Learner not found' },
        { status: 404 }
      ),
    };

  return {
    access: access as Access & {
      permissions: NonNullable<Access['permissions']>;
    },
    policy: readTutoringPolicyConfigRows(policyRows.data ?? []),
    sbAdmin,
    userId,
  };
}

async function readCurrent(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  userId: string
) {
  const read = await readTutoringLearnerPreferences(sbAdmin, wsId, [userId]);
  return { ...read, preferences: read.data.get(userId) };
}

export async function GET(request: Request, { params }: Params) {
  await connection();
  const { wsId, userId: learnerId } = await params;
  const context = await authorize(
    await resolveTutoringRouteAccess(request, wsId),
    learnerId,
    'view_user_groups'
  );
  if ('response' in context) return context.response;
  const { access, policy, sbAdmin, userId } = context;

  const current = await readCurrent(sbAdmin, access.normalizedWsId, userId);
  if (current.error) {
    console.error('Failed to load tutoring learner preferences', {
      error: current.error,
      wsId: access.normalizedWsId,
    });
    return NextResponse.json(
      { message: 'Failed to load learner preferences' },
      { status: 500 }
    );
  }
  const preferences = current.preferences ?? {
    campusLabel: null,
    availableWeekdays: [],
    skipAbsenceMakeUp: false,
    note: null,
  };
  const campusChoices = getTutoringCampusChoices(policy);
  if (
    preferences.campusLabel &&
    !campusChoices.includes(preferences.campusLabel)
  )
    campusChoices.push(preferences.campusLabel);

  const body: TutoringLearnerPreferencesResponse = {
    preferences,
    canEdit:
      current.available &&
      !access.permissions.withoutPermission('update_user_groups_scores'),
    campusChoices,
    available: current.available,
  };
  return NextResponse.json(body, { headers: NO_STORE });
}

export async function PUT(request: Request, { params }: Params) {
  const { wsId, userId: learnerId } = await params;
  const context = await authorize(
    await resolveTutoringRouteAccess(request, wsId),
    learnerId,
    'update_user_groups_scores'
  );
  if ('response' in context) return context.response;
  const { access, policy, sbAdmin, userId } = context;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON' }, { status: 400 });
  }

  const current = await readCurrent(sbAdmin, access.normalizedWsId, userId);
  if (!current.available)
    return NextResponse.json(
      {
        message: 'Learner preferences are not available yet',
        code: 'TUTORING_LEARNER_PREFERENCES_UNAVAILABLE',
      },
      { status: 503 }
    );
  if (current.error) {
    console.error('Failed to load tutoring learner preferences', {
      error: current.error,
      wsId: access.normalizedWsId,
    });
    return NextResponse.json(
      { message: 'Failed to save learner preferences' },
      { status: 500 }
    );
  }

  const parsed = parseTutoringLearnerPreferencesInput(
    body,
    policy,
    current.preferences?.campusLabel ?? null
  );
  if (!parsed.ok)
    return NextResponse.json(
      {
        message:
          parsed.error === 'unknown_campus'
            ? 'Campus is not in the workspace campus list'
            : 'Invalid learner preferences',
        code:
          parsed.error === 'unknown_campus'
            ? 'TUTORING_UNKNOWN_CAMPUS'
            : 'TUTORING_INVALID_LEARNER_PREFERENCES',
      },
      { status: 400 }
    );

  const actor =
    access.user ??
    (
      await resolveAuthenticatedSessionUser(
        await createTutoringRequestClient(request, access.user)
      )
    ).user;
  if (!actor)
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });

  const value = parsed.value;
  const table = sbAdmin.schema('private').from(TABLE);
  // A learner back on every default needs no row.
  const { error } = hasTutoringLearnerPreferences(value)
    ? await table.upsert(
        {
          ws_id: access.normalizedWsId,
          user_id: userId,
          campus_label: value.campusLabel,
          available_weekdays: value.availableWeekdays,
          skip_absence_make_up: value.skipAbsenceMakeUp,
          note: value.note,
          updated_by: actor.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'ws_id,user_id' }
      )
    : await table
        .delete()
        .eq('ws_id', access.normalizedWsId)
        .eq('user_id', userId);
  if (error) {
    if (isMissingLearnerPreferencesTable(error))
      return NextResponse.json(
        {
          message: 'Learner preferences are not available yet',
          code: 'TUTORING_LEARNER_PREFERENCES_UNAVAILABLE',
        },
        { status: 503 }
      );
    console.error('Failed to save tutoring learner preferences', {
      error,
      wsId: access.normalizedWsId,
    });
    return NextResponse.json(
      { message: 'Failed to save learner preferences' },
      { status: 500 }
    );
  }
  return NextResponse.json({ preferences: value });
}
