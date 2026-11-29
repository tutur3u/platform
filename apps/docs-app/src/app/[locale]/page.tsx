import { getCurrentUserDefaultWorkspace } from '@tuturuuu/internal-api';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getLocale } from 'next-intl/server';
import { type Locale, redirect } from '@/i18n/routing';
import { requireDocsSession, docsApiOptions } from '@/lib/docs-api';

export default async function DocsEntry() {
  await connection();
  await requireDocsSession();
  const workspace = await getCurrentUserDefaultWorkspace(
    await docsApiOptions()
  );
  if (!workspace) notFound();
  const slug = toWorkspaceSlug(workspace.id, {
    personal: Boolean(workspace.personal),
  });
  redirect({ href: `/${slug}`, locale: (await getLocale()) as Locale });
}
