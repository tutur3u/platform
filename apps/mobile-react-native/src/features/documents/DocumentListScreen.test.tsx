import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { DocumentListScreen } from './DocumentListScreen';
import type { DocumentSummaryItem } from './types';

const docs: DocumentSummaryItem[] = [
  {
    id: 'd-1',
    rawName: 'Zebra Architecture',
    displayTitle: 'Zebra Architecture',
    ownerLabel: 'You',
    editedAtLabel: 'Today, 09:30',
    dateGroup: 'today',
    isPublic: false,
    syncState: 'queued',
  },
  {
    id: 'd-2',
    rawName: 'Alpha Plan',
    displayTitle: 'Alpha Plan',
    ownerLabel: 'Linh',
    editedAtLabel: 'Dec 18',
    dateGroup: 'week',
    isPublic: true,
  },
  {
    id: 'd-3',
    rawName: '',
    isUntitled: true,
    displayTitle: 'Untitled · Dec 25',
    ownerLabel: 'You',
    editedAtLabel: 'Dec 25',
    dateGroup: 'today',
    isPublic: false,
  },
];

describe('DocumentListScreen', () => {
  test('renders queued sync badge without crashing and sorts untitled docs first on title sort', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <DocumentListScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          documents={docs}
          ownershipFilter="all"
          visibilityFilter="all"
          sort="title"
          searchQuery=""
          onSearchChange={jest.fn()}
          onOwnershipChange={jest.fn()}
          onVisibilityChange={jest.fn()}
          onSortChange={jest.fn()}
          onOpenDocument={jest.fn()}
          onCreateDocument={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Waiting to sync')).toBeOnTheScreen();
    const rows = screen.getAllByTestId(/^document-row-/);
    expect(rows.map((node) => node.props.testID)).toEqual([
      'document-row-d-3',
      'document-row-d-2',
      'document-row-d-1',
    ]);
  });

  test('hides create button on no-permission even with cached documents', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <DocumentListScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          documents={docs}
          ownershipFilter="all"
          visibilityFilter="all"
          sort="edited"
          searchQuery=""
          onSearchChange={jest.fn()}
          onOwnershipChange={jest.fn()}
          onVisibilityChange={jest.fn()}
          onSortChange={jest.fn()}
          onOpenDocument={jest.fn()}
          onCreateDocument={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('documents-create')).toBeNull();
  });

  test('omits Mine and From others in personal workspaces and preserves cached list offline in VI', async () => {
    const onOpenDocument = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <DocumentListScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          offline
          locale="vi"
          isPersonalWorkspace
          canManage={false}
          documents={docs}
          ownershipFilter="shared"
          visibilityFilter="all"
          sort="edited"
          searchQuery=""
          onSearchChange={jest.fn()}
          onOwnershipChange={jest.fn()}
          onVisibilityChange={jest.fn()}
          onSortChange={jest.fn()}
          onOpenDocument={onOpenDocument}
          onCreateDocument={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();
    expect(screen.queryByText('Của tôi')).toBeNull();
    expect(screen.queryByTestId('documents-create')).toBeNull();
    await fireEvent.press(screen.getByTestId('document-row-d-1'));
    expect(onOpenDocument).toHaveBeenCalledWith(docs[0]);
  });
});
