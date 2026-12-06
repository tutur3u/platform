import { isExcludedDrivePath } from './drive-path-policy';
import { isUsableNextImageSrc } from './workspace-branding-image-src';

export { isUsableNextImageSrc };

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const SAFE_LOGO_FILENAME_PATTERN = /^logo-\d+\.(png|jpg|jpeg|gif|webp|svg)$/;
const SIGNED_URL_TTL_SECONDS = 60 * 15;

export interface WorkspaceBrandingStorageClient {
  storage: {
    from(bucket: string): {
      createSignedUrl(
        path: string,
        expiresIn: number
      ): Promise<{
        data: { signedUrl: string } | null;
        error: unknown;
      }>;
    };
  };
}

export type WorkspaceBrandingPathFailureReason =
  | 'missing_workspace_id'
  | 'unsafe_path_syntax'
  | 'foreign_workspace'
  | 'excluded_path'
  | 'unsafe_logo_path';

export type WorkspaceBrandingPathValidation =
  | {
      ok: true;
      path: string;
      relativePath: string;
    }
  | {
      ok: false;
      reason: WorkspaceBrandingPathFailureReason;
    };

function isSafeWorkspaceIdSegment(workspaceId: string): boolean {
  if (!workspaceId || workspaceId !== workspaceId.trim()) return false;
  if (workspaceId === '.' || workspaceId === '..') return false;
  if (
    workspaceId.includes('/') ||
    workspaceId.includes('\\') ||
    workspaceId.includes('%') ||
    CONTROL_CHAR_PATTERN.test(workspaceId)
  ) {
    return false;
  }
  return true;
}

function hasUnsafeStoragePathSyntax(path: string): boolean {
  return (
    !path ||
    path !== path.trim() ||
    path.startsWith('/') ||
    path.includes('..') ||
    path.includes('\\') ||
    path.includes('%') ||
    path.includes('//') ||
    CONTROL_CHAR_PATTERN.test(path)
  );
}

function isSafeWorkspaceLogoRelativePath(relativePath: string): boolean {
  const segments = relativePath.split('/');
  if (segments.length !== 2) return false;
  const [directory, filename] = segments;
  if (directory !== 'logos' || !filename) return false;
  return SAFE_LOGO_FILENAME_PATTERN.test(filename);
}

/**
 * Validates that a `workspaces` bucket object path is an exact, own-workspace
 * logo path (`<wsId>/logos/logo-<digits>.<ext>`) with no traversal, encoding,
 * control characters, or excluded Drive namespaces.
 */
export function validateWorkspaceBrandingStoragePath(
  filePath: string,
  workspaceId: string | null | undefined
): WorkspaceBrandingPathValidation {
  if (
    typeof workspaceId !== 'string' ||
    !isSafeWorkspaceIdSegment(workspaceId)
  ) {
    return { ok: false, reason: 'missing_workspace_id' };
  }

  if (hasUnsafeStoragePathSyntax(filePath)) {
    return { ok: false, reason: 'unsafe_path_syntax' };
  }

  const requiredPrefix = `${workspaceId}/`;
  if (!filePath.startsWith(requiredPrefix)) {
    return { ok: false, reason: 'foreign_workspace' };
  }

  const slashIndex = filePath.indexOf('/');
  const relativePath = slashIndex === -1 ? '' : filePath.slice(slashIndex + 1);

  if (isExcludedDrivePath(workspaceId, relativePath)) {
    return { ok: false, reason: 'excluded_path' };
  }

  if (!isSafeWorkspaceLogoRelativePath(relativePath)) {
    return { ok: false, reason: 'unsafe_logo_path' };
  }

  return { ok: true, path: filePath, relativePath };
}

export function isSafeWorkspaceLogoPath(
  filePath: string,
  workspaceId: string
): boolean {
  return validateWorkspaceBrandingStoragePath(filePath, workspaceId).ok;
}

/**
 * Resolves a workspace `logo_url` or `avatar_url` to a `next/image`-safe URL.
 * `https://` URLs and single-`/` app-relative paths pass through unchanged.
 * Storage object paths are signed via service role only when strictly scoped to
 * `workspaceId`'s own `logos/` directory and outside excluded Drive roots.
 * On refusal or signing failure, returns `null` and logs only `wsId`.
 */
export async function resolveWorkspaceImageSrcForNext(
  sbAdmin: WorkspaceBrandingStorageClient,
  raw: string | null | undefined,
  workspaceId: string | null | undefined,
  options?: {
    normalizeUrl?: (value: string) => string;
  }
): Promise<string | null> {
  if (!raw?.trim()) return null;
  if (CONTROL_CHAR_PATTERN.test(raw)) {
    console.warn(
      '[workspace-branding-image-url] refused unsafe branding path',
      {
        wsId: workspaceId ?? null,
      }
    );
    return null;
  }
  const trimmed = raw.trim();
  const normalized = options?.normalizeUrl
    ? options.normalizeUrl(trimmed)
    : trimmed;

  if (normalized.startsWith('//')) {
    console.warn('[workspace-branding-image-url] refused unsafe branding url', {
      wsId: workspaceId ?? null,
    });
    return null;
  }

  if (isUsableNextImageSrc(normalized)) {
    return normalized;
  }

  const validation = validateWorkspaceBrandingStoragePath(
    normalized,
    workspaceId
  );
  if (!validation.ok) {
    console.warn(
      '[workspace-branding-image-url] refused unsafe branding path',
      {
        wsId: workspaceId ?? null,
      }
    );
    return null;
  }

  const { data, error } = await sbAdmin.storage
    .from('workspaces')
    .createSignedUrl(validation.path, SIGNED_URL_TTL_SECONDS);

  if (error || !data?.signedUrl) {
    console.error('[workspace-branding-image-url] createSignedUrl failed', {
      wsId: workspaceId ?? null,
    });
    return null;
  }

  return data.signedUrl;
}

export async function resolveWorkspaceBrandingUrlsForNext(
  sbAdmin: WorkspaceBrandingStorageClient,
  input: {
    id: string;
    logo_url?: string | null;
    avatar_url?: string | null;
  },
  options?: {
    normalizeUrl?: (value: string) => string;
  }
): Promise<{ logo_url: string | null; avatar_url: string | null }> {
  const [logo_url, avatar_url] = await Promise.all([
    resolveWorkspaceImageSrcForNext(sbAdmin, input.logo_url, input.id, options),
    resolveWorkspaceImageSrcForNext(
      sbAdmin,
      input.avatar_url,
      input.id,
      options
    ),
  ]);
  return { logo_url, avatar_url };
}
