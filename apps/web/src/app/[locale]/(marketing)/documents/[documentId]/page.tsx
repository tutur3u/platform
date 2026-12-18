import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import {
  getClientMessages,
  PUBLIC_DOCUMENT_READER_MESSAGE_PATHS,
} from '@/i18n/client-messages';
import { defaultLocale, type Locale, supportedLocales } from '@/i18n/routing';
import DocumentPageContent from './document-content';
import { PUBLIC_DOCUMENT_COLUMNS } from './public-document';

export const metadata: Metadata = {
  title: 'Document Preview',
  description: 'Review an example Tuturuuu document shared from the platform.',
};

interface Props {
  params: Promise<{
    locale: string;
    documentId: string;
  }>;
}

const getDocument = async (documentId: string) => {
  const sbAdmin = await createAdminClient();

  const { data, error } = await sbAdmin
    .from('workspace_documents')
    .select(PUBLIC_DOCUMENT_COLUMNS)
    .eq('id', documentId)
    .eq('is_public', true)
    .single();

  if (error) {
    console.error('Error:', error);
    notFound();
  }

  if (!data) {
    console.error('Document not found');
    notFound();
  }

  return data;
};

export default async function PublicDocumentPage({ params }: Props) {
  const { locale, documentId } = await params;
  if (!documentId) notFound();

  const [document, messages] = await Promise.all([
    getDocument(documentId),
    getMessages(),
  ]);
  return (
    <NextIntlClientProvider
      locale={
        supportedLocales.includes(locale as Locale)
          ? (locale as Locale)
          : defaultLocale
      }
      messages={getClientMessages(
        messages,
        PUBLIC_DOCUMENT_READER_MESSAGE_PATHS
      )}
    >
      <DocumentPageContent document={document} />
    </NextIntlClientProvider>
  );
}
