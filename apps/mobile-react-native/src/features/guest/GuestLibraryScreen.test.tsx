import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { GuestLibraryScreen } from './GuestLibraryScreen';
import type { GuestLibraryRecord } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const LESSONS: readonly GuestLibraryRecord[] = [
  {
    id: 'l-1',
    kind: 'education',
    title: 'Intro to Linear Algebra',
    group: 'Math 101',
    body: 'Vectors and spans',
    done: true,
    updatedAtLabel: 'Dec 25',
    extraFields: { localOrder: 4 },
  },
];

describe('GuestLibraryScreen', () => {
  it('renders education progress, requires body for chat drafts, and preserves extraFields on save', async () => {
    const onSaveItem = jest.fn();
    const screen = await renderWithTheme(
      <GuestLibraryScreen
        scopeKey="guest:1"
        kind="education"
        items={LESSONS}
        onSaveItem={onSaveItem}
        onToggleDone={jest.fn()}
      />
    );

    expect(screen.getByTestId('guest-library-progress')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('guest-library-row-l-1'));
    await fireEvent.changeText(
      screen.getByTestId('guest-library-title'),
      'Vectors 101'
    );
    await fireEvent.press(screen.getByTestId('guest-library-save'));

    expect(onSaveItem).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'l-1',
        title: 'Vectors 101',
        done: true,
        extraFields: { localOrder: 4 },
      })
    );

    await screen.rerender(
      <ThemeProvider>
        <GuestLibraryScreen
          scopeKey="guest:1"
          kind="chat"
          items={[]}
          onSaveItem={onSaveItem}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('guest-library-create'));
    expect(screen.queryByTestId('guest-library-group')).toBeNull();
    await fireEvent.changeText(
      screen.getByTestId('guest-library-title'),
      'Quick note'
    );
    await fireEvent.press(screen.getByTestId('guest-library-save'));
    expect(onSaveItem).toHaveBeenCalledTimes(1);
  });

  it('opens an empty form when creating a second library item after saving the first', async () => {
    const onSaveItem = jest.fn();
    const screen = await renderWithTheme(
      <GuestLibraryScreen
        scopeKey="guest:1"
        kind="drive"
        items={[]}
        onSaveItem={onSaveItem}
      />
    );

    // Create first item
    await fireEvent.press(screen.getByTestId('guest-library-create'));
    await fireEvent.changeText(
      screen.getByTestId('guest-library-title'),
      'first.txt'
    );
    await fireEvent.changeText(
      screen.getByTestId('guest-library-group'),
      'notes'
    );
    await fireEvent.changeText(
      screen.getByTestId('guest-library-body'),
      'First body'
    );
    await fireEvent.press(screen.getByTestId('guest-library-save'));

    expect(onSaveItem).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('guest-library-sheet')).toBeNull();

    // Create second item: must open empty, not prefilled with first item's text
    await fireEvent.press(screen.getByTestId('guest-library-create'));
    expect(screen.getByTestId('guest-library-title').props.value).toBe('');
    expect(screen.getByTestId('guest-library-group').props.value).toBe('');
    expect(screen.getByTestId('guest-library-body').props.value).toBe('');
  });

  it('confirms discard when closing a dirty editor sheet and locks dismiss while saving', async () => {
    const en = getMessages('en');
    let rejectSave!: (reason: Error) => void;
    const onSaveItem = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );

    const screen = await renderWithTheme(
      <GuestLibraryScreen
        scopeKey="guest:1"
        kind="cms"
        items={[]}
        onSaveItem={onSaveItem}
      />
    );

    await fireEvent.press(screen.getByTestId('guest-library-create'));
    await fireEvent.changeText(
      screen.getByTestId('guest-library-title'),
      'Draft article'
    );

    // Closing while dirty prompts discard
    const closeButtons = screen.getAllByLabelText(en.commonClose);
    await fireEvent.press(closeButtons[closeButtons.length - 1]!);
    expect(screen.getByTestId('guest-library-discard-dialog')).toBeTruthy();

    await fireEvent.press(
      within(screen.getByTestId('guest-library-discard-dialog')).getByText(
        en.commonCancel
      )
    );
    expect(screen.getByTestId('guest-library-title').props.value).toBe(
      'Draft article'
    );

    // Start async save: dismiss is blocked and double-save sends once
    await fireEvent.press(screen.getByTestId('guest-library-save'));
    await fireEvent.press(screen.getByTestId('guest-library-save'));
    expect(onSaveItem).toHaveBeenCalledTimes(1);

    const lockedCloseButtons = screen.getAllByLabelText(en.commonClose);
    await fireEvent.press(lockedCloseButtons[lockedCloseButtons.length - 1]!);
    expect(screen.queryByTestId('guest-library-discard-dialog')).toBeNull();
    expect(screen.getByTestId('guest-library-sheet')).toBeTruthy();

    // Failure shows error inside sheet and preserves typed draft
    await act(async () => {
      rejectSave(new Error('write error'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('guest-library-save-error')).toBeTruthy();
    expect(screen.getByTestId('guest-library-title').props.value).toBe(
      'Draft article'
    );

    // Now closing while dirty and confirming Discard closes the sheet
    const afterErrorClose = screen.getAllByLabelText(en.commonClose);
    await fireEvent.press(afterErrorClose[afterErrorClose.length - 1]!);
    await fireEvent.press(
      within(screen.getByTestId('guest-library-discard-dialog')).getByText(
        en.guestDiscardAction
      )
    );
    expect(screen.queryByTestId('guest-library-sheet')).toBeNull();
  });

  it('confirms delete with record name, locks actions mid-delete, and keeps items on delete error', async () => {
    const en = getMessages('en');
    let rejectDelete!: (reason: Error) => void;
    const onDeleteItem = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectDelete = reject;
        })
    );

    const screen = await renderWithTheme(
      <GuestLibraryScreen
        scopeKey="guest:1"
        kind="education"
        items={LESSONS}
        onSaveItem={jest.fn()}
        onDeleteItem={onDeleteItem}
      />
    );

    await fireEvent.press(screen.getByTestId('guest-library-delete-l-1'));
    const dialog = screen.getByTestId('guest-library-delete-dialog');
    expect(within(dialog).getByText('Intro to Linear Algebra')).toBeTruthy();

    await fireEvent.press(within(dialog).getByText(en.commonDelete));
    expect(onDeleteItem).toHaveBeenCalledWith('l-1');

    // Actions and Cancel are locked while delete is in flight
    expect(
      screen.getByTestId('guest-library-create').props.accessibilityState
        ?.disabled
    ).toBe(true);
    expect(
      screen.getByTestId('guest-library-row-l-1').props.accessibilityState
        ?.disabled
    ).toBe(true);
    await fireEvent.press(within(dialog).getByText(en.commonCancel));
    expect(screen.getByTestId('guest-library-delete-dialog')).toBeTruthy();

    await act(async () => {
      rejectDelete(new Error('storage locked'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('guest-library-delete-error')).toBeTruthy();
    expect(screen.getByTestId('guest-library-row-l-1')).toBeTruthy();
  });

  it('clears search, open editor sheet, and draft when scopeKey changes', async () => {
    const screen = await renderWithTheme(
      <GuestLibraryScreen
        scopeKey="guest:1"
        kind="education"
        items={LESSONS}
        onSaveItem={jest.fn()}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('guest-library-search'),
      'Linear'
    );
    await fireEvent.press(screen.getByTestId('guest-library-create'));
    expect(screen.getByTestId('guest-library-sheet')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <GuestLibraryScreen
          scopeKey="guest:2"
          kind="education"
          items={LESSONS}
          onSaveItem={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('guest-library-search').props.value).toBe('');
    expect(screen.queryByTestId('guest-library-sheet')).toBeNull();
  });
});
