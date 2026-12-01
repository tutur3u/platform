import { MIRA_WORKSPACE_TERMS_VERSION } from '@tuturuuu/internal-api/workspace-configs';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import { CURRENT_USER_APP_SESSION_AUTH } from '@/legacy-api-routes/v1/users/me/session-auth';
import { resolveSessionAuthContext } from '@/lib/api-auth';
import { resolveWorkspaceRouteAccess } from '@/lib/workspace-route-access';

/**
 * The Meet Mira 18+ declaration and workspace terms acceptance.
 *
 * Workspace settings managers and verified Tuturuuu staff may read it. The
 * workspace owner, a current workspace admin, or verified staff may record
 * it, always as themselves: the server stores the authenticated caller and
 * the server time, and every caller must send an explicit confirmation. An
 * acceptance counts only while its recorder is still the owner, a current
 * member who is an admin, or staff. Every change is written to an
 * append-only audit table and logged.
 */
interface Params {
  params: Promise<{ wsId: string }>;
}

const TABLE = 'workspace_mira_audience_attestations';
const AUDIT_TABLE = 'workspace_mira_audience_audit';
/** PostgREST and Postgres codes for a table its migration has not created. */
const isMissingRelation = (error: { code?: string }) =>
  error.code === 'PGRST205' || error.code === '42P01';
const body = z.discriminatedUnion('attested', [
  z
    .object({
      attested: z.literal(true),
      termsVersion: z.literal(MIRA_WORKSPACE_TERMS_VERSION),
      /** The caller confirmed the declaration themselves, in their name. */
      confirmedByCaller: z.literal(true).optional(),
    })
    .strict(),
  z.object({ attested: z.literal(false) }).strict(),
]);

type AdminClient = TypedSupabaseClient;
type Role = 'owner' | 'admin' | 'staff';

async function isStaff(db: AdminClient, userId: string) {
  const { data, error } = await db.auth.admin.getUserById(userId);
  return (
    !error &&
    data.user?.id === userId &&
    isVerifiedTuturuuuStaffSession(data.user)
  );
}

/**
 * A current member with the admin permission. Default workspace permissions
 * alone never make an account that left the workspace an admin here.
 */
async function isAdmin(db: AdminClient, wsId: string, userId: string) {
  const member = await db
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', wsId)
    .eq('user_id', userId)
    .maybeSingle();
  if (member.error) throw new Error('Mira workspace membership lookup failed');
  if (!member.data) return false;
  const { data, error } = await db.rpc('has_workspace_permission', {
    p_ws_id: wsId,
    p_user_id: userId,
    p_permission: 'admin',
  });
  if (error) throw new Error('Mira workspace role lookup failed');
  return data === true;
}

/**
 * Members who manage settings, or verified staff for any existing
 * workspace. Everyone else gets the member route's uniform refusal.
 */
async function access(req: Request, params: Params['params']) {
  const { wsId } = await params;
  const member = await resolveWorkspaceRouteAccess(req, wsId, [
    'manage_workspace_settings',
  ]);
  if (member.ok)
    return {
      ok: true as const,
      user: member.user,
      wsId: member.permissions.wsId,
    };
  if (!z.uuid().safeParse(wsId).success) return member;
  const session = await resolveSessionAuthContext(req, {
    allowAppSessionAuth: CURRENT_USER_APP_SESSION_AUTH,
  });
  if (!session.ok || !session.user?.id) return member;
  try {
    const db = await createAdminClient({ noCookie: true });
    if (!(await isStaff(db, session.user.id))) return member;
    if ((await readOwner(db, wsId)) === null) return member;
  } catch {
    return member;
  }
  return { ok: true as const, user: session.user, wsId };
}

async function readOwner(db: AdminClient, wsId: string) {
  const { data, error } = await db
    .from('workspaces')
    .select('creator_id, deleted')
    .eq('id', wsId)
    .maybeSingle();
  if (error) throw new Error('Mira workspace owner lookup failed');
  return data?.deleted !== true ? (data?.creator_id ?? null) : null;
}

/** The caller's role for this setting, or null when they cannot change it. */
async function roleOf(
  db: AdminClient,
  wsId: string,
  ownerId: string | null,
  userId: string | undefined
): Promise<Role | null> {
  if (!userId || !ownerId) return null;
  if (userId === ownerId) return 'owner';
  if (await isAdmin(db, wsId, userId)) return 'admin';
  return (await isStaff(db, userId)) ? 'staff' : null;
}

async function current(db: AdminClient, wsId: string) {
  const [attestation, ownerId] = await Promise.all([
    db
      .schema('private')
      .from(TABLE)
      .select('audience, attested_by, attested_at, terms_version')
      .eq('ws_id', wsId)
      .maybeSingle(),
    readOwner(db, wsId),
  ]);
  if (attestation.error) throw new Error('Mira audience setting lookup failed');
  const row = attestation.data;
  const recorder = row?.attested_by
    ? await roleOf(db, wsId, ownerId, row.attested_by).catch(() => null)
    : null;
  return { ownerId, row: recorder ? row : null, recorder };
}

