import React from 'react';
import { View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text, ThemeProvider } from '../../ui';
import type { TipTapDocumentNode } from '../documents/editTypes';
import { NoteRichEditorScreen } from './NoteRichEditorScreen';
import type {
  NoteEditorCommand,
  NoteSaveResult,
  NoteUpdatePayload,
} from './editTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);

const FULL_PERMS = {
  canView: true,
  canEdit: true,
  canArchive: true,
  canDelete: true,
  canViewLinks: true,
  canViewBoards: true,
  canCreateTasks: true,
} as const;

const TASK_DOC: TipTapDocumentNode = {
  type: 'doc',
  content: [
    {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: false },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Ship release' }],
            },
          ],
        },
      ],
    },
  ],
};

describe('NoteRichEditorScreen fault regressions', () => {
  test('omitted permission props default to false and show no-permission with no record data', async () => {
    await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="ready"
        noteId="n-1"
        initialTitle="Secret Title"
        initialContent="Secret Body"
        onSave={jest.fn()}
        onDelete={jest.fn()}
        onToggleArchive={jest.fn()}
      />
    );

    expect(screen.getByText('Notes')).toBeTruthy();
    expect(screen.queryByText('Secret Title')).toBeNull();
    expect(screen.queryByText('Secret Body')).toBeNull();
    expect(screen.queryByTestId('note-save-button')).toBeNull();
    expect(screen.queryByTestId('note-delete')).toBeNull();
  });

  test('noteId === null requires an existing note and renders empty state instead of New note with locked inputs', async () => {
    await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="ready"
        noteId={null}
        {...FULL_PERMS}
      />
    );

    expect(screen.getByText('Notes')).toBeTruthy();
    expect(screen.queryByText('New note')).toBeNull();
    expect(screen.queryByTestId('note-title-input')).toBeNull();
    expect(screen.queryByTestId('note-save-button')).toBeNull();
  });

  test('revoking permission unmounts open leave and delete dialogs immediately with no title leak', async () => {
    const onBack = jest.fn();
    const { rerender } = await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="ready"
        noteId="n-1"
        initialTitle="Confidential Plan"
        initialContent="Initial"
        {...FULL_PERMS}
        onBack={onBack}
        onDelete={jest.fn()}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('note-body-plain-input'),
      'Unsaved'
    );
    await fireEvent.press(screen.getByLabelText('Back'));
    expect(screen.getByTestId('document-leave-dialog')).toBeTruthy();

    await rerender(
      <ThemeProvider reducedMotion>
        <NoteRichEditorScreen
          scopeKey="acc-1:ws-1"
          locked={false}
          status="ready"
          noteId="n-1"
          initialTitle="Confidential Plan"
          initialContent="Initial"
          canView={false}
          onBack={onBack}
          onDelete={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('document-leave-dialog')).toBeNull();
    expect(screen.queryByTestId('note-delete-dialog')).toBeNull();
    expect(screen.queryByText(/Confidential Plan/)).toBeNull();
  });

  test('Done stays in edit mode when offline or save fails, and leaves only after save succeeds', async () => {
    const onSave = jest
      .fn<Promise<NoteSaveResult>, [string, NoteUpdatePayload]>()
      .mockResolvedValueOnce({ status: 'failed' })
      .mockResolvedValueOnce({
        status: 'saved',
        updatedAt: '2026-12-26T04:00:00Z',
      });

    await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="ready"
        noteId="n-rich"
        workspaceId="ws-1"
        initialTitle="Spec"
        initialContent={TASK_DOC}
        {...FULL_PERMS}
        editorSurface={(props) => (
          <View testID="surface">
            <Text testID="surface-readonly">{String(props.readOnly)}</Text>
          </View>
        )}
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('surface-readonly')).toHaveTextContent('false');
    await fireEvent.press(screen.getByTestId('note-checklist-toggle-0'));

    // First Done attempt fails -> stays in edit mode.
    await fireEvent.press(screen.getByTestId('note-edit-toggle'));
    await act(async () => {});
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('surface-readonly')).toHaveTextContent('false');
    expect(screen.getByTestId('note-format-toolbar')).toBeTruthy();

    // Second Done attempt succeeds -> leaves edit mode.
    await fireEvent.press(screen.getByTestId('note-edit-toggle'));
    await act(async () => {});
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('surface-readonly')).toHaveTextContent('true');
  });

  test('failed archive and delete actions display sanitized errors without leaking raw error text', async () => {
    const onToggleArchive = jest.fn(async () => {
      throw new Error('secret raw archive error');
    });
    const onDelete = jest.fn(async () => {
      throw new Error('secret raw delete error');
    });

    await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="ready"
        noteId="n-1"
        initialTitle="Daily"
        initialContent="Body"
        {...FULL_PERMS}
        onToggleArchive={onToggleArchive}
        onDelete={onDelete}
      />
    );

    await fireEvent.press(screen.getByTestId('note-toggle-archive'));
    await act(async () => {});
    expect(screen.getByTestId('note-action-error')).toBeTruthy();
    expect(screen.queryByText(/secret raw archive error/)).toBeNull();

    await fireEvent.press(screen.getByTestId('note-delete'));
    await fireEvent.press(screen.getByText('Delete'));
    await act(async () => {});
    expect(screen.getByTestId('note-delete-error')).toBeTruthy();
    expect(screen.queryByText(/secret raw delete error/)).toBeNull();
  });

  test('task conversion ignores late answers after note switch, dispatches no duplicate editor command, and is disabled on plain-text notes', async () => {
    // Plain-text note hides convert button.
    const { unmount } = await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="ready"
        noteId="n-plain"
        workspaceId="ws-1"
        initialTitle="Plain"
        initialContent="- [ ] Plain item"
        {...FULL_PERMS}
        onCreateTask={jest.fn()}
      />
    );
    expect(screen.queryByTestId('note-checklist-convert-0')).toBeNull();
    await unmount();

    // Rich note: late answer after switching notes must not touch the second note,
    // and successful conversion replaces once without emitting replace-checklist-with-task.
    let resolveCreate: ((id: string) => void) | undefined;
    const onCreateTask = jest.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveCreate = resolve;
        })
    );
    const seenCommands: NoteEditorCommand[] = [];

    const { rerender } = await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="ready"
        noteId="n-a"
        workspaceId="ws-1"
        initialTitle="Note A"
        initialContent={TASK_DOC}
        taskBoards={[{ id: 'b-1', name: 'Board' }]}
        taskLists={[{ id: 'l-1', boardId: 'b-1', name: 'List' }]}
        {...FULL_PERMS}
        editorSurface={(props) => {
          if (props.pendingCommand) seenCommands.push(props.pendingCommand);
          return <Text testID="doc-json">{JSON.stringify(props.doc)}</Text>;
        }}
        onCreateTask={onCreateTask}
      />
    );

    await fireEvent.press(screen.getByTestId('note-checklist-convert-0'));
    await fireEvent.press(screen.getByText('Create task'));

    // Switch to another note before task creation finishes.
    await rerender(
      <ThemeProvider reducedMotion>
        <NoteRichEditorScreen
          scopeKey="acc-1:ws-2"
          locked={false}
          status="ready"
          noteId="n-b"
          workspaceId="ws-2"
          initialTitle="Note B"
          initialContent={TASK_DOC}
          taskBoards={[{ id: 'b-1', name: 'Board' }]}
          taskLists={[{ id: 'l-1', boardId: 'b-1', name: 'List' }]}
          {...FULL_PERMS}
          editorSurface={(props) => {
            if (props.pendingCommand) seenCommands.push(props.pendingCommand);
            return <Text testID="doc-json">{JSON.stringify(props.doc)}</Text>;
          }}
          onCreateTask={onCreateTask}
        />
      </ThemeProvider>
    );

    await act(async () => {
      resolveCreate?.('late-task-id');
      await Promise.resolve();
    });

    expect(screen.getByTestId('doc-json').props.children).not.toContain(
      'late-task-id'
    );
    expect(
      seenCommands.filter((c) => c.kind === 'replace-checklist-with-task')
    ).toHaveLength(0);
  });

  test('own-workspace file link opens through host while disallowed link is refused with a message showing the address', async () => {
    const onOpenWorkspaceFileLink = jest.fn();
    const onOpenLink = jest.fn();
    const docWithFileLink: TipTapDocumentNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Contract PDF',
              marks: [
                {
                  type: 'link',
                  attrs: {
                    href: '/api/v1/workspaces/ws-1/storage/share?path=contract.pdf',
                  },
                },
              ],
            },
          ],
        },
      ],
    };

    let triggerSurfaceLink: ((href: string) => void) | undefined;
    await wrap(
      <NoteRichEditorScreen
        scopeKey="acc-1:ws-1"
        locked={false}
        status="ready"
        noteId="n-links"
        workspaceId="ws-1"
        initialTitle="Links"
        initialContent={docWithFileLink}
        {...FULL_PERMS}
        editorSurface={(props) => {
          triggerSurfaceLink = (href: string) =>
            props.onPressLink?.({
              key: 'k',
              text: 'Bad',
              href,
              host: null,
              displayTarget: href,
              scheme: 'https',
              start: 0,
              length: 3,
            });
          return <View testID="surface" />;
        }}
        onOpenLink={onOpenLink}
        onOpenWorkspaceFileLink={onOpenWorkspaceFileLink}
      />
    );

    await fireEvent.press(screen.getByTestId('note-external-link-0'));
    await fireEvent.press(screen.getByTestId('note-link-open-button'));
    expect(onOpenWorkspaceFileLink).toHaveBeenCalledWith(
      '/api/v1/workspaces/ws-1/storage/share?path=contract.pdf'
    );

    // Trying to open another workspace's file link is refused with the address shown.
    await act(async () => {
      triggerSurfaceLink?.(
        '/api/v1/workspaces/ws-other/storage/share?path=x.pdf'
      );
    });
    expect(onOpenLink).not.toHaveBeenCalled();
    expect(screen.getByTestId('note-link-refused-banner')).toHaveTextContent(
      /Link not allowed: \/api\/v1\/workspaces\/ws-other\/storage\/share\?path=x\.pdf/
    );
  });
});
