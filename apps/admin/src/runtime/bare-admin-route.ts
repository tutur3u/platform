import { matchPage } from '@tuturuuu/start-bridge/pages';
import {
  INTERNAL_WORKSPACE_SLUG,
  ROOT_WORKSPACE_ID,
} from '@tuturuuu/utils/constants';
import { pages } from '../start-bridge/page-registry.bridge.gen';

const WORKSPACE_SECTION_PAGES = pages.filter((page) =>
  page.pattern.startsWith('/[wsId]/')
);

const RESERVED_FIRST_SEGMENTS = new Set([
  INTERNAL_WORKSPACE_SLUG,
  ROOT_WORKSPACE_ID,
  'root',
  'personal',
  'login',
  'verify-token',
  'api',
  '_next',
  '_serverfn',
]);

// Control characters and backslashes never appear in valid Admin page paths.
const UNSAFE_SEGMENT = /[\\\u0000-\u001f\u007f]/u;

function hasUnsafeSegment(segments: readonly string[]): boolean {
  for (const segment of segments) {
    if (segment === '.' || segment === '..' || UNSAFE_SEGMENT.test(segment)) {
      return true;
    }
    try {
      const decoded = decodeURIComponent(segment);
      if (
        !decoded ||
        decoded === '.' ||
        decoded === '..' ||
        decoded.includes('/') ||
        UNSAFE_SEGMENT.test(decoded)
      ) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Resolves a workspace-less Admin dashboard path (e.g. `/deployments` or
 * `/monitoring/logs`) to its canonical root-workspace route (`/internal/...`).
 *
 * Admin serves only the root workspace, so any path matching a registered
 * `/[wsId]/...` page without a workspace prefix resolves onto `/internal`.
 * Explicit workspace prefixes, auth/API paths, malformed segments, and unknown
 * paths return `null` so they keep their existing handling (including 404).
 */
export function resolveBareAdminSectionPath(pathname: string): string | null {
  if (!pathname.startsWith('/') || UNSAFE_SEGMENT.test(pathname)) {
    return null;
  }

  const segments = pathname.split('/').filter(Boolean);
  const first = segments[0];
  if (!first || RESERVED_FIRST_SEGMENTS.has(first.toLowerCase())) {
    return null;
  }
  if (hasUnsafeSegment(segments)) {
    return null;
  }

  const candidate = `/${INTERNAL_WORKSPACE_SLUG}/${segments.join('/')}`;
  return matchPage(WORKSPACE_SECTION_PAGES, candidate) ? candidate : null;
}
