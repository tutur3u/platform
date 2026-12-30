import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { NoteEditorScreen } from './NoteEditorScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('NoteEditorScreen', () => {
  it('saves plain text title and body and locks during open promise', async () => {
    let resolveSave: (() => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { getByTestId } = await wrap(
      <NoteEditorScreen
        status="ready"
        initialNote={{ id: 'n-1', title: 'Old', body: 'Initial' }}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(getByTestId('note-title-input'), '  Updated  ');
    await fireEvent.changeText(
      getByTestId('note-body-input'),
      'Plain text body'
    );
    await fireEvent.press(getByTestId('note-save'));
    await fireEvent.press(getByTestId('note-save'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      id: 'n-1',
      title: 'Updated',
      body: 'Plain text body',
    });

    await act(async () => {
      resolveSave?.();
      await Promise.resolve();
    });

    await fireEvent.press(getByTestId('note-save'));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it('confirms deletion and preserves content while offline', async () => {
    const onDelete = jest.fn();
    const { getByTestId, getByText } = await wrap(
      <NoteEditorScreen
        status="ready"
        offline
        initialNote={{ id: 'n-2', title: 'Offline Note', body: 'Saved text' }}
        onSave={jest.fn()}
        onDelete={onDelete}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByTestId('note-body-input').props.value).toBe('Saved text');

    await fireEvent.press(getByTestId('note-delete'));
    expect(
      getByText('Delete this note permanently? This cannot be undone.')
    ).toBeTruthy();

    await fireEvent.press(getByText('Delete'));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('hydrates async note without clobbering edits, confirms dirty discard, and locks archive', async () => {
    const onBack = jest.fn();
    let resolveArchive!: () => void;
    const onToggleArchive = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveArchive = resolve;
        })
    );

    const { getByTestId, getByLabelText, rerender } = await wrap(
      <NoteEditorScreen status="loading" onSave={jest.fn()} onBack={onBack} />
    );

    await rerender(
      <ThemeProvider mode="light">
        <NoteEditorScreen
          status="ready"
          initialNote={{ id: 'n-9', title: 'Loaded Note', body: 'Body' }}
          onSave={jest.fn()}
          onToggleArchive={onToggleArchive}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    expect(getByTestId('note-title-input').props.value).toBe('Loaded Note');
    await fireEvent.changeText(getByTestId('note-title-input'), 'Edited Note');

    await rerender(
      <ThemeProvider mode="light">
        <NoteEditorScreen
          status="ready"
          initialNote={{ id: 'n-9', title: 'Server Refresh', body: 'Other' }}
          onSave={jest.fn()}
          onToggleArchive={onToggleArchive}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    expect(getByTestId('note-title-input').props.value).toBe('Edited Note');

    await fireEvent.press(getByTestId('note-toggle-archive'));
    await fireEvent.press(getByTestId('note-toggle-archive'));
    expect(onToggleArchive).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveArchive();
      await Promise.resolve();
    });

    await fireEvent.press(getByLabelText('Back'));
    expect(getByTestId('note-discard-dialog')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
  });
});
