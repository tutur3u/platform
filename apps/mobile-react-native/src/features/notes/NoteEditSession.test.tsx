import React from 'react';
import { BackHandler, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Button, Text, TextField, ThemeProvider } from '../../ui';
import {
  DocumentLeaveConfirmDialog,
  DocumentSaveStatusBar,
} from '../documents/DocumentEditChrome';
import type { TipTapDocumentNode } from '../documents/editTypes';
import type {
  NoteSaveResult,
  NoteStoredContent,
  NoteUpdatePayload,
} from './editTypes';
import { useNoteEditSession } from './useNoteEditSession';

interface HarnessProps {
  scopeKey: string;
  noteId: string | null;
  locked: boolean;
  initialTitle: string;
  initialContent: NoteStoredContent;
  updatedAt?: string | null;
  hasEditorSurface?: boolean;
  offline?: boolean;
  canEdit?: boolean;
  onSave?: (noteId: string, body: NoteUpdatePayload) => Promise<NoteSaveResult>;
  onBack?: () => void;
}

function NoteSessionHarness({
  scopeKey,
  noteId,
  locked,
  initialTitle,
  initialContent,
  updatedAt = '2026-12-26T01:00:00Z',
  hasEditorSurface = false,
  offline = false,
  canEdit = true,
  omitCanEdit = false,
  onSave,
  onBack,
}: HarnessProps & { omitCanEdit?: boolean }) {
  const session = useNoteEditSession({
    scopeKey,
    noteId,
    locked,
    initialTitle,
    initialContent,
    updatedAt,
    hasEditorSurface,
    offline,
    ...(omitCanEdit ? {} : { canEdit }),
    onSave,
    onBack,
  });

  return (
    <ThemeProvider reducedMotion>
      <View>
        <Text testID="s-dirty">{String(session.isDirty)}</Text>
        <Text testID="s-body-readonly">{String(session.isBodyReadOnly)}</Text>
        <Text testID="s-readonly-reason">
          {session.bodyReadOnlyReason ?? 'none'}
        </Text>
        <Text testID="s-title-value">{session.title}</Text>
        <Text testID="s-body-value">{session.plainText}</Text>
        <Text testID="s-unmergeable-draft">
          {session.unmergeableBodyDraft ?? ''}
        </Text>
        <Text testID="s-model-json">
          {session.model.documentModel.kind === 'tiptap'
            ? JSON.stringify(session.model.documentModel.doc)
            : session.model.documentModel.text}
        </Text>

        <DocumentSaveStatusBar
          saveState={session.saveState}
          saveError={session.saveError}
          onRetrySave={session.save}
        />

        <TextField
          testID="s-title-input"
          value={session.title}
          onChangeText={session.setTitle}
          placeholder="Note title"
          editable={session.canEditTitle}
        />
        <TextField
          testID="s-plain-input"
          value={session.plainText}
          onChangeText={session.setPlainText}
          placeholder="Start writing..."
          editable={session.canEditBody}
        />

        <Button
          testID="s-save"
          label="Save"
          onPress={() => {
            void session.save();
          }}
        />
        <Button
          testID="s-discard-draft"
          label="Discard draft"
          onPress={session.discardUnmergeableBodyDraft}
        />
        <Button testID="s-back" label="Back" onPress={session.requestLeave} />
        <Button
          testID="s-toggle-check-0"
          label="Toggle 0"
          onPress={() => session.toggleChecklistItem(0)}
        />

        <DocumentLeaveConfirmDialog
          visible={session.leaveDialogOpen}
          onDiscard={session.confirmLeave}
          onCancel={session.cancelLeave}
        />
      </View>
    </ThemeProvider>
  );
}

