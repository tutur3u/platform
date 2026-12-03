import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import en from '../../../../apps/docs-app/messages/en.json';
import vi from '../../../../apps/docs-app/messages/vi.json';
import enCommon1 from '../../../../apps/docs-app/src/i18n/shell-messages/en.common-1.json';
import enCommon2 from '../../../../apps/docs-app/src/i18n/shell-messages/en.common-2.json';
import enCommon3 from '../../../../apps/docs-app/src/i18n/shell-messages/en.common-3.json';
import viCommon1 from '../../../../apps/docs-app/src/i18n/shell-messages/vi.common-1.json';
import viCommon2 from '../../../../apps/docs-app/src/i18n/shell-messages/vi.common-2.json';
import viCommon3 from '../../../../apps/docs-app/src/i18n/shell-messages/vi.common-3.json';
import { DocumentEditor } from '../../../../apps/docs-app/src/app/[locale]/(dashboard)/[wsId]/[documentId]/_components/document-editor';
import { DocsHome } from '../../../../apps/docs-app/src/app/[locale]/(dashboard)/[wsId]/_components/docs-home';
import { docsKeys } from '../../../../apps/docs-app/src/app/[locale]/(dashboard)/[wsId]/_lib/queries';
import { documents, editorDocument, meetingEditorDocument } from './data';
import './fixture.css';

// Query: ?locale=vi&theme=dark&ui=sorbet&page=editor&doc=meeting&name=…
// &state=empty|loading|error&total=N&search=…&filter=…&sort=…&view=grid
// (the list reads its own options from the URL; `total` is the server count).
const params = new URLSearchParams(location.search);
const locale = params.get('locale') === 'vi' ? 'vi' : 'en';
document.documentElement.classList.toggle(
  'dark',
  params.get('theme') === 'dark'
);
if (params.get('ui') !== 'classic')
  document.documentElement.dataset.ui = 'sorbet';
const state = params.get('state');
const messages = {
  ...(locale === 'vi' ? vi : en),
  common:
    locale === 'vi'
      ? { ...viCommon1, ...viCommon2, ...viCommon3 }
      : { ...enCommon1, ...enCommon2, ...enCommon3 },
};

const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
  },
});
// No network: every list request stays pending or fails on purpose.
window.fetch = async () =>
  state === 'error'
    ? Response.json({ message: 'Server error' }, { status: 500 })
    : new Promise<Response>(() => {});
const search = params.get('search')?.trim() ?? '';
if (state !== 'loading' && state !== 'error') {
  const listed =
    state === 'empty'
      ? []
      : documents.filter((doc) =>
          (doc.name ?? '').toLowerCase().includes(search.toLowerCase())
        );
  client.setQueryData(docsKeys.list('ws', search), {
    documents: listed,
    total: Number(params.get('total')) || listed.length,
  });
}

function Page() {
  if (params.get('page') === 'editor')
    return (
      <DocumentEditor
        documentId="d1"
        wsId="ws"
        initialDocument={
          {
            ...(params.get('doc') === 'meeting'
              ? meetingEditorDocument
              : editorDocument),
            ...(params.get('name') ? { name: params.get('name') } : {}),
          } as never
        }
      />
    );
  return (
    <div className="p-4 md:p-6">
      <DocsHome
        wsId="ws"
        initial={{ search: 'unused', documents: [], total: 0 }}
      />
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <QueryClientProvider client={client}>
    <NextIntlClientProvider locale={locale} messages={messages as never}>
      <TooltipProvider>
        <Page />
      </TooltipProvider>
    </NextIntlClientProvider>
  </QueryClientProvider>
);
