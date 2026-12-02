// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('./mail-pdf-viewer', () => ({
  MailPdfViewer: ({
    url,
    onLoadError,
  }: {
    url: string;
    onLoadError: () => void;
  }) =>
    createElement(
      'button',
      {
        type: 'button',
        'data-url': url,
        onClick: onLoadError,
      },
      'Fail preview'
    ),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/internal-api', () => ({
  connectedMailRequest: vi.fn(),
  connectedMailPath: () => '/authorized-attachment',
}));

import { sanitizeMailHtml } from '@/lib/mail/html';

import { ConnectedMailReader } from './connected-mail-reader';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps HTML email in an isolated frame that cannot run scripts or load remote resources', () => {
  const message = {
    id: 'message',
    from: 'sender@example.test',
    subject: 'Subject',
    date: '',
    unread: false,
    starred: false,
    html: sanitizeMailHtml(
      '<p>Safe content</p><a href="https://example.test/verify">Verify</a><script>alert(1)</script>'
    ),
    to: ['me@example.test'],
  };
  render(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ConnectedMailReader, {
        workspaceId: 'personal',
        accountId: 'account',
        message,
        folder: 'inbox',
        onCompose: vi.fn(),
        onAction: vi.fn(),
        actionsPending: false,
        onSent: vi.fn(),
      })
    )
  );
  const frame = screen.getByTitle('connected_body');
  expect(frame.getAttribute('sandbox')).toBe(
    'allow-popups allow-popups-to-escape-sandbox'
  );
  for (const permission of [
    'allow-scripts',
    'allow-forms',
    'allow-same-origin',
  ])
    expect(frame.getAttribute('sandbox')).not.toContain(permission);
  expect(frame.getAttribute('srcdoc')).toContain('target="_blank"');
  expect(frame.getAttribute('srcdoc')).toContain('rel="noopener noreferrer"');
  expect(frame.getAttribute('srcdoc')).not.toContain('<script>');
  expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'");
  expect(frame.getAttribute('srcdoc')).toContain('img-src data:');
});

it.each([
  ['inbox', ''],
  ['drafts', '?draft=1'],
])('loads connected PDF previews only on demand in %s', (folder, suffix) => {
  vi.stubGlobal('__tuturuuuAppBase', '/mail');
  render(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ConnectedMailReader, {
        workspaceId: 'personal',
        accountId: 'account',
        message: {
          id: 'message',
          from: 'sender@example.test',
          subject: 'Subject',
          date: '',
          unread: false,
          starred: false,
          attachments: [
            {
              id: '0',
              filename: 'report.pdf',
              contentType: 'application/octet-stream',
              size: 8,
            },
            {
              id: '1',
              filename: 'data.zip',
              contentType: 'application/zip',
              size: 8,
            },
          ],
        },
        folder,
        onCompose: vi.fn(),
        onAction: vi.fn(),
        actionsPending: false,
        onSent: vi.fn(),
      })
    )
  );
  const href = '/mail/authorized-attachment' + suffix;
  expect(screen.queryByRole('button', { name: 'Fail preview' })).toBeNull();
  expect(
    screen
      .getByRole('link', { name: 'download_attachment' })
      .getAttribute('href')
  ).toBe(href);
  expect(
    screen.getByRole('link', { name: 'data.zip' }).getAttribute('href')
  ).toBe(href);
  fireEvent.click(screen.getByRole('button', { name: 'preview_attachment' }));
  const viewer = screen.getByRole('button', { name: 'Fail preview' });
  expect(viewer.getAttribute('data-url')).toBe(href);
  fireEvent.click(viewer);
  expect(screen.getByText('attachment_preview_failed')).toBeTruthy();
  expect(
    screen.getByRole('link', { name: 'download' }).getAttribute('href')
  ).toBe(href);
});
