import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import en from '../../../../apps/web/messages/en.json';
import vi from '../../../../apps/web/messages/vi.json';
import { DocsHome } from '../../../../apps/web/src/app/[locale]/(dashboard)/[wsId]/documents/list/docs-home';
import { docsKeys } from '../../../../apps/web/src/app/[locale]/(dashboard)/[wsId]/documents/list/queries';
import { documents } from './data';
import './fixture.css';

// Query: ?locale=vi&theme=dark&state=empty|loading|error&search=…&filter=…
// &sort=…&view=grid&team=1 (the list reads its own options from the URL).
const params = new URLSearchParams(location.search);
const locale = params.get('locale') === 'vi' ? 'vi' : 'en';
document.documentElement.classList.toggle(
  'dark',
  params.get('theme') === 'dark'
);
document.documentElement.dataset.ui = 'sorbet';
const state = params.get('state');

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
  client.setQueryData(docsKeys.list('ws-qa', search), {
    documents: listed,
    total: listed.length,
  });
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <QueryClientProvider client={client}>
    <NextIntlClientProvider
      locale={locale}
      messages={(locale === 'vi' ? vi : en) as never}
      timeZone="Asia/Ho_Chi_Minh"
    >
      <TooltipProvider>
        <div className="px-4 py-4 md:p-6">
          <DocsHome
            wsId="ws-qa"
            routeWsId="personal"
            personal={params.get('team') !== '1'}
            now={Date.now()}
            initial={null}
          />
        </div>
      </TooltipProvider>
    </NextIntlClientProvider>
  </QueryClientProvider>
);
