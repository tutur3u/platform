import React from 'react';
import { BackHandler, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Button, Text, TextField, ThemeProvider } from '../../ui';
import {
  DocumentLeaveConfirmDialog,
  DocumentSaveStatusBar,
} from './DocumentEditChrome';
import type {
  DocumentPatchBody,
  DocumentSaveResult,
  DocumentStoredContent,
  TipTapDocumentNode,
} from './editTypes';
import { useDocumentEditSession } from './useDocumentEditSession';

interface HarnessProps {
  scopeKey: string;
  documentId: string | null;
  initialName: string;
  initialContent: DocumentStoredContent;
  baseUpdatedAt?: string | null;
  offline?: boolean;
  canEdit?: boolean;
  onSave?: (
    documentId: string,
    body: DocumentPatchBody
  ) => Promise<DocumentSaveResult>;
  onBack?: () => void;
  latestSnapshot?: {
    name: string;
    content: DocumentStoredContent;
    baseUpdatedAt: string;
  };
}

function SessionHarness({
  scopeKey,
  documentId,
  initialName,
  initialContent,
  baseUpdatedAt = '2026-12-26T00:00:00Z',
  offline = false,
  canEdit = true,
  omitCanEdit = false,
  onSave,
  onBack,
  latestSnapshot,
}: HarnessProps & { omitCanEdit?: boolean }) {
  const session = useDocumentEditSession({
    scopeKey,
    documentId,
    initialName,
    initialContent,
    baseUpdatedAt,
    offline,
    ...(omitCanEdit ? {} : { canEdit }),
    onSave,
    onBack,
  });

  const bodyValue =
    session.model.kind === 'plain-text'
      ? session.model.text
      : JSON.stringify(session.model.doc);

  return (
    <ThemeProvider reducedMotion>
      <View>
        <Text testID="session-readonly">{String(session.isReadOnly)}</Text>
        <Text testID="session-dirty">{String(session.isDirty)}</Text>
        <Text testID="session-kind">{session.model.kind}</Text>
        <Text testID="session-body">{bodyValue}</Text>

        <DocumentSaveStatusBar
          saveState={session.saveState}
          saveError={session.saveError}
          isUnsupportedReadOnly={!session.isEditableDocument}
          onRetrySave={session.save}
          onOpenLatest={
            latestSnapshot
              ? () => session.reloadFromLatest(latestSnapshot)
              : undefined
          }
        />

        <TextField
          testID="session-name-input"
          value={session.name}
          onChangeText={session.setName}
          placeholder="Document title"
          editable={session.canEditTitle}
        />
        <TextField
          testID="session-plain-input"
          value={bodyValue}
          onChangeText={session.setPlainText}
          placeholder="Start writing..."
          editable={!session.isReadOnly}
        />

        <Button
          testID="session-save-button"
          label="Save"
          onPress={() => {
            void session.save();
          }}
        />
        <Button
          testID="session-back-button"
          label="Back"
          onPress={session.requestLeave}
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

const unsupportedDoc: TipTapDocumentNode = {
  type: 'doc',
  content: [
    {
      type: 'details',
      content: [
        { type: 'detailsSummary', content: [{ type: 'text', text: 'Toggle' }] },
      ],
    },
  ],
};

describe('useDocumentEditSession and DocumentEditChrome', () => {
  test('conflict never overwrites silently, keeps draft, blocks further saves, and clears only after opening latest', async () => {
    const onSave = jest
      .fn<Promise<DocumentSaveResult>, [string, DocumentPatchBody]>()
      .mockResolvedValue({
        status: 'conflict',
        serverUpdatedAt: '2026-12-26T01:00:00Z',
      });

    await render(
      <SessionHarness
        scopeKey="acc-1:ws-1"
        documentId="doc-1"
        initialName="Plan"
        initialContent="Initial text"
        onSave={onSave}
        latestSnapshot={{
          name: 'Plan v2',
          content: 'Server latest text',
          baseUpdatedAt: '2026-12-26T01:00:00Z',
        }}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('session-plain-input'),
      'My local draft'
    );
    await fireEvent.press(screen.getByTestId('session-save-button'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('doc-1', {
      content: 'My local draft',
      base_updated_at: '2026-12-26T00:00:00Z',
    });
    expect(
      screen.getByTestId('document-save-state-conflict')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('session-body')).toHaveTextContent(
      'My local draft'
    );

    // Trying to save again after conflict is refused — never overwrites silently.
    await fireEvent.press(screen.getByTestId('session-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);

    // Opening latest version resets the draft cleanly.
    await fireEvent.press(screen.getByText('Open latest version'));
    expect(screen.queryByTestId('document-save-state-conflict')).toBeNull();
    expect(screen.getByTestId('session-body')).toHaveTextContent(
      'Server latest text'
    );
  });

  test('failed save keeps everything and retries, and a second tap while saving never saves twice', async () => {
    let resolveFirst: ((res: DocumentSaveResult) => void) | null = null;
    const onSave = jest
      .fn<Promise<DocumentSaveResult>, [string, DocumentPatchBody]>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockResolvedValueOnce({
        status: 'saved',
        updatedAt: '2026-12-26T00:05:00Z',
      });

    await render(
      <SessionHarness
        scopeKey="acc-1:ws-1"
        documentId="doc-1"
        initialName="Spec"
        initialContent="Draft 1"
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('session-plain-input'),
      'Draft 1 edited'
    );

    // Rapid double tap sends only once.
    await fireEvent.press(screen.getByTestId('session-save-button'));
    await fireEvent.press(screen.getByTestId('session-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('document-save-state-saving')).toBeOnTheScreen();

    // First save fails: typed text stays intact.
    await act(async () => {
      resolveFirst?.({ status: 'failed', message: 'Network timeout' });
      await Promise.resolve();
    });
    expect(screen.getByTestId('document-save-state-failed')).toHaveTextContent(
      /Network timeout/
    );
    expect(screen.getByTestId('session-body')).toHaveTextContent(
      'Draft 1 edited'
    );
    expect(screen.getByTestId('session-dirty')).toHaveTextContent('true');

    // Retry succeeds and sends plain text (never TipTap JSON).
    await fireEvent.press(screen.getByText('Retry'));
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('document-save-state-saved')).toBeOnTheScreen();
    expect(screen.getByTestId('session-dirty')).toHaveTextContent('false');
  });

  test('shows offline state without losing edits', async () => {
    const onSave = jest.fn<
      Promise<DocumentSaveResult>,
      [string, DocumentPatchBody]
    >();

    await render(
      <SessionHarness
        scopeKey="acc-1:ws-1"
        documentId="doc-1"
        initialName="Offline Note"
        initialContent="Before offline"
        offline
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('session-plain-input'),
      'Typed offline'
    );
    await fireEvent.press(screen.getByTestId('session-save-button'));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('document-save-state-offline')).toBeOnTheScreen();
    expect(screen.getByTestId('session-body')).toHaveTextContent(
      'Typed offline'
    );
  });

  test('a late save answer for another document or scopeKey changes nothing', async () => {
    let resolveDoc1: ((res: DocumentSaveResult) => void) | null = null;
    const onSave = jest.fn<
      Promise<DocumentSaveResult>,
      [string, DocumentPatchBody]
    >(
      () =>
        new Promise((resolve) => {
          resolveDoc1 = resolve;
        })
    );

    const { rerender } = await render(
      <SessionHarness
        scopeKey="acc-1:ws-1"
        documentId="doc-1"
        initialName="Doc 1"
        initialContent="Body 1"
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('session-plain-input'),
      'Body 1 changed'
    );
    await fireEvent.press(screen.getByTestId('session-save-button'));

    // Switch to another document before doc-1 save completes.
    await rerender(
      <SessionHarness
        scopeKey="acc-1:ws-2"
        documentId="doc-2"
        initialName="Doc 2"
        initialContent="Body 2"
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('session-body')).toHaveTextContent('Body 2');
    expect(screen.getByTestId('session-dirty')).toHaveTextContent('false');

    // Late conflict/failure from doc-1 must not touch doc-2.
    await act(async () => {
      resolveDoc1?.({ status: 'conflict' });
      await Promise.resolve();
    });

    expect(screen.queryByTestId('document-save-state-conflict')).toBeNull();
    expect(screen.getByTestId('session-body')).toHaveTextContent('Body 2');
  });

  test('opens unsupported documents with read-only body, still allows title rename without sending content', async () => {
    const onSave = jest
      .fn<Promise<DocumentSaveResult>, [string, DocumentPatchBody]>()
      .mockResolvedValue({
        status: 'saved',
        updatedAt: '2026-12-26T02:00:00Z',
      });

    await render(
      <SessionHarness
        scopeKey="acc-1:ws-1"
        documentId="doc-unsupported"
        initialName="Web Doc"
        initialContent={unsupportedDoc}
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('session-readonly')).toHaveTextContent('true');
    expect(
      screen.getByTestId('document-readonly-unsupported-banner')
    ).toBeOnTheScreen();

    // Unchanged unsupported document does not save.
    await fireEvent.press(screen.getByTestId('session-save-button'));
    expect(onSave).not.toHaveBeenCalled();

    // Renaming the title sends only `{ name, base_updated_at }` without `content`.
    await fireEvent.changeText(
      screen.getByTestId('session-name-input'),
      'Renamed Web Doc'
    );
    await fireEvent.press(screen.getByTestId('session-save-button'));
    await act(async () => {});

    expect(onSave).toHaveBeenCalledTimes(1);
    const [, sentBody] = onSave.mock.calls[0]!;
    expect(sentBody).toEqual({
      name: 'Renamed Web Doc',
      base_updated_at: '2026-12-26T00:00:00Z',
    });
    expect('content' in sentBody).toBe(false);
    expect(screen.getByTestId('document-save-state-saved')).toBeOnTheScreen();
  });

  test('asks before leaving on Back and Android hardware Back, and keeps touched fields during fresh data hydration', async () => {
    const onBack = jest.fn();
    let backListener: (() => boolean) | null = null;
    const addListenerSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        backListener = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: jest.fn() };
      });

    const { rerender } = await render(
      <SessionHarness
        scopeKey="acc-1:ws-1"
        documentId="doc-1"
        initialName="Original title"
        initialContent="Original body"
        onSave={jest.fn()}
        onBack={onBack}
      />
    );

    // Edit body only; background refresh updates untouched title without wiping body.
    await fireEvent.changeText(
      screen.getByTestId('session-plain-input'),
      'Unsaved body'
    );
    await rerender(
      <SessionHarness
        scopeKey="acc-1:ws-1"
        documentId="doc-1"
        initialName="Refreshed title"
        initialContent="Server body"
        onSave={jest.fn()}
        onBack={onBack}
      />
    );
    expect(screen.getByTestId('session-name-input').props.value).toBe(
      'Refreshed title'
    );
    expect(screen.getByTestId('session-body')).toHaveTextContent(
      'Unsaved body'
    );

    // Leaving via Back asks first.
    await fireEvent.press(screen.getByTestId('session-back-button'));
    expect(screen.getByTestId('document-leave-dialog')).toBeOnTheScreen();
    expect(onBack).not.toHaveBeenCalled();

    // Cancel keeps user on screen.
    await fireEvent.press(screen.getByText('Cancel'));
    expect(screen.queryByTestId('document-leave-dialog')).toBeNull();

    // Android hardware Back also opens the confirmation dialog.
    await act(() => {
      expect(backListener?.()).toBe(true);
    });
    expect(screen.getByTestId('document-leave-dialog')).toBeOnTheScreen();

    // Confirming Discard leaves.
    await fireEvent.press(screen.getByText('Discard'));
    expect(onBack).toHaveBeenCalledTimes(1);

    addListenerSpy.mockRestore();
  });

  test('defaults canEdit to false when omitted and closes open leave dialog when permission is removed', async () => {
    const onSave = jest.fn<
      Promise<DocumentSaveResult>,
      [string, DocumentPatchBody]
    >();
    const onBack = jest.fn();

    await render(
      <SessionHarness
        scopeKey="acc-1:ws-1"
        documentId="doc-default"
        initialName="Read Only Default"
        initialContent="Initial"
        omitCanEdit
        onSave={onSave}
      />
    );
    expect(screen.getByTestId('session-readonly')).toHaveTextContent('true');

    const { rerender } = await render(
      <SessionHarness
        scopeKey="acc-1:ws-1"
        documentId="doc-1"
        initialName="Policy"
        initialContent="Initial"
        canEdit
        onSave={onSave}
        onBack={onBack}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('session-plain-input'),
      'Edited before permission revoked'
    );
    await fireEvent.press(screen.getByTestId('session-back-button'));
    expect(screen.getByTestId('document-leave-dialog')).toBeOnTheScreen();

    await rerender(
      <SessionHarness
        scopeKey="acc-1:ws-1"
        documentId="doc-1"
        initialName="Policy"
        initialContent="Initial"
        canEdit={false}
        onSave={onSave}
        onBack={onBack}
      />
    );

    expect(screen.getByTestId('session-readonly')).toHaveTextContent('true');
    expect(screen.queryByTestId('document-leave-dialog')).toBeNull();
    await fireEvent.press(screen.getByTestId('session-save-button'));
    expect(onSave).not.toHaveBeenCalled();
  });
});
