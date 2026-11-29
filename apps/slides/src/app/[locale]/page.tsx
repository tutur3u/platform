import { getCurrentUserDefaultWorkspace } from '@tuturuuu/internal-api';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getLocale } from 'next-intl/server';
import { type Locale, redirect } from '@/i18n/routing';
import { officeApiOptions, requireSlidesSession } from '@/lib/office-api';

export default async function SlidesEntry() {
  await connection();
  await requireSlidesSession();
  const workspace = await getCurrentUserDefaultWorkspace(
    await officeApiOptions()
  );
  if (!workspace) notFound();
  const slug = toWorkspaceSlug(workspace.id, {
    personal: Boolean(workspace.personal),
  });
  redirect({ href: `/${slug}`, locale: (await getLocale()) as Locale });
}
