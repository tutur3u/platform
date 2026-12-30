import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { NoteListScreen } from './NoteListScreen';
import type { NoteSummary } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const NOTES: NoteSummary[] = [
  {
    id: 'note-1',
    title: 'Sprint notes',
    preview: 'Review mobile release checklist',
    updatedLabel: '10:30',
    ageBucket: 'today',
    archived: false,
  },
  {
    id: 'note-2',
    title: '',
    preview: 'Draft thoughts',
    updatedLabel: 'May 1',
    ageBucket: 'previous7Days',
    archived: false,
  },
  {
    id: 'note-3',
    title: 'Old archive',
    preview: 'Archived text',
    updatedLabel: 'Jan 4',
    ageBucket: 'older',
    archived: true,
  },
];

describe('NoteListScreen', () => {
  it('groups notes by age, shows untitled fallback, and handles selection', async () => {
    const onSelectNote = jest.fn();
    const onTabChange = jest.fn();

    const { getByText, queryByText, getByTestId } = await wrap(
      <NoteListScreen
        status="ready"
        activeTab="inbox"
        onTabChange={onTabChange}
        searchQuery=""
        onSearchChange={jest.fn()}
        notes={NOTES}
        onSelectNote={onSelectNote}
        onCreateNote={jest.fn()}
      />
    );

    expect(getByText('Today')).toBeTruthy();
    expect(getByText('Previous 7 days')).toBeTruthy();
    expect(getByText('Untitled note')).toBeTruthy();
    expect(queryByText('Old archive')).toBeNull();

    await fireEvent.press(getByText('Sprint notes'));
    expect(onSelectNote).toHaveBeenCalledWith(NOTES[0]);

    await fireEvent.press(getByTestId('notes-tabs-archive'));
    expect(onTabChange).toHaveBeenCalledWith('archive');
  });

  it('filters notes by search query and keeps saved notes visible offline', async () => {
    const { getByText, queryByText } = await wrap(
      <NoteListScreen
        status="ready"
        offline
        activeTab="inbox"
        onTabChange={jest.fn()}
        searchQuery="checklist"
        onSearchChange={jest.fn()}
        notes={NOTES}
        onSelectNote={jest.fn()}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText('Sprint notes')).toBeTruthy();
    expect(queryByText('Untitled note')).toBeNull();
  });
});
