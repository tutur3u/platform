import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { loadWikiWorkspace } from './_lib/context';

/** The whole wiki section 404s unless ENABLE_WIKI is on for the workspace. */
export default async function WikiLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const { wsId } = await params;
  await loadWikiWorkspace(wsId);
  return children;
}
