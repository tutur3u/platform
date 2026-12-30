import React from 'react';
import { View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text, ThemeProvider } from '../../ui';
import type { TipTapDocumentNode } from '../documents/editTypes';
import { NoteLinkDialog } from './NoteLinkDialog';
import { NoteRichEditorScreen } from './NoteRichEditorScreen';
import type {
  NoteEditorSurfaceProps,
  NoteSaveResult,
  NoteUpdatePayload,
} from './editTypes';
import type { NoteLinkOption } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);

const RICH_CHECKLIST_AND_LINKS_DOC: TipTapDocumentNode = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: 'Launch' }],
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
              content: [{ type: 'text', text: 'Verify build' }],
            },
          ],
        },
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Send release notes' }],
            },
          ],
        },
      ],
    },
    {
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: 'Project Handbook',
          marks: [
            {
              type: 'link',
              attrs: { href: 'https://docs.example.com/handbook' },
            },
          ],
        },
        {
          type: 'mention',
          attrs: {
            entityId: 'task-1',
            entityType: 'task',
            displayName: 'Visible Task',
            workspaceId: 'ws-1',
          },
        },
        {
          type: 'mention',
          attrs: {
            entityId: 'task-secret',
            entityType: 'task',
            displayName: 'Unauthorized Task',
            workspaceId: 'ws-1',
          },
        },
      ],
    },
  ],
};

const RICH_WITH_UNKNOWN_FIELDS: TipTapDocumentNode = {
  ...RICH_CHECKLIST_AND_LINKS_DOC,
  extraServerField: 'must-survive',
};

const HOST_LINKS: readonly NoteLinkOption[] = [
  {
    id: 'task-1',
    kind: 'task',
    title: 'Visible Task',
    url: 'https://tasks.tuturuuu.com/en/ws-1/tasks/task-1',
    workspaceId: 'ws-1',
    canView: true,
  },
];

const FULL_PERMISSIONS = {
  canView: true,
  canEdit: true,
  canArchive: true,
  canDelete: true,
  canViewLinks: true,
  canViewBoards: true,
  canCreateTasks: true,
} as const;

