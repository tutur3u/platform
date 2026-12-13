import { NO_INDEX_ROBOTS } from '@tuturuuu/utils/common/metadata';
import { toWorkspaceSlug } from '@tuturuuu/utils/constants';
import {
  getCurrentUser,
  getUserDefaultWorkspace,
} from '@tuturuuu/utils/user-helper';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { defaultLocale, type Locale, supportedLocales } from '@/i18n/routing';

export const metadata: Metadata = {
  title: 'Whiteboards',
  robots: NO_INDEX_ROBOTS,
};

export default async function WhiteboardsAppEntryPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  await connection();
  const { locale } = await params;
  const prefix =
    locale !== defaultLocale && supportedLocales.includes(locale as Locale)
      ? `/${locale}`
      : '';
  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?nextUrl=${encodeURIComponent(`${prefix}/whiteboards`)}`);
  }

  const workspace = await getUserDefaultWorkspace();
  const slug = workspace
    ? toWorkspaceSlug(workspace.id, { personal: Boolean(workspace.personal) })
    : 'personal';
  redirect(`${prefix}/${slug}/whiteboards`);
}
