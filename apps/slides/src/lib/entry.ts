import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { defaultLocale, type Locale, supportedLocales } from '@/i18n/routing';

export type EntryWorkspace = {
  id: string;
  name?: string | null;
  personal?: boolean | null;
};

export type WorkspaceEntryResolution =
  | { kind: 'open'; slug: string }
  | { kind: 'fallback_personal'; slug: 'personal' };

function supportedLocale(locale: string | undefined): Locale {
  return locale && supportedLocales.includes(locale as Locale)
    ? (locale as Locale)
    : defaultLocale;
}

export function isPersonalWorkspaceSlug(ws: string): boolean {
  return ws.trim().toLowerCase() === 'personal';
}

/**
 * Pick the workspace slug a signed-in root visit should open:
 * 1. The user's default workspace when the app is enabled there.
 * 2. Otherwise the first enabled workspace (personal first, then name, then id).
 * 3. Otherwise `personal`, where the workspace page renders a clear not-enabled state.
 */
export async function resolveWorkspaceEntry({
  defaultWorkspace,
  workspaces,
  locale,
  isEnabled,
}: {
  defaultWorkspace: EntryWorkspace | null | undefined;
  workspaces: readonly EntryWorkspace[] | null | undefined;
  locale: string | undefined;
  isEnabled: (wsId: string) => Promise<boolean>;
}): Promise<WorkspaceEntryResolution> {
  const enabled = (wsId: string) =>
    Promise.resolve()
      .then(() => isEnabled(wsId))
      .then((value) => value === true)
      .catch(() => false);

  if (defaultWorkspace?.id && (await enabled(defaultWorkspace.id))) {
    return {
      kind: 'open',
      slug: toWorkspaceSlug(defaultWorkspace.id, {
        personal: Boolean(defaultWorkspace.personal),
      }),
    };
  }

  const seen = new Set<string>();
  if (defaultWorkspace?.id) seen.add(defaultWorkspace.id);
  const candidates: EntryWorkspace[] = [];
  for (const workspace of workspaces ?? []) {
    if (!workspace?.id || seen.has(workspace.id)) continue;
    seen.add(workspace.id);
    candidates.push(workspace);
  }

  const collation = supportedLocale(locale);
  candidates.sort(
    (a, b) =>
      Number(Boolean(b.personal)) - Number(Boolean(a.personal)) ||
      (a.name?.trim() ?? '').localeCompare(b.name?.trim() ?? '', collation) ||
      a.id.localeCompare(b.id)
  );

  const CHECK_CONCURRENCY = 4;
  for (let start = 0; start < candidates.length; start += CHECK_CONCURRENCY) {
    const batch = candidates.slice(start, start + CHECK_CONCURRENCY);
    const flags = await Promise.all(
      batch.map((workspace) => enabled(workspace.id))
    );
    const first = batch.find((_, index) => flags[index]);
    if (first) {
      return {
        kind: 'open',
        slug: toWorkspaceSlug(first.id, { personal: Boolean(first.personal) }),
      };
    }
  }

  return { kind: 'fallback_personal', slug: 'personal' };
}
