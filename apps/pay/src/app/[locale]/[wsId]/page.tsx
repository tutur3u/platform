import { getLocale } from 'next-intl/server';
import { redirect } from '@/i18n/navigation';

// Workspace-root links (the app switcher opens /<ws>) land on billing, the
// workspace's only page; billing enforces access itself.
export default async function WorkspaceRootPage({
  params,
}: {
  params: Promise<{ wsId: string }>;
}) {
  const { wsId } = await params;
  const locale = await getLocale();
  redirect({ href: `/${encodeURIComponent(wsId)}/billing`, locale });
}
