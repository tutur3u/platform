import { deleteWorkspaceRowWithAttendance } from '@tuturuuu/meet-core/features/call/server/attendance-deletion-gate';
import { isPolarSubscriptionEnded } from '@tuturuuu/payment/polar/errors';
import { createPolarClient } from '@tuturuuu/payment/polar/server';
import { revokeSeatFromMember } from '@tuturuuu/payment-core/polar-seat-helper';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { meetClassAttendanceEnabled } from '@tuturuuu/realtime/meet';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  endsParentAccess,
  getAccountDeletionBlockingWorkspaces,
  refuseAccountDeletionForLastManager,
} from '@/lib/account-deletion-guard';
import { withSessionAuth } from '@/lib/api-auth';
import { deleteWorkspaceErasingMira } from '@/lib/meet/mira-evidence-erasure';
import { deleteWorkspaceWithAttendanceIntent } from '@/lib/meet/workspace-attendance-intent';

const DeleteAccountSchema = z.object({
  email: z.string().email(),
});

// --- Types ---

type WorkspaceSubscriptionInfo = {
  wsId: string;
  wsName: string;
  wsPersonal: boolean;
  tier: string;
  memberCount: number;
  polarSubscriptionId: string | null;
  pricingModel: string | null;
};

type CategorizedWorkspaces = {
  blocking: WorkspaceSubscriptionInfo[];
  singleMemberFree: WorkspaceSubscriptionInfo[];
  multiMember: WorkspaceSubscriptionInfo[];
};

// --- Shared helper using RPC ---

async function getUserWorkspaceSubscriptionInfo(
  sbAdmin: TypedSupabaseClient,
  userId: string
): Promise<CategorizedWorkspaces> {
  const { data, error } = await sbAdmin.rpc(
    'get_user_workspace_subscription_info',
    { _user_id: userId }
  );

  if (error) throw error;

  const result: CategorizedWorkspaces = {
    blocking: [],
    singleMemberFree: [],
    multiMember: [],
  };

  for (const row of data ?? []) {
    const isSoleMember = (row.member_count ?? 0) <= 1;
    const hasPaidSubscription =
      row.subscription_tier != null && row.subscription_tier !== 'FREE';

    const info: WorkspaceSubscriptionInfo = {
      wsId: row.ws_id,
      wsName: row.ws_name ?? 'Unnamed Workspace',
      wsPersonal: row.ws_personal ?? false,
      tier: row.subscription_tier ?? 'FREE',
      memberCount: Number(row.member_count ?? 0),
      polarSubscriptionId: row.polar_subscription_id ?? null,
      pricingModel: row.pricing_model ?? null,
    };

    if (isSoleMember && hasPaidSubscription) {
      // Personal workspaces are auto-cleaned, don't block deletion
      if (row.ws_personal) {
        result.singleMemberFree.push(info);
      } else {
        result.blocking.push(info);
      }
    } else if (isSoleMember) {
      result.singleMemberFree.push(info);
    } else {
      result.multiMember.push(info);
    }
  }

  return result;
}

// --- GET: Pre-check endpoint ---

export const GET = withSessionAuth(async (_req, { user }) => {
  try {
    const sbAdmin = await createAdminClient();
    const [categorized, lastManagerWorkspaces, parentAccess] =
      await Promise.all([
        getUserWorkspaceSubscriptionInfo(sbAdmin, user.id),
        getAccountDeletionBlockingWorkspaces(sbAdmin, user.id),
        endsParentAccess(sbAdmin, user.id),
      ]);

    const canDelete =
      categorized.blocking.length === 0 && lastManagerWorkspaces.length === 0;

    return NextResponse.json({
      canDelete,
      blockingWorkspaces: categorized.blocking.map((ws) => ({
        wsId: ws.wsId,
        wsName: ws.wsName,
        tier: ws.tier,
        memberCount: ws.memberCount,
      })),
      lastManagerWorkspaces,
      endsParentAccess: parentAccess,
      cleanupSummary: {
        workspacesToDelete: categorized.singleMemberFree.length,
        seatsToRevoke: categorized.multiMember.length,
      },
    });
  } catch (error) {
    // Fail-closed: if we can't check, block deletion
    console.error('Pre-check error:', error);
    return NextResponse.json(
      { message: 'Failed to check subscription status' },
      { status: 500 }
    );
  }
});

