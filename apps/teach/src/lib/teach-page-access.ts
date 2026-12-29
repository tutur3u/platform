import { headers } from 'next/headers';
import { redirect } from '@/i18n/navigation';
import { getTeachRequestBootstrap } from './teach-bootstrap';

/** Sends people without a session, or without this workspace, elsewhere. */
export async function requireTeachPageWorkspace({
  locale,
  path,
  wsId,
}: {
  locale: string;
  /** The page inside the workspace, to return to after signing in. */
  path: string;
  wsId: string;
}) {
  const bootstrap = await getTeachRequestBootstrap(await headers()).catch(
    () => null
  );
  if (!bootstrap) {
    return redirect({
      href: `/login?next=${encodeURIComponent(`/${wsId}/${path}`)}`,
      locale,
    });
  }
  if (!bootstrap.workspaces.some((workspace) => workspace.id === wsId)) {
    const fallbackId = bootstrap.workspaces[0]?.id;
    return redirect({
      href: fallbackId ? `/${fallbackId}` : '/dashboard',
      locale,
    });
  }
}
