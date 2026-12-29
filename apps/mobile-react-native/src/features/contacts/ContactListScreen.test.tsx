import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ContactListScreen } from './ContactListScreen';
import type { ContactSummary } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const CONTACTS: ContactSummary[] = [
  {
    id: 'p-1',
    fullName: 'Nguyen Minh Linh',
    displayName: 'Linh',
    email: 'linh@example.com',
    phone: '+84 912 345 678',
    archived: false,
    isGuest: true,
  },
  {
    id: 'p-2',
    fullName: 'Archived Member',
    displayName: 'Archived',
    archived: true,
    isGuest: false,
  },
];

describe('ContactListScreen', () => {
  it('filters active vs archived contacts and selects a contact', async () => {
    const onSelectContact = jest.fn();
    const { getByText, queryByText, getByTestId } = await wrap(
      <ContactListScreen
        status="ready"
        activeFilter="people"
        onFilterChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        contacts={CONTACTS}
        onSelectContact={onSelectContact}
      />
    );

    expect(getByText('Nguyen Minh Linh')).toBeTruthy();
    expect(getByText('Guest user')).toBeTruthy();
    expect(queryByText('Archived Member')).toBeNull();

    await fireEvent.press(getByTestId('contact-row-p-1'));
    expect(onSelectContact).toHaveBeenCalledWith(CONTACTS[0]);
  });

  it('keeps saved contacts visible offline and renders permission denied', async () => {
    const offlineView = await wrap(
      <ContactListScreen
        status="ready"
        offline
        activeFilter="all"
        onFilterChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        contacts={CONTACTS}
        onSelectContact={jest.fn()}
      />
    );
    expect(offlineView.getByText('You are offline')).toBeTruthy();
    expect(offlineView.getByText('Nguyen Minh Linh')).toBeTruthy();

    const denied = await wrap(
      <ContactListScreen
        status="no-permission"
        activeFilter="people"
        onFilterChange={jest.fn()}
        searchQuery=""
        onSearchChange={jest.fn()}
        contacts={[]}
        onSelectContact={jest.fn()}
      />
    );
    expect(
      denied.getByText('You do not have permission to view contacts.')
    ).toBeTruthy();
  });
});
