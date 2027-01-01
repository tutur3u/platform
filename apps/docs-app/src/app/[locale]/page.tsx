import {
  getCurrentUserDefaultWorkspace,
  listWorkspaces,
} from '@tuturuuu/internal-api';
import { getWorkspaceDocumentsContext } from '@tuturuuu/internal-api/documents';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { getLocale } from 'next-intl/server';
import { type Locale, redirect } from '@/i18n/routing';
import { docsApiOptions, requireDocsSession } from '@/lib/docs-api';
import { resolveWorkspaceEntry } from '@/lib/entry';

export default async function DocsEntry() {
  await connection();
  await requireDocsSession();
  const options = await docsApiOptions();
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
      getWorkspaceDocumentsContext(wsId, options).then(
        () => true,
        () => false
      ),
  });
  redirect({ href: `/${entry.slug}`, locale: locale as Locale });
}