/**
 * `canEdit` tells settings managers whether they may record or withdraw the
 * acceptance, so the UI never offers a write that the PUT handler refuses.
 */
function view(
  { row, recorder }: Awaited<ReturnType<typeof current>>,
  userId: string | undefined,
  role: Role | null
) {
  const attested =
    row?.audience === 'adults-only' &&
    row.terms_version === MIRA_WORKSPACE_TERMS_VERSION;
  return {
    attested,
    attestedAt: attested ? row!.attested_at : null,
    attestedByCurrentUser: attested && row!.attested_by === userId,
    attestedByRole: attested ? recorder : null,
    canEdit: role !== null,
    editRole: role,
  };
}

export async function GET(req: Request, { params }: Params) {
  await connection();
  const result = await access(req, params);
  if (!result.ok) return result.response;
  try {
    const db = await createAdminClient({ noCookie: true });
    const state = await current(db, result.wsId);
    const role = await roleOf(db, result.wsId, state.ownerId, result.user?.id);
    return NextResponse.json(view(state, result.user?.id, role));
  } catch (error) {
    console.error('Failed to read Mira audience attestation', error);
    return NextResponse.json(
      { message: 'Mira audience setting is unavailable' },
      { status: 500 }
    );
  }
}

export async function PUT(req: Request, { params }: Params) {
  const result = await access(req, params);
  if (!result.ok) return result.response;
  const userId = result.user?.id;
  if (!userId)
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  const { wsId } = result;
  try {
    const db = await createAdminClient({ noCookie: true });
    const ownerId = await readOwner(db, wsId);
    const role = await roleOf(db, wsId, ownerId, userId);
    if (!role)
      return NextResponse.json(
        { message: 'Workspace owner or admin permission required' },
        { status: 403 }
      );
    const parsed = body.safeParse(await req.json().catch(() => null));
    if (!parsed.success)
      return NextResponse.json({ message: 'Invalid request' }, { status: 400 });
    // Every caller, the owner included, confirms the declaration explicitly
    // as themselves.
    if (parsed.data.attested && parsed.data.confirmedByCaller !== true)
      return NextResponse.json(
        { message: 'Confirm the declaration yourself' },
        { status: 400 }
      );
    // The audit line names whose acceptance a change replaces or removes.
    // Read the stored recorder directly: one who lost their role still
    // appears in the audit line, with no role.
    const previous = await db
      .schema('private')
      .from(TABLE)
      .select('attested_by')
      .eq('ws_id', wsId)
      .maybeSingle()
      .then(({ data, error }) => {
        // An unknown previous recorder would make the audit row wrong.
        if (error)
          throw new Error('Mira audience previous recorder lookup failed');
        return data?.attested_by ?? null;
      });
    const previousRole = previous
      ? await roleOf(db, wsId, ownerId, previous).catch(() => null)
      : null;
    // The durable audit row is written before the change; a failed audit
    // write refuses the change. Before its migration is applied the table is
    // missing, and the console line below remains the record.
    const audit = await db
      .schema('private')
      .from(AUDIT_TABLE)
      .insert({
        ws_id: wsId,
        actor_id: userId,
        actor_role: role,
        attested: parsed.data.attested,
        terms_version: parsed.data.attested ? parsed.data.termsVersion : null,
        previous_actor_id: previous,
        previous_role: previousRole,
      });
    if (audit.error && !isMissingRelation(audit.error))
      throw new Error('Mira audience audit write failed');
    // Also seen briefly while the schema cache reloads after the migration.
    if (audit.error)
      console.warn('Mira audience audit table unavailable', audit.error.code);
    const { error } = parsed.data.attested
      ? await db.schema('private').from(TABLE).upsert(
          {
            ws_id: wsId,
            audience: 'adults-only',
            terms_version: parsed.data.termsVersion,
            attested_by: userId,
            // Re-attesting records the current caller and a fresh time.
            attested_at: new Date().toISOString(),
          },
          { onConflict: 'ws_id' }
        )
      : await db.schema('private').from(TABLE).delete().eq('ws_id', wsId);
    if (error) throw new Error('Mira audience setting write failed');
    console.info(
      JSON.stringify({
        event: 'meet.mira.workspace_acceptance',
        wsId,
        actorId: userId,
        role,
        attested: parsed.data.attested,
        termsVersion: parsed.data.attested ? parsed.data.termsVersion : null,
        previousActorId: previous,
        previousRole,
      })
    );
    return NextResponse.json(view(await current(db, wsId), userId, role));
  } catch (error) {
    console.error('Failed to update Mira audience attestation', error);
    return NextResponse.json(
      { message: 'Mira audience setting could not be saved' },
      { status: 500 }
    );
  }
}
