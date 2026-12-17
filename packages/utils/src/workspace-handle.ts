import { z } from 'zod';

import { WORKSPACE_HANDLE_REGEX } from './workspace-handle-pattern';

export { WORKSPACE_HANDLE_REGEX } from './workspace-handle-pattern';

export const workspaceHandleSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(WORKSPACE_HANDLE_REGEX);

/**
 * Workspace handles that a workspace may not take, because the same first path
 * segment on tuturuuu.com belongs to Tuturuuu itself: the reserved workspace
 * routes, and every app that is (or will be) mounted at tuturuuu.com/<app>.
 * Web serves workspaces at tuturuuu.com/<handle>, so a workspace named after a
 * mounted app would be shadowed by that app.
 *
 * Existing workspaces are not validated against this list on read, and a
 * handle written back unchanged is kept; only a new or changed handle is
 * refused. The database enforces the same list and format
 * on handle changes (`private.guard_workspace_handle`), kept in step by
 * workspace-handle-sql.test.ts.
 */
export const RESERVED_WORKSPACE_HANDLES: readonly string[] = [
  // Reserved workspace routes.
  'home',
  'internal',
  'login',
  'mira',
  'onboarding',
  'personal',
  // Wiki's public reader and share entry own the locale-free paths.
  'p',
  's',
  // Paths that serve framework and public files.
  'media',
  'monitoring',
  'serwist',
  'static',
  // Locales, APIs and the other top-level routes and public folders of Web.
  'about',
  'acceptable-use',
  'account',
  'add-account',
  'api',
  'auth',
  'blog',
  'branding',
  'careers',
  'changelog',
  'cite',
  'community-guidelines',
  'contact',
  'contact-link',
  'contributors',
  'dashboard',
  'documents',
  'download',
  'en',
  'facebook-mockup',
  'games',
  'invite',
  'legal',
  'logout',
  'meet-together',
  'models',
  'native-integrity',
  'partners',
  'pitch',
  'portfolio',
  'pricing',
  'privacy',
  'qr-generator',
  'screenshots',
  'security',
  'settings',
  'share',
  'shared',
  'signup',
  'socials',
  'solutions',
  'sso',
  'terms',
  'u',
  'ui',
  'users',
  'verify-token',
  'vi',
  'visualizations',
  'women-in-tech',
  'workshops',
  // Apps mounted, or planned to mount, at tuturuuu.com/<path>.
  'admin',
  'ai',
  'apps',
  'calendar',
  'chat',
  'cms',
  'colab',
  'contacts',
  'design',
  'docs',
  'drive',
  'external',
  'finance',
  'forms',
  'git',
  'hive',
  'infrastructure',
  'integrations',
  'inventory',
  'learn',
  'lettin',
  'lms',
  'mail',
  'mastermind',
  'meet',
  'mind',
  'nova',
  'parley',
  'pay',
  'playground',
  'products',
  'research',
  'rewise',
  'roadmap',
  'sheets',
  'shortener',
  'slides',
  'store',
  'storefront',
  'tasks',
  'teach',
  'tools',
  'track',
  'whiteboards',
  'wiki',
  'workspace',
  'worlds',
];

const RESERVED_WORKSPACE_HANDLE_SET = new Set(RESERVED_WORKSPACE_HANDLES);

/** Whether a (case-insensitive, trimmed) workspace handle is reserved. */
export function isReservedWorkspaceHandle(handle: string): boolean {
  return RESERVED_WORKSPACE_HANDLE_SET.has(handle.trim().toLowerCase());
}

const WORKSPACE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether a value can be used as the workspace segment of an app path: a
 * workspace UUID or a well-formed handle (which covers `personal` and
 * `internal`).
 */
export function isWorkspaceRouteSlug(value: string): boolean {
  return WORKSPACE_ID_PATTERN.test(value) || WORKSPACE_HANDLE_REGEX.test(value);
}

/** A stored workspace handle when it is well formed, otherwise null. */
export function toValidWorkspaceHandle(
  handle: string | null | undefined
): string | null {
  return typeof handle === 'string' && WORKSPACE_HANDLE_REGEX.test(handle)
    ? handle
    : null;
}
