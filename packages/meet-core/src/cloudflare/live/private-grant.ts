import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { z } from 'zod';
import {
  MIRA_ACCOUNT_CONFIRMATION_KEY,
  miraConfirmedAt,
} from '../../features/live-assistant/account-confirmation';
import {
  meetWorkspaceFundsMira,
  miraAttestationFromRow,
  miraDemoAdmission,
  originalWorkspaceCreatorId,
} from '../../features/live-assistant/demo-admission';
import {
  isMiraPaidTier,
  isMiraPaidTierEnabled,
} from '../../features/live-assistant/mira-entitlement';
import { MiraTtlCache } from '../../features/live-assistant/mira-ttl-cache';
import { miraAcceptorEligible } from '../../features/live-assistant/workspace-acceptor';
import {
  MIRA_WORKSPACE_UNAVAILABLE,
  readMeetAiWorkspaceAcceptance,
} from '../../features/live-assistant/workspace-acceptance';
import { liveRoomCommand } from './room';
import type { SavedSession } from './session-state';
import { liveAuthUser, liveDatabase, type LiveEnvironment } from './storage';
import { liveWorkspaceAllowed } from './workspace-gate';
import { requireLiveWorkspaceKey, WORKSPACE_KEY_STOP } from './workspace-key';

const confirmations = new MiraTtlCache<number | null>();

/**
 * When the owner last confirmed Mira (0 for an undated marker), or null when
 * the account is not confirmed. A failed lookup throws, so it is never taken
 * for a withdrawal. Confirmed times are cached per isolate for up to a minute.
 */
export async function readLiveMiraConfirmedAt(
  env: LiveEnvironment,
  ownerId: string
) {
  return confirmations.read(
    ownerId,
    async () => {
      const actor = authResult.parse(await liveAuthUser(env, ownerId));
      return actor.id === ownerId
        ? miraConfirmedAt(actor.app_metadata?.[MIRA_ACCOUNT_CONFIRMATION_KEY])
        : null;
    },
    (value) => value !== null
  );
}

export async function requireCurrentPrivateGrant(
  env: LiveEnvironment,
  saved: Pick<SavedSession, 'claims' | 'identity' | 'workspaceKey'>
) {
  const result = await liveRoomCommand<{
    choice?: {
      choice: string;
      accountId: string;
      meetingId: string;
      version: string;
      revision: number;
    } | null;
  }>(env, saved.claims, saved.identity, { action: 'mira.private.read' });
  const choice = result.choice;
  if (
    saved.claims.mode !== 'personal' ||
    !choice ||
    choice.choice !== 'continue' ||
    choice.accountId !== saved.claims.ownerId ||
    choice.meetingId !== saved.claims.meetingId ||
    choice.version !== saved.claims.consentVersion ||
    choice.revision !== saved.claims.consentRevision
  )
    throw new Error('Private Mira choice is unavailable');

  if (env.MEET_UX_V2 === 'true' && saved.claims.app !== 'parley') {
    // A failed lookup refuses the grant with the same message as a missing
    // confirmation, so callers never see the raw auth error.
    const confirmedAt = await readLiveMiraConfirmedAt(
      env,
      saved.claims.ownerId
    ).catch(() => null);
    if (confirmedAt === null)
      throw new Error('Private Mira account confirmation is unavailable');
  }

  const workspaceId = saved.identity.workspaceId ?? '';
  if ((await readLiveWorkspaceAcceptance(env, workspaceId)) !== 'accepted')
    throw new Error(MIRA_WORKSPACE_UNAVAILABLE);
  if (saved.workspaceKey) {
    if (Date.now() >= saved.workspaceKey.expiresAt)
      throw new Error(WORKSPACE_KEY_STOP);
    await requireLiveWorkspaceKey(
      env,
      saved.claims.meetingId,
      workspaceId,
      saved.workspaceKey.keyRef
    );
  }
}

const authUser = z.object({
  id: z.uuid(),
  email: z.string().nullable().optional(),
  email_confirmed_at: z.string().nullable().optional(),
  app_metadata: z.record(z.string(), z.unknown()).optional(),
  identities: z
    .array(
      z.object({
        provider: z.string(),
        identity_data: z.record(z.string(), z.unknown()).optional(),
      })
    )
    .optional(),
});
const authResult = z.union([
  authUser,
  z.object({ user: authUser }).transform(({ user }) => user),
]);
const workspaceResult = z
  .array(
    z.object({
      id: z.uuid(),
      personal: z.boolean().nullable(),
      creator_id: z.uuid().nullable(),
      deleted: z.boolean().nullable(),
    })
  )
  .length(1);
