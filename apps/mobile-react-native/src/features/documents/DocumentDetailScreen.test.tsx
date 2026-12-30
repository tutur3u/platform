import React from 'react';
import { BackHandler } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { DocumentDetailScreen } from './DocumentDetailScreen';
import type { DocumentDetailData } from './types';

const initialDoc: DocumentDetailData = {
  id: 'doc-1',
  name: 'Q4 Launch Plan',
  displayTitle: 'Q4 Launch Plan',
  content: 'Initial scope details.',
  isPublic: false,
  ownerLabel: 'You',
  editedAtLabel: 'Dec 25, 09:00',
  syncState: 'queued',
};

const richTipTapJson = JSON.stringify({
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Intro paragraph' }] },
    {
      type: 'image',
      attrs: { src: 'https://cdn.example.com/a.png', width: 420 },
    },
    {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Cell 1' }],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Owner: ' },
        { type: 'mention', attrs: { id: 'u-1', label: 'Linh' } },
      ],
    },
    { type: 'paragraph', content: [{ type: 'text', text: 'Untouched outro' }] },
  ],
});

describe('DocumentDetailScreen', () => {
  test('asks before discarding unsaved edits even after tapping Done then Back', async () => {
    const onBack = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <DocumentDetailScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          document={initialDoc}
          onBack={onBack}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('document-mode-toggle'));
    await fireEvent.changeText(
      screen.getByTestId('document-content-input'),
      'Unsaved edits'
    );
    await fireEvent.press(screen.getByTestId('document-mode-toggle'));
    await fireEvent.press(screen.getByLabelText('Back'));

    expect(screen.getByTestId('document-discard-dialog')).toBeOnTheScreen();
    expect(onBack).not.toHaveBeenCalled();
  });

  test('preserves images, tables, mentions, and untouched TipTap blocks byte-for-byte when editing a text block', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const richDoc: DocumentDetailData = {
      ...initialDoc,
      id: 'doc-rich',
      content: richTipTapJson,
    };

    await render(
      <ThemeProvider reducedMotion>
        <DocumentDetailScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          document={richDoc}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('document-mode-toggle'));
    expect(screen.getByTestId('document-preserved-block-1')).toBeOnTheScreen();
    expect(screen.getByTestId('document-preserved-block-2')).toBeOnTheScreen();
    expect(screen.getByTestId('document-preserved-block-3')).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('document-block-input-0'),
      'Updated intro'
    );
    await fireEvent.press(screen.getByTestId('document-save-button'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0]?.[0] as { content: string };
    const parsedOriginal = JSON.parse(richTipTapJson) as { content: unknown[] };
    const parsedSaved = JSON.parse(saved.content) as { content: unknown[] };
    expect(parsedSaved.content[0]).toEqual({
      type: 'paragraph',
      content: [{ type: 'text', text: 'Updated intro' }],
    });
    expect(JSON.stringify(parsedSaved.content[1])).toBe(
      JSON.stringify(parsedOriginal.content[1])
    );
    expect(JSON.stringify(parsedSaved.content[2])).toBe(
      JSON.stringify(parsedOriginal.content[2])
    );
    expect(JSON.stringify(parsedSaved.content[3])).toBe(
      JSON.stringify(parsedOriginal.content[3])
    );
    expect(JSON.stringify(parsedSaved.content[4])).toBe(
      JSON.stringify(parsedOriginal.content[4])
    );
  });

  test('renders toggle-public refusal inside share sheet via describeError and resets state on scopeKey change', async () => {
    const onTogglePublic = jest.fn().mockResolvedValue(false);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <DocumentDetailScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          document={initialDoc}
          describeError={() => 'Public sharing is disabled in this workspace'}
          onTogglePublic={onTogglePublic}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('document-share-button'));
    await fireEvent(
      screen.getByTestId('document-public-switch'),
      'valueChange',
      true
    );
    expect(
      within(screen.getByTestId('document-share-error')).getByText(
        'Public sharing is disabled in this workspace'
      )
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <DocumentDetailScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          document={initialDoc}
          onTogglePublic={onTogglePublic}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('document-share-sheet')).toBeNull();
  });

  test('shows only general title and hides actions on no-permission even with cached doc', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <DocumentDetailScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          document={initialDoc}
          onSave={jest.fn()}
          onDelete={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Documents')).toBeOnTheScreen();
    expect(screen.queryByText('Q4 Launch Plan')).toBeNull();
    expect(screen.queryByTestId('document-mode-toggle')).toBeNull();
    expect(screen.queryByTestId('document-share-button')).toBeNull();
  });

  test('guards Android BackHandler on unsaved edits while editing and after tapping Done without overlapping modals', async () => {
    const onBack = jest.fn();
    let backListener: (() => boolean) | null = null;
    const addListenerSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        backListener = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return {
          remove: jest.fn(() => {
            backListener = null;
          }),
        };
      });

    try {
      await render(
        <ThemeProvider reducedMotion>
          <DocumentDetailScreen
            scopeKey="acc-1:ws-1"
            status="ready"
            document={initialDoc}
            onBack={onBack}
            onSave={jest.fn()}
          />
        </ThemeProvider>
      );

      expect(backListener).toBeNull();

      await fireEvent.press(screen.getByTestId('document-mode-toggle'));
      await fireEvent.changeText(
        screen.getByTestId('document-content-input'),
        'Unsaved edits'
      );
      expect(backListener).not.toBeNull();

      // Tapping Done switches to preview without popping a duplicate dialog, and Android back still guards unsaved edits.
      await fireEvent.press(screen.getByTestId('document-mode-toggle'));
      expect(screen.queryByTestId('document-discard-dialog')).toBeNull();
      expect(backListener).not.toBeNull();

      // Opening the share sheet yields Android back to the sheet modal.
      await fireEvent.press(screen.getByTestId('document-share-button'));
      expect(backListener).toBeNull();
      await fireEvent.press(screen.getByLabelText('Close'));
      expect(backListener).not.toBeNull();

      // Pressing Android back opens one discard confirmation dialog and yields back while it is open.
      await act(async () => {
        expect(backListener?.()).toBe(true);
      });
      expect(screen.getByTestId('document-discard-dialog')).toBeOnTheScreen();
      expect(backListener).toBeNull();
      expect(onBack).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByText('Discard'));
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      addListenerSpy.mockRestore();
    }
  });
});
