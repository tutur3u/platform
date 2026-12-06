import {
  authorizeSupportInquiryMediaRequester,
  collectAllowedSupportInquiryMediaPaths,
  validateSupportInquiryMediaPath,
} from '@tuturuuu/storage-core/support-inquiry-media-path';
import { createDynamicAdminClient } from '@tuturuuu/supabase/next/server';
import { encodeStoragePath } from '@tuturuuu/utils/storage-path';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

const mediaUrlSchema = z.object({
  mediaPaths: z.array(z.string().min(1)).max(20),
});

const inquiryIdSchema = z.guid();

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
      const authDecision = authorizeSupportInquiryMediaRequester({
        requester: { userId: user.id },
        inquiryId: rowInquiryId,
        creatorId,
      });

      if (!authDecision.ok) {
        return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
      }

      const allowedPaths = collectAllowedSupportInquiryMediaPaths({
        inquiryId: rowInquiryId,
        creatorId,
        storedImages: inquiry.images,
      });

      const entries = await Promise.all(
        parsed.data.mediaPaths.map(async (mediaPath) => {
          const decision = validateSupportInquiryMediaPath({
            inquiryId: rowInquiryId,
            creatorId,
            mediaPath,
          });

          if (!decision.ok || !allowedPaths.has(decision.storagePath)) {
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
