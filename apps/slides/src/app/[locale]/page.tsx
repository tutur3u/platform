import {
  getCurrentUserDefaultWorkspace,
  listWorkspaces,
} from '@tuturuuu/internal-api';
import { workspaceOffice } from '@tuturuuu/internal-api/office';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { getLocale } from 'next-intl/server';
import { type Locale, redirect } from '@/i18n/routing';
import { resolveWorkspaceEntry } from '@/lib/entry';
import { officeApiOptions, requireSlidesSession } from '@/lib/office-api';

export default async function SlidesEntry() {
  await connection();
  await requireSlidesSession();
  const options = await officeApiOptions();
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
      workspaceOffice(wsId, options)
        .getContext('slides')
        .then(
          () => true,
          () => false
        ),
  });
  redirect({ href: `/${entry.slug}`, locale: locale as Locale });
}
