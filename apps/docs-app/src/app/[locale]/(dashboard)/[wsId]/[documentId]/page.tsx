import type { Metadata } from '@tuturuuu/start-bridge/next';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { loadDocsDocument } from '../_lib/context';
import { DocumentEditor } from './_components/document-editor';

export const metadata: Metadata = {
  title: 'Docs',
  description: 'Edit a doc in your Tuturuuu workspace.',
};

export default async function DocsDocumentPage({
  params,
}: {
  params: Promise<{ wsId: string; documentId: string }>;
}) {
  await connection();
  const { wsId: ws, documentId } = await params;
  const { wsId, document, realtime } = await loadDocsDocument(ws, documentId);
  return (
    <DocumentEditor
      key={`${wsId}/${documentId}`}
      documentId={documentId}
      wsId={wsId}
      initialDocument={document}
      realtime={realtime}
    />
  );
}
