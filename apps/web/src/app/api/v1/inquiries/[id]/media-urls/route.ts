import {
  authorizeSupportInquiryMediaRequester,
  evaluateSupportInquiryMediaAccess,
} from '@tuturuuu/storage-core/support-inquiry-media-path';
import { createDynamicAdminClient } from '@tuturuuu/supabase/next/server';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { encodeStoragePath } from '@tuturuuu/utils/storage-path';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

const mediaUrlSchema = z.object({
  mediaPaths: z.array(z.string().min(1)).max(20),
});

const inquiryIdSchema = z.guid();

function isAuthUserNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as { status?: unknown; code?: unknown };
  return candidate.status === 404 || candidate.code === 'user_not_found';
}

/**
 * Checks whether an inquiry row ID collides with an existing user ID in either
 * `public.users` or `auth.users`. Fails closed (returns `true`) on any lookup
 * error so inquiry-ID-scoped legacy paths cannot reach a user's upload folder.
 */
async function inquiryIdCollidesWithExistingUser(
  sbAdmin: Awaited<ReturnType<typeof createDynamicAdminClient>>,
  inquiryId: string
): Promise<boolean> {
  try {
    const { data: publicUser, error: publicUserError } = await sbAdmin
      .from('users')
      .select('id')
      .eq('id', inquiryId)
      .maybeSingle();

    if (publicUserError) {
      console.warn('Support inquiry public.users collision lookup failed', {
        inquiryId,
      });
      return true;
    }

    if (publicUser?.id) {
      return true;
    }

    const authAdmin = sbAdmin.auth?.admin;
    if (!authAdmin || typeof authAdmin.getUserById !== 'function') {
      console.warn('Support inquiry auth.users admin client unavailable', {
        inquiryId,
      });
      return true;
    }

    const { data: authUserData, error: authUserError } =
      await authAdmin.getUserById(inquiryId);

    if (authUserError && !isAuthUserNotFoundError(authUserError)) {
      console.warn('Support inquiry auth.users collision lookup failed', {
        inquiryId,
      });
      return true;
    }

    return Boolean(authUserData?.user?.id);
  } catch {
    console.warn('Support inquiry user-id collision lookup threw', {
      inquiryId,
    });
    return true;
  }
}

export const POST = withSessionAuth<{ id: string }>(
  async (request, { user }, params) => {
    try {
      const inquiryIdResult = inquiryIdSchema.safeParse(params.id);

      if (!inquiryIdResult.success) {
        return NextResponse.json(
          { message: 'Invalid inquiry ID' },
          { status: 400 }
        );
      }

      const requestedInquiryId = inquiryIdResult.data;
      const parsed = mediaUrlSchema.safeParse(await request.json());

      if (!parsed.success) {
        return NextResponse.json(
          { message: 'Invalid request body', errors: parsed.error.issues },
          { status: 400 }
        );
      }

      const sbAdmin = await createDynamicAdminClient();
      const { data: inquiry, error: inquiryError } = await sbAdmin
        .from('support_inquiries')
        .select('id, creator_id, images')
        .eq('id', requestedInquiryId)
        .maybeSingle();

      if (inquiryError) {
        return NextResponse.json(
          { message: 'Failed to load inquiry' },
          { status: 500 }
        );
      }

      if (!inquiry) {
        return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
      }

      // Bind path resolution exclusively to the database row's own ID and creator.
      const rowInquiryId = inquiry.id;
      const creatorId = inquiry.creator_id;
      // Staff pass the same checks as the inquiries page that shows the pictures.
      let isStaff = false;
      if (
        user.id !== creatorId &&
        isVerifiedTuturuuuStaffSession(user, { allowXwf: true })
      ) {
        const membership = await verifyWorkspaceMembershipType({
          supabase: sbAdmin,
          userId: user.id,
          wsId: ROOT_WORKSPACE_ID,
        });

        if (membership.error === 'membership_lookup_failed') {
          return NextResponse.json(
            { message: 'Failed to verify workspace membership' },
            { status: 500 }
          );
        }

        isStaff = membership.ok;
      }
      const requester = { userId: user.id, isStaff };
      const authDecision = authorizeSupportInquiryMediaRequester({
        requester,
        inquiryId: rowInquiryId,
        creatorId,
      });

      if (!authDecision.ok) {
        return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
      }

      // Only perform the user-ID collision lookup when at least one requested
      // path could rely on a legacy inquiry-ID or bare-name prefix.
      const needsCollisionLookup = parsed.data.mediaPaths.some(
        (mediaPath) => !mediaPath.startsWith(`${creatorId}/`)
      );
      const inquiryIdCollidesWithUser = needsCollisionLookup
        ? await inquiryIdCollidesWithExistingUser(sbAdmin, rowInquiryId)
        : false;
      const inquiryTarget = {
        inquiryId: rowInquiryId,
        creatorId,
        storedImages: inquiry.images ?? null,
        inquiryIdCollidesWithUser,
      };

      const entries = await Promise.all(
        parsed.data.mediaPaths.map(async (mediaPath) => {
          const decision = evaluateSupportInquiryMediaAccess({
            requester,
            inquiry: inquiryTarget,
            requestedPath: mediaPath,
          });

          if (!decision.ok) {
            console.warn('Rejected support inquiry media path', {
              inquiryId: rowInquiryId,
            });
            return [mediaPath, null] as const;
          }

          const { data, error } = await sbAdmin.storage
            .from('support_inquiries')
            .createSignedUrl(encodeStoragePath(decision.storagePath), 300);

          if (error || !data?.signedUrl) {
            console.warn('Failed to sign support inquiry media path', {
              inquiryId: rowInquiryId,
            });
            return [mediaPath, null] as const;
          }

          return [mediaPath, data.signedUrl] as const;
        })
      );

      return NextResponse.json({
        urls: Object.fromEntries(entries.filter((entry) => entry[1] !== null)),
      });
    } catch (error) {
      console.error('Unexpected inquiry media url error:', error);
      return NextResponse.json(
        { message: 'Internal server error' },
        { status: 500 }
      );
    }
  }
);
