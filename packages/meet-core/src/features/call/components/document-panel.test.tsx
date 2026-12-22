// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  screen,
  within,
} from '@testing-library/react';
import type { Awareness, Y } from '@tuturuuu/realtime/documents';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { DOCUMENT_SURFACE_CLASS_NAME, DocumentEditor } from './document-panel';

vi.mock('@tuturuuu/realtime/channels', () => ({ RealtimeChannel: class {} }));
const providers = vi.hoisted(() => ({
  awareness: [] as Awareness[],
  full: undefined as ((full: boolean) => void) | undefined,
}));
vi.mock('@tuturuuu/realtime/documents', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@tuturuuu/realtime/documents')>();
  return {
    ...actual,
    CloudflareDocumentProvider: class {
      awareness: Awareness;
      constructor(
        doc: Y.Doc,
        _channel: unknown,
        connected: (value: boolean) => void,
        checkpoint: (value: string) => void,
        _failed: () => void,
        full: (value: boolean) => void
      ) {
        providers.full = full;
        this.awareness = new actual.Awareness(doc);
        providers.awareness.push(this.awareness);
        connected(true);
        checkpoint('deferred');
      }
      async destroy() {
        this.awareness.destroy();
      }
    },
  };
});
vi.mock('@tuturuuu/ui/text-editor/editor', () => ({
  RichTextEditor: ({
    toolbarLeadingContent,
    toolbarToolsLabel,
    allowCollaboration,
    yjsDoc,
    yjsProvider,
    className,
    fillHeight,
  }: {
    toolbarLeadingContent: ReactNode;
    toolbarToolsLabel: string;
    allowCollaboration?: boolean;
    yjsDoc?: unknown;
    yjsProvider?: unknown;
    className?: string;
    fillHeight?: boolean;
  }) => (
    <div
      data-testid="editor"
      data-shared={String(
        allowCollaboration === true && !!yjsDoc && !!yjsProvider
      )}
      data-surface={className}
      data-fill={String(fillHeight === true)}
    >
      <div role="toolbar">
        {toolbarLeadingContent}
        <button type="button">{toolbarToolsLabel}</button>
      </div>
    </div>
  ),
}));
afterEach(() => {
  cleanup();
  for (const state of providers.awareness.splice(0)) state.destroy();
});

it('places backup feedback in the editor toolbar without a padded title wrapper', () => {
  const initial: Parameters<typeof DocumentEditor>[0]['initial'] = {
    documentId: 'synthetic-document',
    revision: 0,
    endpoint: 'https://realtime.example.invalid',
    token: 'synthetic-test-token',
    role: 'editor',
    state: [],
    user: {
      id: 'synthetic-actor',
      user_metadata: { display_name: 'Participant' },
    },
  };
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TooltipProvider>
        <DocumentEditor meetingId="synthetic-room" initial={initial} />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  expect(screen.queryByText(messages.meet.collaboration.document)).toBeNull();
  expect(screen.getByTestId('editor').getAttribute('data-shared')).toBe('true');
  const toolbar = screen.getByRole('toolbar');
  expect(
    within(toolbar).getByRole('button', {
      name: messages.meet.collaboration.checkpoint_deferred,
    })
  ).toBeTruthy();
  expect(within(toolbar).getByRole('button', { name: 'Tools' })).toBeTruthy();
  // People in the document show in the activity header presence row instead.
  expect(within(toolbar).queryByLabelText('Participant')).toBeNull();
  const wrapper = screen.getByTestId('editor').parentElement;
  expect(wrapper?.className).not.toMatch(/\bp-4\b|\bpx-4\b/);
  expect(container.querySelector('section')?.className).not.toMatch(
    /\bp-4\b|\bpx-4\b/
  );
});

it('pads the writing surface itself, fills the panel and drops the focus ring', () => {
  const initial: Parameters<typeof DocumentEditor>[0]['initial'] = {
    documentId: 'synthetic-document',
    revision: 0,
    endpoint: 'https://realtime.example.invalid',
    token: 'synthetic-test-token',
    role: 'editor',
    state: [],
    user: {
      id: 'synthetic-actor',
      user_metadata: { display_name: 'Participant' },
    },
  };
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TooltipProvider>
        <DocumentEditor meetingId="synthetic-room" initial={initial} />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  const editor = screen.getByTestId('editor');
  expect(editor.getAttribute('data-fill')).toBe('true');
  expect(editor.getAttribute('data-surface')).toContain(
    DOCUMENT_SURFACE_CLASS_NAME
  );
  // Mira's server-published caret and selection take the purple token.
  expect(editor.getAttribute('data-surface')).toContain(
    '[&_.collaboration-carets__selection[data-user-id=mira]]:bg-dynamic-purple/20!'
  );
  // Horizontal and bottom padding live on the ProseMirror surface, not a frame.
  expect(DOCUMENT_SURFACE_CLASS_NAME).toMatch(/\bpx-6\b/);
  expect(DOCUMENT_SURFACE_CLASS_NAME).toMatch(/\bpb-\d+\b/);
  expect(DOCUMENT_SURFACE_CLASS_NAME).toMatch(/\boutline-none\b/);
  expect(DOCUMENT_SURFACE_CLASS_NAME).toMatch(/\bborder-0!/);
  // Wide panes keep a flush-left reading measure, by pane width only.
  // Exact tokens: a `\bw-full\b` pattern also matches `max-w-full`.
  const tokens = DOCUMENT_SURFACE_CLASS_NAME.split(/\s+/);
  expect(tokens).toContain('w-full');
  expect(tokens).toContain('@5xl:max-w-4xl');
  expect(DOCUMENT_SURFACE_CLASS_NAME).toMatch(/@5xl:max-w-4xl/);
  expect(DOCUMENT_SURFACE_CLASS_NAME).not.toMatch(/mx-auto/);
  expect(DOCUMENT_SURFACE_CLASS_NAME).not.toMatch(/(^|\s)(sm|md|lg|xl):/);
});

it('says a full document is not saving and warns before the page goes', () => {
  const initial: Parameters<typeof DocumentEditor>[0]['initial'] = {
    documentId: 'synthetic-document',
    revision: 0,
    endpoint: 'https://realtime.example.invalid',
    token: 'synthetic-test-token',
    role: 'editor',
    state: [],
    user: {
      id: 'synthetic-actor',
      user_metadata: { display_name: 'Participant' },
    },
  };
  const unsaved = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TooltipProvider>
        <DocumentEditor
          meetingId="synthetic-room"
          initial={initial}
          onUnsaved={unsaved}
        />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
  const leave = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(screen.queryByRole('alert')).toBeNull();
  expect(leave()).toBe(false);

  act(() => providers.full?.(true));
  expect(screen.getByRole('alert').textContent).toContain(
    messages.meet.collaboration.document_full
  );
  // Still editable: removing content is how the edits get saved.
  expect(screen.getByTestId('editor')).toBeTruthy();
  expect(unsaved).toHaveBeenLastCalledWith(true);
  expect(leave()).toBe(true);

  act(() => providers.full?.(false));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(unsaved).toHaveBeenLastCalledWith(false);
  expect(leave()).toBe(false);
});
