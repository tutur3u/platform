import {
  isUsableNextImageSrc,
  resolveWorkspaceBrandingUrlsForNext as resolveSharedWorkspaceBrandingUrlsForNext,
  resolveWorkspaceImageSrcForNext as resolveSharedWorkspaceImageSrcForNext,
} from '@tuturuuu/storage-core/workspace-branding-image-url';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  TUTURUUU_LOCAL_LOGO_URL,
  TUTURUUU_REMOTE_LOGO_URL,
} from '@tuturuuu/ui/custom/tuturuuu-logo-urls';

export { isUsableNextImageSrc };

function normalizeWorkspaceImageSrcForWeb(value: string) {
  return value === TUTURUUU_REMOTE_LOGO_URL ? TUTURUUU_LOCAL_LOGO_URL : value;
}

/**
 * Resolves a workspace `logo_url` or `avatar_url` to a `next/image`-safe URL,
 * enforcing own-workspace `logos/` scope before signing any Storage path.
 */
export async function resolveWorkspaceImageSrcForNext(
  sbAdmin: TypedSupabaseClient,
  raw: string | null | undefined,
  wsId: string | null | undefined
): Promise<string | null> {
  return resolveSharedWorkspaceImageSrcForNext(sbAdmin, raw, wsId, {
    normalizeUrl: normalizeWorkspaceImageSrcForWeb,
  });
}

export async function resolveWorkspaceBrandingUrlsForNext(
  sbAdmin: TypedSupabaseClient,
  input: {
    id: string;
    logo_url?: string | null;
    avatar_url?: string | null;
  }
): Promise<{ logo_url: string | null; avatar_url: string | null }> {
  return resolveSharedWorkspaceBrandingUrlsForNext(sbAdmin, input, {
    normalizeUrl: normalizeWorkspaceImageSrcForWeb,
  });
}
