import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import {
  CommandPaletteScreen,
  type PaletteCommand,
  type PaletteSearchRecord,
} from './CommandPaletteScreen';

const commands: PaletteCommand[] = [
  {
    id: 'new-chat',
    label: 'New Mira chat',
    group: 'actions',
    icon: 'sparkles-outline',
    shortcut: 'Cmd+N',
  },
  {
    id: 'go-calendar',
    label: 'Calendar',
    group: 'destinations',
    icon: 'calendar-outline',
  },
];

const results: PaletteSearchRecord[] = [
  { id: 'task-1', kind: 'task', title: 'Prepare sprint demo' },
  { id: 'note-1', kind: 'note', title: 'Meeting notes' },
];

describe('CommandPaletteScreen', () => {
  test('shows grouped commands when empty and filters commands plus search results', async () => {
    const onSelectCommand = jest.fn();
    const onSelectRecord = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CommandPaletteScreen
          status="ready"
          query=""
          onQueryChange={jest.fn()}
          commands={commands}
          onSelectCommand={onSelectCommand}
          onSelectRecord={onSelectRecord}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Go to')).toBeOnTheScreen();
    expect(screen.getByText('Actions')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('palette-cmd-new-chat'));
    expect(onSelectCommand).toHaveBeenCalledWith(commands[0]);

    await rerender(
      <ThemeProvider reducedMotion>
        <CommandPaletteScreen
          status="ready"
          query="sprint"
          onQueryChange={jest.fn()}
          commands={commands}
          searchResults={results}
          showNotes={false}
          searchUnavailable
          onSelectCommand={onSelectCommand}
          onSelectRecord={onSelectRecord}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByText('Some search results could not be loaded.')
    ).toBeOnTheScreen();
    expect(screen.getByText('Prepare sprint demo')).toBeOnTheScreen();
    expect(screen.queryByText('Meeting notes')).toBeNull();
    await fireEvent.press(screen.getByTestId('palette-record-task-1'));
    expect(onSelectRecord).toHaveBeenCalledWith(results[0]);
  });

  test('keeps commands visible while offline', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <CommandPaletteScreen
          status="ready"
          offline
          query=""
          onQueryChange={jest.fn()}
          commands={commands}
          onSelectCommand={jest.fn()}
          onSelectRecord={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('New Mira chat')).toBeOnTheScreen();
  });

  test('deduplicates commands appearing in recent and actions and supports ranked subsequence matching', async () => {
    const duplicateCommands: PaletteCommand[] = [
      {
        id: 'new-chat',
        label: 'New Mira chat',
        group: 'recent',
        icon: 'sparkles-outline',
      },
      {
        id: 'new-chat',
        label: 'New Mira chat',
        group: 'actions',
        icon: 'sparkles-outline',
      },
      {
        id: 'go-notes',
        label: 'Notes workspace',
        group: 'destinations',
        icon: 'document-text-outline',
      },
    ];

    await render(
      <ThemeProvider reducedMotion>
        <CommandPaletteScreen
          status="ready"
          query="nmc"
          onQueryChange={jest.fn()}
          commands={duplicateCommands}
          onSelectCommand={jest.fn()}
          onSelectRecord={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getAllByTestId('palette-cmd-new-chat')).toHaveLength(1);
  });
});
