import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { defaultLocale, type Locale, supportedLocales } from '@/i18n/routing';

export type OfficeApp = 'slides' | 'sheets';

export type OfficeEntryWorkspace = {
  id: string;
  name?: string | null;
  personal?: boolean | null;
};

export type OfficeAppEntryChoice = {
  id: string;
  name: string | null;
  personal: boolean;
  href: string;
};

export type OfficeAppEntryResolution =
  | { kind: 'open'; href: string }
  | { kind: 'select'; workspaces: OfficeAppEntryChoice[] }
  | { kind: 'unavailable' };

function supportedLocale(locale: string | undefined): Locale {
  return locale && supportedLocales.includes(locale as Locale)
    ? (locale as Locale)
    : defaultLocale;
}

function localePrefix(locale: string | undefined) {
  const resolved = supportedLocale(locale);
  return resolved === defaultLocale ? '' : `/${resolved}`;
}

export function officeAppLoginTarget(app: OfficeApp, locale: string) {
  const nextUrl = `${localePrefix(locale)}/${app}`;
  return `/login?nextUrl=${encodeURIComponent(nextUrl)}`;
}

export function officeAppWorkspacePath(
  app: OfficeApp,
  locale: string,
  workspace: OfficeEntryWorkspace
) {
  const slug = toWorkspaceSlug(workspace.id, {
    personal: Boolean(workspace.personal),
  });
  return `${localePrefix(locale)}/${slug}/office/${app}`;
}

/**
 * Pick where `/slides` or `/sheets` should take a signed-in member.
 *
 * Only the caller's membership-validated default workspace and its
 * authorized workspace list are considered, so no other workspace is probed
 * or named. Slides and Sheets are on in every workspace; the workspace Office
 * pages still verify membership themselves.
 */
export function resolveOfficeAppEntry({
  app,
  locale,
  defaultWorkspace,
  workspaces,
}: {
  app: OfficeApp;
  locale: string;
  defaultWorkspace: OfficeEntryWorkspace | null | undefined;
  workspaces: readonly OfficeEntryWorkspace[] | null | undefined;
}): OfficeAppEntryResolution {
  if (defaultWorkspace?.id) {
    return {
      kind: 'open',
      href: officeAppWorkspacePath(app, locale, defaultWorkspace),
    };
  }

  const seen = new Set<string>();
  const eligible: OfficeEntryWorkspace[] = [];
  for (const workspace of workspaces ?? []) {
    if (!workspace?.id || seen.has(workspace.id)) continue;
    seen.add(workspace.id);
    eligible.push(workspace);
  }
  if (eligible.length === 0) return { kind: 'unavailable' };

  const collation = supportedLocale(locale);

  return {
    kind: 'select',
    workspaces: eligible
      .map((workspace) => ({
        id: workspace.id,
        name: workspace.name?.trim() || null,
        personal: Boolean(workspace.personal),
        href: officeAppWorkspacePath(app, locale, workspace),
      }))
      .sort(
        (a, b) =>
          Number(b.personal) - Number(a.personal) ||
          (a.name ?? '').localeCompare(b.name ?? '', collation) ||
          a.id.localeCompare(b.id)
      ),
  };
}
