import { generateApiKey, hashApiKey } from '@tuturuuu/auth/api-keys';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { normalizeWorkspaceId } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import * as z from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

import {
  assertWorkspaceApiKeysAccess,
  rejectUnwritableApiKey,
  summarizeDatabaseError,
} from '../../shared';

const paramsSchema = z.object({
  wsId: z.string().min(1),
  keyId: z.guid(),
});

interface RouteParams {
  wsId: string;
  keyId: string;
}

export const POST = withSessionAuth<RouteParams>(
  async (_req, { user, supabase }, rawParams) => {
    try {
      const paramValidation = paramsSchema.safeParse(rawParams);
      if (!paramValidation.success) {
        return NextResponse.json(
          { message: 'Invalid workspace ID or key ID' },
          { status: 400 }
        );
      }

      const { wsId: rawWsId, keyId: validatedKeyId } = paramValidation.data;
      const wsId = await normalizeWorkspaceId(rawWsId, supabase);

      const denied = await assertWorkspaceApiKeysAccess(
        supabase,
        user.id,
        wsId
      );
      if (denied) return denied;

      const sbAdmin = await createAdminClient();

      const { key, prefix } = generateApiKey();
      const keyHash = await hashApiKey(key);

      const { data: rotatedKey, error: updateError } = await sbAdmin
        .from('workspace_api_keys')
        .update({
          key_hash: keyHash,
          key_prefix: prefix,
          last_used_at: null,
        })
        .eq('id', validatedKeyId)
        .eq('ws_id', wsId)
        // A key without a hash is revoked. The condition is part of the write,
        // so a revocation cannot slip in between a check and the new hash.
        .not('key_hash', 'is', null)
        .select('id')
        .maybeSingle();

      if (updateError) {
        console.error(
          'Error rotating API key:',
          summarizeDatabaseError(updateError)
        );
        return NextResponse.json(
          { message: 'Error rotating API key' },
          { status: 500 }
        );
      }

      if (!rotatedKey) {
        return await rejectUnwritableApiKey(sbAdmin, {
          keyId: validatedKeyId,
          wsId,
        });
      }

      return NextResponse.json(
        {
          message: 'API key rotated successfully',
          key,
          prefix,
        },
        {
          headers: {
            'Cache-Control':
              'no-store, no-cache, must-revalidate, proxy-revalidate',
            Pragma: 'no-cache',
            Expires: '0',
          },
        }
      );
    } catch (error) {
      console.error(
        'Error in POST rotate API key:',
        summarizeDatabaseError(error)
      );
      return NextResponse.json(
        { message: 'Internal server error' },
        { status: 500 }
      );
    }
  }
);
