import {
  getCurrentUserDefaultWorkspace,
  listWorkspaces,
} from '@tuturuuu/internal-api';
import { workspaceWiki } from '@tuturuuu/internal-api/wiki';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { getLocale } from 'next-intl/server';
import { type Locale, redirect } from '@/i18n/routing';
import { resolveWorkspaceEntry } from '@/lib/entry';
import { requireWikiSession, wikiApiOptions } from '@/lib/wiki-api';

export default async function WikiEntry() {
  await connection();
  await requireWikiSession();
  const options = await wikiApiOptions();
  const [defaultWorkspace, workspaces, locale] = await Promise.all([
    getCurrentUserDefaultWorkspace(options).catch(() => null),
    listWorkspaces(options).catch(() => []),
    getLocale(),
  ]);
  const entry = await resolveWorkspaceEntry({
    defaultWorkspace,
    workspaces,
    locale,
    isEnabled: (wsId) =>
      workspaceWiki(wsId, options)
        .getWorkspaceContext()
        .then(
          () => true,
          () => false
        ),
  });
  redirect({ href: `/${entry.slug}`, locale: locale as Locale });
}
