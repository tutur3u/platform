import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { DocumentHierarchy } from './_hierarchy/document-hierarchy';
import { loadDocsWorkspaceOrNotEnabled } from './_lib/context';

export default async function DocsWorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const { wsId: ws } = await params;
  // Web refuses non-members and callers without `manage_documents`; non-personal
  // slugs and 401s render not-found here while `personal` passes through so the
  // index page can render a localized not-enabled state.
  const workspace = await loadDocsWorkspaceOrNotEnabled(ws);
  return (
    <div className="mx-auto w-full max-w-screen-2xl p-4 md:p-6">
      {workspace.status === 'ready' && workspace.hierarchy ? (
        <DocumentHierarchy wsId={workspace.wsId} canManage>
          {children}
        </DocumentHierarchy>
      ) : (
        children
      )}
    </div>
  );
}
