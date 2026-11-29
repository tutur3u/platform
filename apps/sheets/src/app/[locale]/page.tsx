import { getCurrentUserDefaultWorkspace } from '@tuturuuu/internal-api';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getLocale } from 'next-intl/server';
import { type Locale, redirect } from '@/i18n/routing';
import { officeApiOptions, requireSheetsSession } from '@/lib/office-api';

export default async function SheetsEntry() {
  await connection();
  await requireSheetsSession();
  const workspace = await getCurrentUserDefaultWorkspace(
    await officeApiOptions()
  );
  if (!workspace) notFound();
  const slug = toWorkspaceSlug(workspace.id, {
    personal: Boolean(workspace.personal),
  });
  redirect({ href: `/${slug}`, locale: (await getLocale()) as Locale });
}
