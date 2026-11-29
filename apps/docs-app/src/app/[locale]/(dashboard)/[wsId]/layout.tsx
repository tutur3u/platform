import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { DocumentHierarchy } from './_hierarchy/document-hierarchy';
import { loadDocsWorkspace } from './_lib/context';

export default async function DocsWorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const { wsId: ws } = await params;
  // Web refuses non-members and callers without `manage_documents`; the
  // loader renders not-found before any document data reaches the page.
  const { wsId, hierarchy } = await loadDocsWorkspace(ws);
  return (
    <div className="mx-auto w-full max-w-screen-2xl p-4 md:p-6">
      {hierarchy ? (
        <DocumentHierarchy wsId={wsId} canManage>
          {children}
        </DocumentHierarchy>
      ) : (
        children
      )}
    </div>
  );
}
