import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  MAX_LONG_TEXT_LENGTH,
  MAX_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import {
  isWorkspaceUuidLiteral,
  normalizeWorkspaceId,
} from '@tuturuuu/utils/workspace-helper';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import * as z from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

import {
  assertWorkspaceApiKeysAccess,
  isApiKeyId,
  isTransientDatabaseError,
  rejectUnwritableApiKey,
  summarizeDatabaseError,
  workspaceApiKeysAccessDenied,
} from '../shared';

const ApiKeyUpdateSchema = z
  .object({
    name: z.string().max(MAX_NAME_LENGTH).min(1).optional(),
    description: z.string().max(MAX_LONG_TEXT_LENGTH).min(1).optional(),
    role_id: z.guid().nullable().optional(),
    expires_at: z
      .string()
      .refine(
        (val) => {
          if (!val) return true; // null/empty is okay
          try {
            const date = new Date(val);
            return date.toISOString() === val;
          } catch {
            return false;
          }
        },
        { message: 'must be a valid ISO 8601 datetime' }
      )
      .nullable()
      .optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

interface RouteParams {
  wsId: string;
  keyId: string;
}

const SAFE_COLUMNS =
  'id, ws_id, name, description, key_prefix, role_id, last_used_at, expires_at, created_at, updated_at, created_by';

const REVOKED_EXPIRES_AT = new Date(0).toISOString();

/** Only DELETE sends this code: clients read it as proof the record is gone. */
function deletedKeyAbsentResponse() {
  return NextResponse.json(
    { message: 'API key not found', code: 'WORKSPACE_API_KEY_NOT_FOUND' },
    { status: 404 }
  );
}

/** The key can no longer authenticate, but its row still exists. */
function removalPendingResponse() {
  return NextResponse.json(
    {
      message: 'API key revoked. Removal is still pending; retry the delete.',
      revoked: true,
      deleted: false,
    },
    { status: 202 }
  );
}

/** Revocation is unproven, so the key must be treated as still usable. */
function revocationFailedResponse(deleteError: { code?: string | null }) {
  if (isTransientDatabaseError(deleteError)) {
    return NextResponse.json(
      {
        message: 'Could not revoke the API key right now. Try again.',
        revoked: false,
      },
      { status: 503, headers: { 'Retry-After': '5' } }
    );
  }

  return NextResponse.json(
    { message: 'Error deleting workspace API key', revoked: false },
    { status: 500 }
  );
}

export const GET = withSessionAuth<RouteParams>(
  async (_req, { user, supabase }, rawParams) => {
    try {
      const wsId = await normalizeWorkspaceId(rawParams.wsId, supabase);
      const { keyId } = rawParams;

      const denied = await assertWorkspaceApiKeysAccess(
        supabase,
        user.id,
        wsId
      );
      if (denied) return denied;

      const sbAdmin = await createAdminClient();

      const { data, error } = await sbAdmin
        .from('workspace_api_keys')
        .select(SAFE_COLUMNS)
        .eq('id', keyId)
        .eq('ws_id', wsId)
        .maybeSingle();

      if (!error && !data) {
        return NextResponse.json(
          { message: 'API key not found' },
          { status: 404 }
        );
      }

      if (error) {
        console.error('Error fetching API key:', summarizeDatabaseError(error));
        return NextResponse.json(
          { message: 'Error fetching workspace API key' },
          { status: 500 }
        );
      }

      return NextResponse.json({ data });
    } catch (error) {
      console.error(
        'Error in GET workspace API key:',
        summarizeDatabaseError(error)
      );
      return NextResponse.json(
        { message: 'Internal server error' },
        { status: 500 }
      );
    }
  }
);

export const PUT = withSessionAuth<RouteParams>(
  async (req: NextRequest, { user, supabase }, rawParams) => {
    try {
      const wsId = await normalizeWorkspaceId(rawParams.wsId, supabase);
      const { keyId: id } = rawParams;

      const denied = await assertWorkspaceApiKeysAccess(
        supabase,
        user.id,
        wsId
      );
      if (denied) return denied;

      const body = await req.json();
      const validation = ApiKeyUpdateSchema.safeParse(body);

      if (!validation.success) {
        return NextResponse.json(
          { message: 'Invalid request', errors: validation.error.issues },
          { status: 400 }
        );
      }

      const data = validation.data;

      const sbAdmin = await createAdminClient();

      const { data: updatedKey, error } = await sbAdmin
        .from('workspace_api_keys')
        .update(data)
        .eq('id', id)
        .eq('ws_id', wsId)
        // A key without a hash is revoked and must stay that way.
        .not('key_hash', 'is', null)
        .select('id')
        .maybeSingle();

      if (error) {
        console.error('Error updating API key:', summarizeDatabaseError(error));
        return NextResponse.json(
          { message: 'Error updating workspace API key' },
          { status: 500 }
        );
      }

      if (!updatedKey) {
        return await rejectUnwritableApiKey(sbAdmin, { keyId: id, wsId });
      }

      return NextResponse.json({ message: 'success' });
    } catch (error) {
      console.error(
        'Error in PUT workspace API key:',
        summarizeDatabaseError(error)
      );
      return NextResponse.json(
        { message: 'Internal server error' },
        { status: 500 }
      );
    }
  }
);

export const DELETE = withSessionAuth<RouteParams>(
  async (_req, { user, supabase }, rawParams) => {
    try {
      const wsId = await normalizeWorkspaceId(rawParams.wsId, supabase);
      if (!isWorkspaceUuidLiteral(wsId)) return workspaceApiKeysAccessDenied();

      const { keyId: id } = rawParams;

      const denied = await assertWorkspaceApiKeysAccess(
        supabase,
        user.id,
        wsId
      );
      if (denied) return denied;

      if (!isApiKeyId(id)) {
        return NextResponse.json(
          { message: 'Invalid API key id' },
          { status: 400 }
        );
      }

      const sbAdmin = await createAdminClient();

      const { data: deletedKey, error } = await sbAdmin
        .from('workspace_api_keys')
        .delete()
        .select('id')
        .eq('id', id)
        .eq('ws_id', wsId)
        .maybeSingle();

      if (!error && !deletedKey) return deletedKeyAbsentResponse();

      if (error) {
        console.error(
          'Error deleting workspace API key:',
          summarizeDatabaseError(error)
        );

        // Revocation must fail closed. The row delete can be slow or blocked
        // (cascades, timeouts), so destroy the credential first: every key
        // lookup requires a matching hash, and an edit cannot write one. The
        // fixed past expiry reads as expired on any clock.
        const { data: revokedKey, error: revokeError } = await sbAdmin
          .from('workspace_api_keys')
          .update({ key_hash: null, expires_at: REVOKED_EXPIRES_AT })
          .eq('id', id)
          .eq('ws_id', wsId)
          .select('id, key_hash')
          .maybeSingle();

        if (revokeError) {
          console.error(
            'Error revoking workspace API key after failed delete:',
            summarizeDatabaseError(revokeError)
          );
          return revocationFailedResponse(error);
        }

        if (revokedKey && revokedKey.key_hash === null) {
          return removalPendingResponse();
        }

        // The write confirmed nothing. Read the row to tell apart a key that
        // is gone, one without a credential, and one that may still work.
        const { data: currentKey, error: readError } = await sbAdmin
          .from('workspace_api_keys')
          .select('id, key_hash')
          .eq('id', id)
          .eq('ws_id', wsId)
          .maybeSingle();

        if (readError) {
          console.error(
            'Error confirming workspace API key revocation:',
            summarizeDatabaseError(readError)
          );
          return revocationFailedResponse(error);
        }

        if (!currentKey) return deletedKeyAbsentResponse();

        if (currentKey.key_hash === null) return removalPendingResponse();

        return revocationFailedResponse(error);
      }

      return NextResponse.json({ message: 'success' });
    } catch (error) {
      // Log the error type only: a thrown message can embed request values.
      console.error(
        'Error in DELETE workspace API key:',
        error instanceof Error ? error.name : typeof error
      );
      return NextResponse.json(
        { message: 'Internal server error', revoked: false },
        { status: 500 }
      );
    }
  }
);