const transferResult = z
  .array(z.object({ previous_creator_id: z.uuid().nullable() }))
  .max(1);
// Admitted non-members are eligible, so an absent membership is a valid row set.
const membershipResult = z.array(z.object({ type: z.string() })).max(1);
const attestationResult = z
  .array(
    z.object({
      ws_id: z.uuid(),
      audience: z.string(),
      attested_by: z.uuid().nullable(),
      attested_at: z.string(),
      terms_version: z.string().nullable(),
    })
  )
  .max(1);
const personalResult = z.array(z.object({ id: z.uuid() })).max(1);
/**
 * Worker adapter for `meetWorkspaceFundsMira`, the same rule the server
 * applies. A failed lookup funds nothing.
 */
async function readLiveWorkspaceFunding(
  env: LiveEnvironment,
  workspaceId: string,
  creatorId: string | null,
  actor: z.infer<typeof authUser>
) {
  const readTier = async () => {
    try {
      return z.string().parse(
        await liveDatabase<unknown>(env, 'rpc/_resolve_workspace_tier', {
          method: 'POST',
          body: { p_ws_id: workspaceId },
        })
      );
    } catch {
      return null;
    }
  };
  const readCreator = async () => {
    try {
      const transfers = await Promise.resolve(
        liveDatabase<unknown>(
          env,
          `workspace_ownership_transfers?ws_id=eq.${z.uuid().parse(workspaceId)}&select=previous_creator_id&order=created_at.asc&limit=1`
        )
      )
        .then((rows) => transferResult.parse(rows))
        .catch(() => undefined);
      const originalId = originalWorkspaceCreatorId(creatorId, transfers);
      if (!originalId) return null;
      if (originalId === actor.id) return actor;
      const user = authResult.parse(await liveAuthUser(env, originalId));
      return user.id === originalId ? user : null;
    } catch {
      return null;
    }
  };
  const [tier, creator] = await Promise.all([readTier(), readCreator()]);
  return meetWorkspaceFundsMira({
    workspaceId,
    tier,
    creator: creator ?? undefined,
  });
}

/** Hosting's paid-tier rule, read over the Worker's server-only REST client. */
export async function readLivePaidAccount(
  env: LiveEnvironment,
  ownerId: string
) {
  if (!isMiraPaidTierEnabled(env.MEET_PAID_TIER_HOSTING_ENABLED)) return false;
  const [personal] = personalResult.parse(
    await liveDatabase<unknown>(
      env,
      `workspaces?creator_id=eq.${ownerId}&personal=eq.true&or=(deleted.is.null,deleted.eq.false)&select=id&limit=1`
    )
  );
  if (!personal) return false;
  const tier = z.string().parse(
    await liveDatabase<unknown>(env, 'rpc/_resolve_workspace_tier', {
      method: 'POST',
      body: { p_ws_id: personal.id },
    })
  );
  return isMiraPaidTier(tier);
}

function readLiveWorkspaceAcceptance(
  env: LiveEnvironment,
  workspaceId: string
) {
  return readMeetAiWorkspaceAcceptance(workspaceId, async () => {
    const { workspace, attestation } = await readLiveWorkspaceAudience(
      env,
      z.uuid().parse(workspaceId)
    );
    return {
      workspaceOwnerId: workspace.creator_id,
      attestation,
      acceptorEligible: await liveAcceptorEligible(
        env,
        workspaceId,
        workspace.creator_id,
        attestation
      ),
    };
  });
}

const memberResult = z.array(z.object({ user_id: z.uuid() })).max(1);
/** See `miraAcceptorEligible`: current admin or staff roles, read live. */
function liveAcceptorEligible(
  env: LiveEnvironment,
  workspaceId: string,
  ownerId: string | null,
  attestation: Parameters<typeof miraAcceptorEligible>[0]
) {
  return miraAcceptorEligible(attestation, ownerId, {
    // Admin counts only for a current member: default workspace
    // permissions alone never keep an account that left eligible.
    isWorkspaceAdmin: async (userId) => {
      const member = memberResult.parse(
        await liveDatabase<unknown>(
          env,
          `workspace_members?ws_id=eq.${z.uuid().parse(workspaceId)}&user_id=eq.${z.uuid().parse(userId)}&select=user_id&limit=1`
        )
      );
      if (member.length === 0) return false;
      return z.boolean().parse(
        await liveDatabase<unknown>(env, 'rpc/has_workspace_permission', {
          method: 'POST',
          body: {
            p_ws_id: workspaceId,
            p_user_id: userId,
            p_permission: 'admin',
          },
        })
      );
    },
    isVerifiedStaff: async (userId) => {
      const user = authResult.parse(await liveAuthUser(env, userId));
      return user.id === userId && isVerifiedTuturuuuStaffSession(user);
    },
  });
}

