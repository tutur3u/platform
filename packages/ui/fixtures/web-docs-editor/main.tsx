import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import en from '../../../../apps/web/messages/en.json';
import vi from '../../../../apps/web/messages/vi.json';
import { DocumentEditor } from '../../../../apps/web/src/app/[locale]/(dashboard)/[wsId]/documents/[documentId]/document-editor';
import { Structure } from '../../src/components/ui/custom/structure';
import { TooltipProvider } from '../../src/components/ui/tooltip';
import './fixture.css';

// Web's Documents editor inside the real dashboard shell. Fictional data, no
// network. Query: ?theme=dark&locale=vi&behavior=hover|expanded|collapsed
// &open=1 (the hover panel or the phone drawer starts open).
const params = new URLSearchParams(location.search);
const locale = params.get('locale') === 'vi' ? 'vi' : 'en';
document.documentElement.lang = locale;
document.documentElement.classList.toggle(
  'dark',
  params.get('theme') === 'dark'
);
const behavior = params.get('behavior') ?? 'hover';
const overlay = behavior === 'hover';
const startsOpen = params.get('open') === '1' || behavior === 'expanded';

// Saves, citations and realtime stay pending: the fixture measures layout.
window.fetch = () => new Promise<Response>(() => {});

const paragraph = (n: number) => ({
  type: 'paragraph',
  content: [
    {
      type: 'text',
      text: `Paragraph ${n}. Workshop notes for the fixture document, long enough to wrap across the reading column and fill the page so the editor scrolls.`,
    },
  ],
});
const content = {
  type: 'doc',
  content: Array.from({ length: 40 }, (_, i) => paragraph(i + 1)),
};
const doc = {
  id: 'd1',
  name: 'WORKSHOP 4 | Fixture document',
  content: params.get('empty') === '1' ? { type: 'doc', content: [] } : content,
  is_public: false,
};

const links = ['Documents', 'Notes', 'Personal journal'];

function Shell() {
  const [collapsed, setCollapsed] = useState(!startsOpen);
  return (
    <Structure
      isCollapsed={collapsed}
      setIsCollapsed={setCollapsed}
      overlayOnExpand={overlay}
      hideSizeToggle={overlay}
      sidebarLabels={{ open: 'Open sidebar', close: 'Close sidebar' }}
      mobileHeader={<span data-fixture="mobile-title">Docs</span>}
      sidebarHeader={
        <div
          data-fixture="sidebar-header"
          className="flex h-9 w-full items-center gap-2 px-2"
        >
          <span className="size-7 shrink-0 rounded-md bg-foreground/10" />
          {collapsed || <span className="truncate">Fixture workspace</span>}
        </div>
      }
      sidebarContent={
        <nav className="flex flex-col gap-1 p-2">
          {links.map((label) => (
            <button
              key={label}
              type="button"
              className="truncate rounded-md px-2 py-2 text-left hover:bg-foreground/5"
            >
              {collapsed ? label.slice(0, 1) : label}
            </button>
          ))}
        </nav>
      }
      userPopover={
        <div data-fixture="account" className="truncate px-2 py-2">
          QA Member
        </div>
      }
    >
      <DocumentEditor
        documentId="d1"
        wsId="ws"
        initialDocument={doc as never}
      />
    </Structure>
  );
}

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

createRoot(document.getElementById('root') as HTMLElement).render(
  <QueryClientProvider client={client}>
    <NextIntlClientProvider
      locale={locale}
      messages={(locale === 'vi' ? vi : en) as never}
      onError={() => {}}
    >
      <TooltipProvider>
        <Shell />
      </TooltipProvider>
    </NextIntlClientProvider>
  </QueryClientProvider>
);
