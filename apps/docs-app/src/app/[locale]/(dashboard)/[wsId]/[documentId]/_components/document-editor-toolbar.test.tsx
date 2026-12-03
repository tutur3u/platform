// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import common1 from '../../../../../../i18n/shell-messages/en.common-1.json';
import common2 from '../../../../../../i18n/shell-messages/en.common-2.json';
import common3 from '../../../../../../i18n/shell-messages/en.common-3.json';
import { DocumentEditorToolbar } from './document-editor-toolbar';

vi.mock('@/i18n/routing', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...props} />
  ),
}));
vi.mock('./docs-collaborators', () => ({ DocsCollaborators: () => null }));
vi.mock('./docs-markdown-actions', () => ({ DocsMarkdownActions: () => null }));
vi.mock('./document-delete-dialog', () => ({
  DocumentDeleteDialog: () => null,
}));

afterEach(cleanup);

it('gives the compact Back link the Sorbet breadcrumb slot for its touch target', () => {
  render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...en, common: { ...common1, ...common2, ...common3 } }}
    >
      <DocumentEditorToolbar
        wsId="ws"
        document={{
          id: 'd1',
          name: 'Plan',
          created_at: '2026-12-01T00:00:00Z',
        }}
        syncStatus={{ type: 'saved', message: '', timestamp: 0 }}
        editorRef={{ current: null }}
        content={null}
        readOnly={false}
        realtime={false}
        onRetry={() => {}}
        onRename={() => {}}
        onTyping={() => {}}
        onShare={() => {}}
        onDelete={() => {}}
      />
    </NextIntlClientProvider>
  );

  const nav = screen.getByRole('navigation', {
    name: en['docs-editor'].breadcrumb,
  });
  const back = screen.getByRole('link', { name: en['docs-markdown'].plural });
  expect(nav.contains(back)).toBe(true);
  expect(back.getAttribute('href')).toBe('/ws');
  // packages/ui/src/sorbet.css grows this slot to a 44px hit area on coarse pointers.
  expect(back.getAttribute('data-slot')).toBe('breadcrumb-link');
  // That area reaches 8px past the 28px chevron; with the wrapper's 4px gap,
  // the nav's 8px phone margin keeps the title clear of it.
  expect(nav.className.split(/\s+/)).toContain('max-sm:pointer-coarse:mr-2');
  // Only phones ellipsize the title; wider screens keep the input's own overflow.
  const title = screen.getByRole('textbox', {
    name: en.documents['document-name'],
  });
  expect(title.className.split(/\s+/)).toContain('max-sm:truncate');
  expect(title.className.split(/\s+/)).not.toContain('truncate');
  // Share is a Sorbet button, which the same rule already covers.
  expect(
    screen
      .getByRole('button', { name: common2.share })
      .getAttribute('data-slot')
  ).toBe('button');
});