// --- POST: Delete account with subscription cleanup ---

export const POST = withSessionAuth(
  async (req, { user, supabase }) => {
    try {
      const body = await req.json();
      const { email } = DeleteAccountSchema.parse(body);

      // Fetch user's actual email from user_private_details
      const { data: privateDetails, error: detailsError } = await supabase
        .from('user_private_details')
        .select('email')
        .eq('user_id', user.id)
        .single();

      if (detailsError || !privateDetails?.email) {
        return NextResponse.json(
          { message: 'Could not verify account email' },
          { status: 400 }
        );
      }

      // Case-insensitive email comparison
      if (privateDetails.email.toLowerCase() !== email.toLowerCase()) {
        return NextResponse.json(
          { message: 'Email address does not match your account' },
          { status: 400 }
        );
      }

      const sbAdmin = await createAdminClient();

      const managerRefusal = await refuseAccountDeletionForLastManager(
        sbAdmin,
        user.id
      );
      if (managerRefusal) return managerRefusal;

      // Re-validate subscription status (guards against race conditions)
      const categorized = await getUserWorkspaceSubscriptionInfo(
        sbAdmin,
        user.id
      );

      if (categorized.blocking.length > 0) {
        return NextResponse.json(
          {
            message: 'Cannot delete account with active paid subscriptions',
            blockingWorkspaces: categorized.blocking.map((ws) => ({
              wsName: ws.wsName,
              tier: ws.tier,
            })),
          },
          { status: 409 }
        );
      }

      // --- Subscription cleanup ---
      const polar = createPolarClient();

      // Revoke seats in multi-member workspaces
      const seatRevocations = categorized.multiMember.map(async (ws) => {
        try {
          await revokeSeatFromMember(polar, sbAdmin, ws.wsId, user.id, {
            throwOnFailure: true,
          });
        } catch (error) {
          console.error(
            `Failed to revoke seat in workspace ${ws.wsId}:`,
            error
          );
          throw error;
        }
      });

      // Cancel subscriptions in single-member workspaces (will be orphaned)
      const subscriptionCancellations = categorized.singleMemberFree
        .filter((ws) => ws.polarSubscriptionId)
        .map(async (ws) => {
          try {
            await polar.subscriptions.revoke({
              id: ws.polarSubscriptionId!,
            });
            console.log(
              `Revoked subscription ${ws.polarSubscriptionId} for workspace ${ws.wsId}`
            );
          } catch (error) {
            if (isPolarSubscriptionEnded(error)) return;
            console.error(
              `Failed to revoke subscription for workspace ${ws.wsId}:`,
              error
            );
            throw error;
          }
        });

      const subscriptionResults = await Promise.allSettled([
        ...seatRevocations,
        ...subscriptionCancellations,
      ]);
      if (subscriptionResults.some((result) => result.status === 'rejected')) {
        return NextResponse.json(
          { message: 'Failed to clean up subscriptions' },
          { status: 502 }
        );
      }

      // Delete single-member non-personal workspaces before deleting the account.
      // While the attendance switch is off, these deletes do not read or write attendance.
      const workspaceDeletions = categorized.singleMemberFree
        .filter((ws) => !ws.wsPersonal)
        .map(async (ws) => {
          try {
            await deleteWorkspaceRowWithAttendance(ws.wsId, async (plan) => {
              if (plan !== undefined) {
                return deleteWorkspaceWithAttendanceIntent(
                  sbAdmin,
                  ws.wsId,
                  plan
                );
              }
              return deleteWorkspaceErasingMira(sbAdmin, ws.wsId);
            });
            console.log(`Deleted orphaned workspace ${ws.wsId}`);
          } catch (error) {
            console.error(`Error deleting workspace ${ws.wsId}:`, error);
            throw error;
          }
        });

      const workspaceResults = await Promise.allSettled(workspaceDeletions);
      if (workspaceResults.some((result) => result.status === 'rejected')) {
        return NextResponse.json(
          { message: 'Failed to clean up workspaces' },
          { status: 502 }
        );
      }

      // Membership can change during cleanup; re-check right before the
      // Auth deletion, which cannot share a transaction with the snapshot.
      const lateManagerRefusal = await refuseAccountDeletionForLastManager(
        sbAdmin,
        user.id
      );
      if (lateManagerRefusal) return lateManagerRefusal;

      if (!meetClassAttendanceEnabled()) {
        const { error: deleteError } = await sbAdmin.auth.admin.deleteUser(
          user.id
        );
        if (deleteError) {
          console.error('Error deleting user:', deleteError);
          return NextResponse.json(
            { message: 'Failed to delete account' },
            { status: 500 }
          );
        }
        return NextResponse.json({ message: 'Account deleted successfully' });
      }

      // Record the intent before the auth delete. Auth cannot share that
      // transaction. Unknown results stay pending. A live account cancels the
      // intent only after a definitive refusal.
      const erasure =
        await import('@tuturuuu/meet-core/features/call/server/attendance-erasure');
      const accountErasure =
        await import('@tuturuuu/meet-core/features/call/server/account-erasure');
      let plan: Awaited<
        ReturnType<typeof erasure.prepareSubjectAttendanceErasure>
      >;
      try {
        plan = await erasure.prepareSubjectAttendanceErasure({
          userId: user.id,
        });
        await erasure.recordAttendanceErasure(plan);
      } catch (error) {
        console.error('Meet attendance subject erasure failed', {
          name: error instanceof Error ? error.name : 'unknown',
        });
        return NextResponse.json(
          { message: 'Failed to delete account' },
          { status: 500 }
        );
      }

      // Delete the user from auth.users
      // This fires the existing on_delete_user trigger which:
      // 1. Sets public.user_private_details.deleted = true (soft-delete)
      // 2. Deletes from workspace_members (hard-delete memberships)
      const { error: deleteError } = await sbAdmin.auth.admin.deleteUser(
        user.id
      );
      if (deleteError) console.error('Error deleting user:', deleteError);

      const outcome = accountErasure.classifyAccountDelete(
        deleteError &&
          typeof deleteError === 'object' &&
          'status' in deleteError &&
          typeof deleteError.status === 'number'
          ? { status: deleteError.status }
          : deleteError
            ? {}
            : null
      );
      let presence: 'absent' | 'present' | 'unknown' = 'unknown';
      try {
        const lookedUp = await sbAdmin.auth.admin.getUserById(user.id);
        const lookupError = lookedUp.error;
        if (!lookupError && lookedUp.data.user) presence = 'present';
        else if (
          lookupError?.status === 404 ||
          (!lookupError && !lookedUp.data.user)
        )
          presence = 'absent';
      } catch (lookupError) {
        console.error('Meet attendance subject erasure failed', {
          name: lookupError instanceof Error ? lookupError.name : 'unknown',
        });
      }

      const decision = accountErasure.reconcileAccountErasure(
        presence,
        outcome
      );
      if (decision === 'confirm') {
        try {
          await erasure.settleAttendanceErasure(plan);
        } catch (error) {
          console.error('Meet attendance subject erasure failed', {
            name: error instanceof Error ? error.name : 'unknown',
          });
          try {
            await erasure.settleAttendanceErasure(plan);
          } catch (retryError) {
            console.error('Meet attendance subject erasure failed', {
              name: retryError instanceof Error ? retryError.name : 'unknown',
            });
          }
        }
        return NextResponse.json({ message: 'Account deleted successfully' });
      }
      if (decision === 'cancel') {
        try {
          await erasure.releaseAttendanceErasure({
            plan,
            preexisting: false,
          });
        } catch (releaseError) {
          console.error('Meet attendance subject erasure failed', {
            name: releaseError instanceof Error ? releaseError.name : 'unknown',
          });
        }
      }
      return NextResponse.json(
        { message: 'Failed to delete account' },
        { status: 500 }
      );
    } catch (error) {
      if (error instanceof z.ZodError) {
        return NextResponse.json(
          { message: 'Invalid email format', errors: error.issues },
          { status: 400 }
        );
      }

      console.error('Delete account error:', error);
      return NextResponse.json(
        { message: 'Error processing request' },
        { status: 500 }
      );
    }
  },
  // Account deletion is irreversible — very strict rate limit
  { rateLimit: { windowMs: 60000, maxRequests: 5 } }
);