const RICH_NOTE_WITH_UNKNOWN: TipTapDocumentNode = {
  type: 'doc',
  unknownMeta: { keep: 42 },
  content: [
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'Quarterly Plan' }],
    },
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Check link',
                  marks: [
                    {
                      type: 'link',
                      attrs: { href: 'https://example.com/plan' },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

describe('useNoteEditSession', () => {
  const base: HarnessProps = {
    scopeKey: 'acc-1:ws-1',
    noteId: 'note-1',
    locked: false,
    initialTitle: 'Original',
    initialContent: 'Plain body',
    updatedAt: '2026-12-26T01:00:00Z',
  };

  test('note with checklists, links, headings and unknown fields opens read-only and title save sends NO content', async () => {
    const onSave = jest.fn(
      async (
        _id: string,
        _body: NoteUpdatePayload
      ): Promise<NoteSaveResult> => ({
        status: 'saved',
        updatedAt: '2026-12-26T02:00:00Z',
      })
    );

    await render(
      <NoteSessionHarness
        {...base}
        initialContent={RICH_NOTE_WITH_UNKNOWN}
        hasEditorSurface
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('s-body-readonly')).toHaveTextContent('true');
    expect(screen.getByTestId('s-readonly-reason')).toHaveTextContent(
      'unsupported-formatting'
    );

    // Changing the title works and sends ONLY `{ title }`, never `content` or `base_updated_at`.
    await fireEvent.changeText(
      screen.getByTestId('s-title-input'),
      '  Renamed Plan  '
    );
    await fireEvent.press(screen.getByTestId('s-save'));
    await act(async () => {});

    expect(onSave).toHaveBeenCalledTimes(1);
    const [savedId, savedPayload] = onSave.mock.calls[0]!;
    expect(savedId).toBe('note-1');
    expect(savedPayload).toEqual({ title: 'Renamed Plan' });
    expect('content' in savedPayload).toBe(false);
    expect('base_updated_at' in savedPayload).toBe(false);
    expect(
      JSON.parse(screen.getByTestId('s-model-json').props.children)
    ).toEqual(RICH_NOTE_WITH_UNKNOWN);
  });

  test('plain note stays plain text when edited and saved', async () => {
    const onSave = jest.fn(async (): Promise<NoteSaveResult> => ({
      status: 'saved',
      updatedAt: '2026-12-26T02:00:00Z',
    }));

    await render(<NoteSessionHarness {...base} onSave={onSave} />);
    await fireEvent.changeText(
      screen.getByTestId('s-plain-input'),
      'Still plain text'
    );
    await fireEvent.press(screen.getByTestId('s-save'));
    await act(async () => {});

    expect(onSave).toHaveBeenCalledWith('note-1', {
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Still plain text' }],
          },
        ],
      },
    });
  });

  test('canEdit defaults to false when omitted', async () => {
    await render(<NoteSessionHarness {...base} omitCanEdit />);
    expect(screen.getByTestId('s-body-readonly')).toHaveTextContent('true');
    expect(screen.getByTestId('s-title-input').props.editable).toBe(false);
  });

  test('text typed into a plain note stays visible when formatting arrives, allows title-only save, and drops only when discarded', async () => {
    const onSave = jest.fn(async (): Promise<NoteSaveResult> => ({
      status: 'saved',
    }));
    const localBase = {
      scopeKey: 'u1:ws1',
      noteId: 'n1',
      locked: false,
      initialTitle: 'Plan',
      onSave,
    };
    const formattedHeading = {
      type: 'doc' as const,
      content: [
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'From the web' }],
        },
      ],
    };

    await render(<NoteSessionHarness {...localBase} initialContent="First" />);
    await fireEvent.changeText(screen.getByTestId('s-plain-input'), 'Second');
    await screen.rerender(
      <NoteSessionHarness
        {...localBase}
        initialContent={formattedHeading}
        updatedAt="2026-12-26T03:00:00Z"
      />
    );

    // Typed text stays visible in unmergeableBodyDraft and is not silently sent.
    expect(screen.getByTestId('s-unmergeable-draft')).toHaveTextContent(
      'Second'
    );
    await fireEvent.press(screen.getByTestId('s-save'));
    await act(async () => {});
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('s-dirty')).toHaveTextContent('true');

    // A title rename alone still saves without sending `content`, keeping the draft visible.
    await fireEvent.changeText(
      screen.getByTestId('s-title-input'),
      'Renamed Plan'
    );
    await fireEvent.press(screen.getByTestId('s-save'));
    await act(async () => {});
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('n1', { title: 'Renamed Plan' });
    expect(screen.getByTestId('s-unmergeable-draft')).toHaveTextContent(
      'Second'
    );
    expect(screen.getByTestId('s-dirty')).toHaveTextContent('true');

    // Only the person decides to drop the unmergeable body draft.
    await fireEvent.press(screen.getByTestId('s-discard-draft'));
    expect(screen.getByTestId('s-unmergeable-draft')).toHaveTextContent('');
    expect(screen.getByTestId('s-dirty')).toHaveTextContent('false');
  });

  test('locked note shows nothing, changes nothing, and never saves', async () => {
    const onSave = jest.fn(async (): Promise<NoteSaveResult> => ({
      status: 'saved',
    }));

    await render(
      <NoteSessionHarness
        {...base}
        locked
        initialTitle="Secret Title"
        initialContent="Secret Body"
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('s-title-value')).toHaveTextContent('');
    expect(screen.getByTestId('s-body-value')).toHaveTextContent('');
    expect(screen.getByTestId('s-dirty')).toHaveTextContent('false');

    await fireEvent.press(screen.getByTestId('s-save'));
    expect(onSave).not.toHaveBeenCalled();
  });

  test('double tap never saves twice and failed save retains typed text without leaking note text', async () => {
    let rejectSave: ((err: Error) => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<NoteSaveResult>((_, reject) => {
          rejectSave = reject;
        })
    );

    await render(<NoteSessionHarness {...base} onSave={onSave} />);
    await fireEvent.changeText(
      screen.getByTestId('s-plain-input'),
      'Private typed sentence'
    );
    await fireEvent.press(screen.getByTestId('s-save'));
    await fireEvent.press(screen.getByTestId('s-save'));

    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectSave?.(new Error('Raw server error: Private typed sentence'));
      await Promise.resolve();
    });

    expect(screen.getByTestId('s-body-value')).toHaveTextContent(
      'Private typed sentence'
    );
    expect(
      screen.getByText('Could not save this note. Your edits are still here.')
    ).toBeTruthy();
    expect(screen.queryByText(/Raw server error/)).toBeNull();
  });

  test('transient reload with no note keeps typed text, older answer after save is ignored, and scopeKey change resets', async () => {
    const onSave = jest.fn(async (): Promise<NoteSaveResult> => ({
      status: 'saved',
      updatedAt: '2026-12-26T02:00:00Z',
    }));

    await render(<NoteSessionHarness {...base} onSave={onSave} />);
    await fireEvent.changeText(
      screen.getByTestId('s-plain-input'),
      'Unsaved draft'
    );

    // Transient reload passes no note for a moment.
    await screen.rerender(
      <NoteSessionHarness
        {...base}
        noteId={null}
        initialTitle=""
        initialContent=""
        updatedAt={null}
        onSave={onSave}
      />
    );
    expect(screen.getByTestId('s-body-value')).toHaveTextContent(
      'Unsaved draft'
    );

    // Note returns -> typed text is still preserved.
    await screen.rerender(<NoteSessionHarness {...base} onSave={onSave} />);
    expect(screen.getByTestId('s-body-value')).toHaveTextContent(
      'Unsaved draft'
    );

    await fireEvent.press(screen.getByTestId('s-save'));
    await act(async () => {});

    // Answer older than the last save never replaces saved text.
    await screen.rerender(
      <NoteSessionHarness
        {...base}
        initialContent="Older server copy"
        updatedAt="2026-12-26T01:30:00Z"
        onSave={onSave}
      />
    );
    expect(screen.getByTestId('s-body-value')).toHaveTextContent(
      'Unsaved draft'
    );

    // Switching account/workspace scopeKey resets completely.
    await screen.rerender(
      <NoteSessionHarness
        {...base}
        scopeKey="acc-2:ws-9"
        initialTitle="Other Account"
        initialContent="Clean start"
        updatedAt="2026-12-26T01:00:00Z"
        onSave={onSave}
      />
    );
    expect(screen.getByTestId('s-body-value')).toHaveTextContent('Clean start');
    expect(screen.getByTestId('s-title-value')).toHaveTextContent(
      'Other Account'
    );
  });

  test('leaving with unsaved text asks first, including Android hardware back button', async () => {
    const onBack = jest.fn();
    let backCallback: (() => boolean) | undefined;
    const spy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        backCallback = handler as () => boolean;
        return { remove: jest.fn() };
      });

    await render(<NoteSessionHarness {...base} onBack={onBack} />);
    await fireEvent.changeText(
      screen.getByTestId('s-plain-input'),
      'Unsaved edits'
    );

    // Header back asks first.
    await fireEvent.press(screen.getByTestId('s-back'));
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByTestId('document-leave-dialog')).toBeTruthy();

    await fireEvent.press(screen.getByText('Cancel'));

    // Android hardware Back also opens the confirmation dialog.
    let handled = false;
    await act(async () => {
      handled = backCallback?.() ?? false;
    });
    expect(handled).toBe(true);
    expect(onBack).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText('Discard'));
    expect(onBack).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
