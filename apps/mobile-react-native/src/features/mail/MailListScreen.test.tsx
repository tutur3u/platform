import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailListScreen } from './MailListScreen';
import type { MailThreadSummary } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const THREADS: MailThreadSummary[] = [
  {
    id: 't-1',
    senderName: 'Alice',
    subject: 'Quarterly review',
    snippet: 'Please review the attached notes',
    timeLabel: '09:30',
    unread: true,
    starred: true,
    hasAttachments: true,
  },
  {
    id: 't-2',
    senderName: '',
    subject: '',
    snippet: 'Plain update',
    timeLabel: 'Yesterday',
    unread: false,
    starred: false,
    hasAttachments: false,
  },
];

describe('MailListScreen', () => {
  it('filters threads, shows fallbacks, and selects by id', async () => {
    const onSelectThread = jest.fn();
    const onFilterChange = jest.fn();

    const { getByText, getByTestId } = await wrap(
      <MailListScreen
        status="ready"
        activeFilter="all"
        onFilterChange={onFilterChange}
        searchQuery=""
        onSearchChange={jest.fn()}
        threads={THREADS}
        onSelectThread={onSelectThread}
      />
    );

    expect(getByText('Unknown sender')).toBeTruthy();
    expect(getByText('(No subject)')).toBeTruthy();

    await fireEvent.press(getByTestId('mail-row-t-1'));
    expect(onSelectThread).toHaveBeenCalledWith('t-1');

    await fireEvent.press(getByTestId('mail-filter-unread'));
    expect(onFilterChange).toHaveBeenCalledWith('unread');
  });

  it('keeps saved mail visible offline and hides compose when canSend is false', async () => {
    const { getByText, queryByTestId } = await wrap(
      <MailListScreen
        status="ready"
        offline
        activeFilter="all"
        onFilterChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        threads={THREADS}
        canSend={false}
        onCompose={jest.fn()}
        onSelectThread={jest.fn()}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText('Quarterly review')).toBeTruthy();
    expect(queryByTestId('mail-compose')).toBeNull();
  });
});
