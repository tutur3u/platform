import React from 'react';
import { View } from 'react-native';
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
  onSave,
  onBack,
  latestSnapshot,
}: HarnessProps) {
  const session = useDocumentEditSession({
    scopeKey,
    documentId,
    initialName,
    initialContent,
    baseUpdatedAt,
    offline,
    canEdit,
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
          editable={!session.isReadOnly}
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

describe('useDocumentEditSession reloads', () => {
  const base = {
    scopeKey: 'acc-1:ws-1',
    documentId: 'doc-1',
    initialName: 'Plan',
    initialContent: 'First text',
    baseUpdatedAt: '2026-12-26T01:00:00Z',
  };

  test('a save keeps its text while the host still passes what was loaded before it', async () => {
    const onSave = jest.fn(async (): Promise<DocumentSaveResult> => ({
      status: 'saved',
      updatedAt: '2026-12-26T02:00:00Z',
    }));
    await render(<SessionHarness {...base} onSave={onSave} />);
    await fireEvent.changeText(
      screen.getByTestId('session-plain-input'),
      'Second text'
    );
    await fireEvent.press(screen.getByTestId('session-save-button'));
    await act(async () => {});

    expect(screen.getByTestId('session-body')).toHaveTextContent('Second text');
    expect(screen.getByTestId('session-dirty')).toHaveTextContent('false');

    // An answer from before the save changes nothing; a newer one counts.
    await screen.rerender(
      <SessionHarness
        {...base}
        initialContent="Old text"
        baseUpdatedAt="2026-12-26T01:30:00Z"
        onSave={onSave}
      />
    );
    expect(screen.getByTestId('session-body')).toHaveTextContent('Second text');
    await screen.rerender(
      <SessionHarness
        {...base}
        initialContent="Newest text"
        baseUpdatedAt="2026-12-26T03:00:00Z"
        onSave={onSave}
      />
    );
    expect(screen.getByTestId('session-body')).toHaveTextContent('Newest text');
  });

  test('going back to the first text while a save runs still counts as a change', async () => {
    let finish: ((result: DocumentSaveResult) => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<DocumentSaveResult>((resolve) => {
          finish = resolve;
        })
    );
    await render(<SessionHarness {...base} onSave={onSave} />);
    const input = () => screen.getByTestId('session-plain-input');
    await fireEvent.changeText(input(), 'Second text');
    await fireEvent.press(screen.getByTestId('session-save-button'));
    await fireEvent.changeText(input(), 'First text');
    await act(async () => {
      finish?.({ status: 'saved', updatedAt: '2026-12-26T02:00:00Z' });
    });

    expect(screen.getByTestId('session-dirty')).toHaveTextContent('true');
  });

  test('typed text stays while a reload passes no document, and only for this account', async () => {
    const onBack = jest.fn();
    await render(<SessionHarness {...base} onBack={onBack} />);
    await fireEvent.changeText(
      screen.getByTestId('session-plain-input'),
      'Not saved yet'
    );
    const gone = { documentId: null, initialName: '', initialContent: '' };
    await screen.rerender(
      <SessionHarness
        {...base}
        {...gone}
        baseUpdatedAt={null}
        onBack={onBack}
      />
    );
    await fireEvent.press(screen.getByTestId('session-back-button'));
    expect(onBack).not.toHaveBeenCalled();

    await screen.rerender(<SessionHarness {...base} onBack={onBack} />);
    expect(screen.getByTestId('session-body')).toHaveTextContent(
      'Not saved yet'
    );
    await screen.rerender(
      <SessionHarness {...base} scopeKey="acc-2:ws-1" onBack={onBack} />
    );
    expect(screen.getByTestId('session-body')).toHaveTextContent('First text');
  });

  test('reloadFromLatest records seen props and baseUpdatedAt so stale rerenders never overwrite the reloaded copy', async () => {
    const onSave = jest.fn(async (): Promise<DocumentSaveResult> => ({
      status: 'conflict',
      serverUpdatedAt: '2026-12-26T04:00:00Z',
    }));
    const staleDoc: DocumentStoredContent = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Old' }] },
      ],
    };

    await render(
      <SessionHarness
        {...base}
        initialContent={staleDoc}
        baseUpdatedAt="2026-12-26T01:00:00Z"
        onSave={onSave}
        latestSnapshot={{
          name: 'Latest Plan',
          content: 'Reloaded latest text',
          baseUpdatedAt: '2026-12-26T04:00:00Z',
        }}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('session-name-input'),
      'Local rename'
    );
    await fireEvent.press(screen.getByTestId('session-save-button'));
    await act(async () => {});
    await fireEvent.press(screen.getByText('Open latest version'));

    expect(screen.getByTestId('session-body')).toHaveTextContent(
      'Reloaded latest text'
    );

    // Rerender with a fresh object reference of the stale pre-reload props.
    await screen.rerender(
      <SessionHarness
        {...base}
        initialContent={{
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Old' }] },
          ],
        }}
        baseUpdatedAt={null}
        onSave={onSave}
      />
    );
    expect(screen.getByTestId('session-body')).toHaveTextContent(
      'Reloaded latest text'
    );
  });
});
