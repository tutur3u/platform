import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Editor, JSONContent } from '@tiptap/react';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import en from '../../../../apps/docs-app/messages/en.json';
import vi from '../../../../apps/docs-app/messages/vi.json';
import { RichTextEditor } from '../../src/components/ui/text-editor/editor';
import {
  ToolbarLabelsProvider,
  toolbarLabelsFrom,
} from '../../src/components/ui/text-editor/toolbar-labels';
import { TooltipProvider } from '../../src/components/ui/tooltip';
import './fixture.css';

// The shared editor with every block kind the interaction checks touch.
// Fictional content, no network. Query: ?theme=dark&locale=vi
const params = new URLSearchParams(location.search);
const locale = params.get('locale') === 'vi' ? 'vi' : 'en';
const messages = locale === 'vi' ? vi : en;
document.documentElement.lang = locale;
document.documentElement.classList.toggle(
  'dark',
  params.get('theme') === 'dark'
);
window.fetch = () => new Promise<Response>(() => {});

const text = (value: string): JSONContent[] => [{ type: 'text', text: value }];
const paragraph = (value: string): JSONContent => ({
  type: 'paragraph',
  content: text(value),
});
const heading = (level: number, value: string): JSONContent => ({
  type: 'heading',
  attrs: { level },
  content: text(value),
});
const item = (value: string, ...nested: JSONContent[]): JSONContent => ({
  type: 'listItem',
  content: [paragraph(value), ...nested],
});
const cell = (type: string, value: string): JSONContent => ({
  type,
  content: [paragraph(value)],
});

const content: JSONContent = {
  type: 'doc',
  content: [
    heading(1, 'Strategic planning'),
    paragraph('Opening paragraph for the fixture document.'),
    heading(2, 'Goals'),
    {
      type: 'bulletList',
      content: [
        item('First goal'),
        item('Second goal', {
          type: 'bulletList',
          content: [item('Nested goal')],
        }),
      ],
    },
    paragraph('Between lists'),
    { type: 'bulletList', content: [item('Third goal')] },
    heading(3, 'Steps'),
    {
      type: 'orderedList',
      content: [item('Step one'), item('Step two')],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [paragraph('Write the brief')],
        },
      ],
    },
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [cell('tableHeader', 'Name'), cell('tableHeader', 'Owner')],
        },
        {
          type: 'tableRow',
          content: [cell('tableCell', 'Launch'), cell('tableCell', 'Ana')],
        },
      ],
    },
    paragraph('Closing paragraph.'),
    {
      type: 'details',
      content: [
        { type: 'detailsSummary', content: text('Toggle title') },
        { type: 'detailsContent', content: [paragraph('Toggle body')] },
      ],
    },
  ],
};

declare global {
  interface Window {
    fixtureEditor?: Editor;
  }
}

const queryClient = new QueryClient();
const labels = toolbarLabelsFrom(
  (key) => (messages['docs-app'].toolbar as Record<string, string>)[key] ?? key
);

createRoot(document.getElementById('root') as HTMLElement).render(
  <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <main className="mx-auto max-w-3xl px-16 py-10">
          <ToolbarLabelsProvider labels={labels} slashCommands>
            <RichTextEditor
              content={content}
              onEditorReady={(editor) => {
                window.fixtureEditor = editor ?? undefined;
              }}
              className="border-0 px-4"
            />
          </ToolbarLabelsProvider>
        </main>
      </TooltipProvider>
    </QueryClientProvider>
  </NextIntlClientProvider>
);