describe('NoteRichEditorScreen', () => {
  test('locked note shows nothing, mounts no editorSurface, and offers no action', async () => {
    const editorSurface = jest.fn((_props: NoteEditorSurfaceProps) => (
      <View testID="fake-surface" />
    ));

    const view = await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked
        status="ready"
        noteId="n-locked"
        initialTitle="Top Secret"
        initialContent="Sensitive body"
        editorSurface={editorSurface}
        onSave={jest.fn()}
        onDelete={jest.fn()}
      />
    );

    expect(view.toJSON()).toBeNull();
    expect(editorSurface).not.toHaveBeenCalled();
  });

  test('no-permission shows only general Notes title and zero note content or buttons', async () => {
    await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="no-permission"
        offline
        noteId="n-1"
        initialTitle="Private Title"
        initialContent="Private Content"
        onSave={jest.fn()}
        onToggleArchive={jest.fn()}
        onDelete={jest.fn()}
      />
    );

    expect(screen.getByText('Notes')).toBeTruthy();
    expect(screen.queryByText('Private Title')).toBeNull();
    expect(screen.queryByText('Private Content')).toBeNull();
    expect(screen.queryByTestId('note-save-button')).toBeNull();
    expect(screen.queryByTestId('note-delete')).toBeNull();
    expect(screen.queryByTestId('note-toggle-archive')).toBeNull();
  });

  test('covers loading, empty, error with retry, and offline states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="loading"
        noteId={null}
        canView
      />
    );
    expect(screen.getByLabelText('Loading')).toBeTruthy();

    await rerender(
      <ThemeProvider reducedMotion>
        <NoteRichEditorScreen
          scopeKey="acc-1:ws-1"
          locked={false}
          status="error"
          noteId={null}
          canView
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <NoteRichEditorScreen
          scopeKey="acc-1:ws-1"
          locked={false}
          status="ready"
          offline
          noteId="n-1"
          initialTitle="Cached Note"
          initialContent="Saved offline text"
          {...FULL_PERMISSIONS}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.getByTestId('note-body-plain-input').props.value).toBe(
      'Saved offline text'
    );
  });

  test('formatted note without editorSurface or with unknown fields opens read-only with reason, and title save sends NO content', async () => {
    const onSave = jest.fn(
      async (
        _id: string,
        _body: NoteUpdatePayload
      ): Promise<NoteSaveResult> => ({
        status: 'saved',
        updatedAt: '2026-12-26T02:00:00Z',
      })
    );

    await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="ready"
        noteId="n-rich"
        initialTitle="Old Title"
        initialContent={RICH_WITH_UNKNOWN_FIELDS}
        {...FULL_PERMISSIONS}
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('note-readonly-formatted-banner')).toBeTruthy();
    expect(screen.queryByTestId('note-body-plain-input')).toBeNull();
    expect(screen.queryByTestId('note-format-toolbar')).toBeNull();

    await fireEvent.changeText(
      screen.getByTestId('note-title-input'),
      'New Title'
    );
    await fireEvent.press(screen.getByTestId('note-save-button'));
    await act(async () => {});

    expect(onSave).toHaveBeenCalledTimes(1);
    const [, body] = onSave.mock.calls[0]!;
    expect(body).toEqual({ title: 'New Title' });
    expect('content' in body).toBe(false);
  });

  test('with editorSurface: checklist tap changes only that line, cursor task conversion picks exact line, links show host and only host workspace items', async () => {
    const onSave = jest.fn(async (): Promise<NoteSaveResult> => ({
      status: 'saved',
      updatedAt: '2026-12-26T02:00:00Z',
    }));
    const onOpenLink = jest.fn();
    const onCreateTask = jest.fn(async () => 'created-task-1');

    const logSpy = jest
      .spyOn(console, 'log')
      .mockImplementation(() => undefined);
    const warnSpy = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    const errSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="ready"
        noteId="n-2"
        workspaceId="ws-1"
        initialTitle="Launch Note"
        initialContent={RICH_CHECKLIST_AND_LINKS_DOC}
        cursorOffset={8}
        authorizedWorkspaceLinks={HOST_LINKS}
        taskBoards={[{ id: 'b-1', name: 'Product' }]}
        taskLists={[{ id: 'l-1', boardId: 'b-1', name: 'To Do' }]}
        {...FULL_PERMISSIONS}
        editorSurface={(props) => (
          <View testID="injected-tiptap-surface">
            <Text testID="surface-readonly">{String(props.readOnly)}</Text>
          </View>
        )}
        onSave={onSave}
        onOpenLink={onOpenLink}
        onCreateTask={onCreateTask}
      />
    );

    expect(screen.getByTestId('injected-tiptap-surface')).toBeTruthy();
    expect(screen.getByTestId('note-format-toolbar')).toBeTruthy();
    // Only Flutter's 9 actions exist (no document-only H1/align/divider controls).
    expect(screen.queryByTestId('note-format-bold')).toBeTruthy();
    expect(screen.queryByTestId('note-format-convertToTask')).toBeTruthy();
    expect(screen.queryByTestId('document-format-heading1')).toBeNull();

    // Workspace mentions show ONLY host-authorized item (`Visible Task`), never `Unauthorized Task`,
    // and its accessibility label names the linked thing.
    expect(screen.getByTestId('note-mention-task-task-1')).toBeTruthy();
    expect(
      screen.getByTestId('note-mention-task-task-1').props.accessibilityLabel
    ).toBe('Visible Task');
    expect(screen.queryByTestId('note-mention-task-task-secret')).toBeNull();

    // External link shows host and is NOT opened automatically.
    expect(screen.getByTestId('note-external-link-host-0')).toHaveTextContent(
      'Host: docs.example.com'
    );
    expect(onOpenLink).not.toHaveBeenCalled();

    // Tapping external link opens link dialog; tapping Open invokes callback.
    await fireEvent.press(screen.getByTestId('note-external-link-0'));
    expect(screen.getByTestId('note-link-dialog')).toBeTruthy();
    expect(screen.getByTestId('note-link-host')).toHaveTextContent(
      'Host: docs.example.com'
    );
    await fireEvent.press(screen.getByTestId('note-link-open-button'));
    expect(onOpenLink).toHaveBeenCalledWith(
      'https://docs.example.com/handbook'
    );

    // Tapping checklist item 0 toggles ONLY item 0.
    await fireEvent.press(screen.getByTestId('note-checklist-toggle-0'));
    expect(
      screen.getByTestId('note-checklist-toggle-0').props.accessibilityState
        .checked
    ).toBe(true);
    expect(
      screen.getByTestId('note-checklist-toggle-1').props.accessibilityState
        .checked
    ).toBe(false);

    // Cursor at offset 8 is inside the first checklist line ("Verify build").
    await fireEvent.press(screen.getByTestId('note-format-convertToTask'));
    expect(screen.getByTestId('note-task-conversion-sheet')).toBeTruthy();
    expect(screen.getAllByText('Verify build').length).toBeGreaterThan(0);

    // Privacy check: no note text in console logs or toolbar accessibility labels.
    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('note-format-bold').props.accessibilityLabel
    ).not.toContain('Verify build');

    logSpy.mockRestore();
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });

  test('NoteLinkDialog has real placeholders, rejects non-http(s), shows host, and resets on scopeKey change', async () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();

    const { rerender } = await wrap(
      <NoteLinkDialog
        scopeKey="acc-1:ws-1"
        noteId="n-1"
        locked={false}
        visible
        mode="insert"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    const textInput = screen.getByTestId('note-link-text-input');
    const urlInput = screen.getByTestId('note-link-url-input');
    expect(textInput.props.placeholder.length).toBeGreaterThan(0);
    expect(urlInput.props.placeholder.length).toBeGreaterThan(0);

    await fireEvent.changeText(urlInput, 'javascript:alert(1)');
    await fireEvent.press(screen.getByText('Insert'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(
      screen.getByText('Link not allowed: javascript:alert(1)')
    ).toBeTruthy();

    await fireEvent.changeText(textInput, 'Handbook');
    await fireEvent.changeText(urlInput, 'https://tuturuuu.com/docs');
    expect(screen.getByTestId('note-link-host')).toHaveTextContent(
      'Host: tuturuuu.com'
    );

    // Changing scopeKey clears draft and closes dialog.
    await rerender(
      <ThemeProvider reducedMotion>
        <NoteLinkDialog
          scopeKey="acc-2:ws-2"
          noteId="n-1"
          locked={false}
          visible
          mode="insert"
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      </ThemeProvider>
    );
    expect(onCancel).toHaveBeenCalled();
  });
});