function workspaceRefusal() {
  return Response.json({ code: MIRA_WORKSPACE_UNAVAILABLE }, { status: 403 });
}

export async function liveWorkspaceRefusal(
  env: LiveEnvironment,
  workspaceId?: string
) {
  return (await readLiveWorkspaceAcceptance(env, workspaceId ?? '')) ===
    'accepted'
    ? null
    : workspaceRefusal();
}

export async function liveSocketWorkspaceRefusal(
  env: LiveEnvironment,
  saved: SavedSession
) {
  try {
    await requireCurrentPrivateGrant(env, saved);
    return null;
  } catch (error) {
    if (error instanceof Error && error.message === MIRA_WORKSPACE_UNAVAILABLE)
      return workspaceRefusal();
    throw error;
  }
}

async function readLiveWorkspaceAudience(
  env: LiveEnvironment,
  workspaceId: string
) {
  const [rawWorkspace, rawAttestation] = await Promise.all([
    liveDatabase<unknown>(
      env,
      `workspaces?id=eq.${workspaceId}&select=id,personal,creator_id,deleted&limit=1`
    ),
    liveDatabase<unknown>(
      env,
      `workspace_mira_audience_attestations?ws_id=eq.${workspaceId}&select=ws_id,audience,attested_by,attested_at,terms_version&limit=1`,
      { schema: 'private' }
    ),
  ]);
  const [workspace] = workspaceResult.parse(rawWorkspace);
  if (!workspace || workspace.id !== workspaceId || workspace.deleted === true)
    throw new Error('Private Mira workspace is unavailable');
  const [attestation] = attestationResult.parse(rawAttestation);
  return {
    workspace,
    attestation: miraAttestationFromRow(attestation ?? null, workspaceId),
  };
}

/** The signed session records the grant at admission. Code tools need current authority. */
export async function requireCurrentLiveDemoAuthority(
  env: LiveEnvironment,
  saved: SavedSession
) {
  if (!liveWorkspaceAllowed(env, saved))
    throw new Error('Private Mira demo authority is unavailable');
  const ownerId = z.uuid().parse(saved.claims.ownerId);
  const workspaceId = z.uuid().parse(saved.identity.workspaceId);
  const [rawUser, rawMembership, audience] = await Promise.all([
    liveAuthUser(env, ownerId),
    liveDatabase<unknown>(
      env,
      `workspace_members?ws_id=eq.${z.uuid().parse(workspaceId)}&user_id=eq.${ownerId}&select=type&limit=1`
    ),
    readLiveWorkspaceAudience(env, workspaceId).catch(() => null),
  ]);
  const workspaceAccepted =
    (await readMeetAiWorkspaceAcceptance(workspaceId, async () => {
      if (!audience) throw new Error(MIRA_WORKSPACE_UNAVAILABLE);
      return {
        workspaceOwnerId: audience.workspace.creator_id,
        attestation: audience.attestation,
        acceptorEligible: await liveAcceptorEligible(
          env,
          workspaceId,
          audience.workspace.creator_id,
          audience.attestation
        ),
      };
    })) === 'accepted';
  if (!workspaceAccepted || !audience)
    throw new Error(MIRA_WORKSPACE_UNAVAILABLE);
  const { workspace } = audience;
  const actor = authResult.parse(rawUser);
  const [membership] = membershipResult.parse(rawMembership);
  if (actor.id !== ownerId)
    throw new Error('Private Mira demo authority is unavailable');

  const [paidAccount, workspaceFunded] = await Promise.all([
    isVerifiedTuturuuuStaffSession(actor)
      ? false
      : readLivePaidAccount(env, ownerId),
    readLiveWorkspaceFunding(env, workspaceId, workspace.creator_id, actor),
  ]);
  const authority = miraDemoAdmission({
    actor,
    workspaceId,
    meetingId: saved.claims.meetingId,
    workspaceMember: membership?.type === 'MEMBER',
    admitted: true,
    explicitEnable: true,
    disabled: false,
    personalWorkspace: workspace.personal === true,
    workspaceOwnerId: workspace.creator_id,
    workspaceAccepted,
    paidAccount,
    workspaceFunded,
  });
  if (
    !authority.allowed ||
    authority.authority !== saved.claims.workspaceAuthority ||
    saved.claims.billingWorkspaceId !== workspaceId
  )
    throw new Error('Private Mira demo authority is unavailable');
}
