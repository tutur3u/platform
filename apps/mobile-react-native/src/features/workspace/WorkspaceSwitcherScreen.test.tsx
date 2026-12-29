import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import {
  WorkspaceSwitcherScreen,
  type WorkspaceItem,
} from './WorkspaceSwitcherScreen';

const sampleWorkspaces: WorkspaceItem[] = [
  {
    id: 'ws-personal',
    name: 'Personal Space',
    kind: 'personal',
    isDefault: true,
  },
  { id: 'ws-team', name: 'Acme Studio', kind: 'team', tierLabel: 'Pro' },
];

describe('WorkspaceSwitcherScreen', () => {
  test('renders grouped workspaces, limits bar, and calls onSelectWorkspace with exact item', async () => {
    const onSelectWorkspace = jest.fn();
    const onCreateWorkspace = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <WorkspaceSwitcherScreen
          status="ready"
          workspaces={sampleWorkspaces}
          currentWorkspaceId="ws-personal"
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          limits={{ currentCount: 2, limit: 5, canCreate: true }}
          onSelectWorkspace={onSelectWorkspace}
          onCreateWorkspace={onCreateWorkspace}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Select workspace')).toBeOnTheScreen();
    expect(screen.getByText('2 of 5 workspaces used')).toBeOnTheScreen();
    expect(screen.getByText('Personal Space')).toBeOnTheScreen();
    expect(screen.getByText('Acme Studio')).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Acme Studio'));
    expect(onSelectWorkspace).toHaveBeenCalledWith(sampleWorkspaces[1]);

    await fireEvent.press(screen.getByTestId('workspace-create-row'));
    expect(onCreateWorkspace).toHaveBeenCalledTimes(1);
  });

  test('shows no search results state and clears search', async () => {
    const onSearchQueryChange = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <WorkspaceSwitcherScreen
          status="ready"
          workspaces={sampleWorkspaces}
          currentWorkspaceId="ws-personal"
          searchQuery="nonexistent"
          onSearchQueryChange={onSearchQueryChange}
          onSelectWorkspace={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('No matching results')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Clear search'));
    expect(onSearchQueryChange).toHaveBeenCalledWith('');
  });

  test('renders hidden workspaces recovery when all workspaces are hidden', async () => {
    const onOpenHiddenWorkspaces = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <WorkspaceSwitcherScreen
          status="ready"
          workspaces={[]}
          currentWorkspaceId={null}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          allHidden
          onSelectWorkspace={jest.fn()}
          onOpenHiddenWorkspaces={onOpenHiddenWorkspaces}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByText('Your workspaces are hidden. Restore one to continue.')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Hidden workspaces'));
    expect(onOpenHiddenWorkspaces).toHaveBeenCalledTimes(1);
  });

  test('keeps saved workspaces visible while offline and renders full offline when empty', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceSwitcherScreen
          status="ready"
          offline
          workspaces={sampleWorkspaces}
          currentWorkspaceId="ws-personal"
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectWorkspace={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Acme Studio')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSwitcherScreen
          status="empty"
          offline
          workspaces={[]}
          currentWorkspaceId={null}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectWorkspace={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('You are offline')).toBeOnTheScreen();
    expect(screen.queryByText('Acme Studio')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSwitcherScreen
          status="error"
          workspaces={[]}
          currentWorkspaceId={null}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectWorkspace={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSwitcherScreen
          status="no-permission"
          workspaces={[]}
          currentWorkspaceId={null}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectWorkspace={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
  });

  test('hides empty-state create CTA when limits.canCreate is false and folds Vietnamese diacritics in search', async () => {
    const onCreateWorkspace = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceSwitcherScreen
          status="empty"
          workspaces={[]}
          currentWorkspaceId={null}
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          limits={{ currentCount: 5, limit: 5, canCreate: false }}
          onSelectWorkspace={jest.fn()}
          onCreateWorkspace={onCreateWorkspace}
        />
      </ThemeProvider>
    );

    expect(screen.queryByText('Create workspace')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSwitcherScreen
          status="ready"
          workspaces={[
            { id: 'ws-vn', name: 'Cá nhân', kind: 'personal' },
            { id: 'ws-team', name: 'Đội ngũ', kind: 'team' },
          ]}
          currentWorkspaceId="ws-vn"
          searchQuery="doi ngu"
          onSearchQueryChange={jest.fn()}
          onSelectWorkspace={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Đội ngũ')).toBeOnTheScreen();
    expect(screen.queryByText('Cá nhân')).toBeNull();
  });
});
