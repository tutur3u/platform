import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { MASKED_AMOUNT } from '../../logic/shared/money';
import { ThemeProvider } from '../../ui';
import { ContactDetailScreen } from './ContactDetailScreen';
import type { ContactDetailPermissions, ContactDetailRecord } from './types';

const fullPermissions: ContactDetailPermissions = {
  canViewPublicInfo: true,
  canViewPrivateInfo: true,
  canViewGroups: true,
  canCheckAttendance: true,
  canViewInvoices: true,
  canManageContact: true,
  canDeleteContact: true,
  canManageGroups: true,
  canManageFeedback: true,
};

const sampleContact: ContactDetailRecord = {
  id: 'ct-1',
  displayTitle: 'Alex Rivera',
  fullName: 'Alex Rivera',
  displayName: 'Alex',
  email: 'alex.rivera@example.test',
  phone: '+84 000 000 000',
  guardian: 'Pat Rivera',
  isGuest: true,
  linkedAccounts: [
    {
      id: 'acc-1',
      displayName: 'Minh Tran',
      email: 'minh.tran@example.test',
      canUnlink: true,
    },
  ],
  groups: [
    {
      id: 'grp-1',
      groupName: 'Morning Class',
      role: 'student',
      canRemove: true,
    },
  ],
  attendance: {
    monthLabel: 'December 2026',
    presentCount: 8,
    lateCount: 2,
    absentCount: 1,
    entries: [
      {
        id: 'att-1',
        dateLabel: 'Dec 20',
        groupName: 'Morning Class',
        status: 'present',
      },
      {
        id: 'att-2',
        dateLabel: 'Dec 22',
        groupName: 'Morning Class',
        status: 'late',
      },
    ],
  },
  feedbacks: [
    {
      id: 'fb-1',
      groupId: 'grp-1',
      groupName: 'Morning Class',
      content: 'Great progress',
      createdAtLabel: 'Dec 21',
      requireAttention: true,
      syncPending: true,
    },
  ],
  billing: {
    outstandingLabel: '500.000 ₫',
    hasMore: true,
    invoices: [
      {
        id: 'inv-1',
        title: 'December Tuition',
        dateLabel: 'Dec 1',
        totalLabel: '1.200.000 ₫',
        statusLabel: 'Paid',
      },
    ],
  },
};

describe('ContactDetailScreen', () => {
  test('renders guest badge, active attendance with late count, queued feedback, and guardian without crashing', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          contact={sampleContact}
          permissions={fullPermissions}
          activeTab="details"
          onTabChange={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Guest user')).toBeOnTheScreen();
    expect(screen.getByText('Guardian')).toBeOnTheScreen();
    expect(screen.getByText('Pat Rivera')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          contact={sampleContact}
          permissions={fullPermissions}
          activeTab="attendance"
          onTabChange={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('contact-attendance-summary')).toBeOnTheScreen();
    expect(screen.getByText('Late: 2')).toBeOnTheScreen();
    expect(screen.getByTestId('contact-attendance-att-2')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          contact={sampleContact}
          permissions={fullPermissions}
          activeTab="feedback"
          onTabChange={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Waiting to sync')).toBeOnTheScreen();
    expect(screen.getByText('Require attention')).toBeOnTheScreen();
  });

  test('enforces permission redaction including guardian, stale cached canUnlink, missing unlink callback, and self-unlink', async () => {
    const onUnlinkAccount = jest.fn().mockResolvedValue(undefined);
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          contact={sampleContact}
          permissions={{
            ...fullPermissions,
            canViewPrivateInfo: false,
            canManageContact: false,
            canDeleteContact: false,
          }}
          currentActorId="actor-other"
          activeTab="details"
          onTabChange={jest.fn()}
          onEditContact={jest.fn()}
          onDeleteContact={jest.fn()}
          onUnlinkAccount={onUnlinkAccount}
        />
      </ThemeProvider>
    );

    expect(screen.queryByText('alex.rivera@example.test')).toBeNull();
    expect(screen.queryByText('Pat Rivera')).toBeNull();
    expect(screen.queryByTestId('contact-edit-button')).toBeNull();
    expect(screen.queryByTestId('contact-delete-button')).toBeNull();
    // Stale cached acc.canUnlink: true must not render unlink without permission or self-match.
    expect(screen.queryByTestId('contact-unlink-acc-1')).toBeNull();

    // Missing onUnlinkAccount callback must also hide unlink even when canManageContact is true.
    await rerender(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          contact={sampleContact}
          permissions={fullPermissions}
          activeTab="details"
          onTabChange={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('contact-unlink-acc-1')).toBeNull();

    // Self-unlink: currentActorId matching acc.id allows unlink even without canManageContact.
    await rerender(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          contact={sampleContact}
          permissions={{ ...fullPermissions, canManageContact: false }}
          currentActorId="acc-1"
          activeTab="details"
          onTabChange={jest.fn()}
          onUnlinkAccount={onUnlinkAccount}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('contact-unlink-acc-1')).toBeOnTheScreen();
  });

  test('no-permission hides contact title, header buttons, and cached content', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="no-permission"
          offline
          contact={sampleContact}
          permissions={fullPermissions}
          activeTab="details"
          onTabChange={jest.fn()}
          onEditContact={jest.fn()}
          onDeleteContact={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getAllByText('Contacts').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('Alex Rivera')).toBeNull();
    expect(screen.queryByTestId('contact-edit-button')).toBeNull();
    expect(screen.queryByTestId('contact-delete-button')).toBeNull();
    expect(screen.queryByTestId('contact-details-card')).toBeNull();
  });

  test('masks billing amounts by default, shows outstanding even with empty invoices, renders statusLabel and Load more', async () => {
    const onLoadMoreInvoices = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          contact={sampleContact}
          permissions={fullPermissions}
          activeTab="billing"
          onTabChange={jest.fn()}
          onLoadMoreInvoices={onLoadMoreInvoices}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('contact-billing-outstanding')).toBeOnTheScreen();
    expect(
      screen.getByTestId('contact-billing-outstanding-amount')
    ).toHaveTextContent(MASKED_AMOUNT);
    expect(screen.getByTestId('contact-invoice-total-inv-1')).toHaveTextContent(
      MASKED_AMOUNT
    );
    expect(screen.queryByText('500.000 ₫')).toBeNull();
    expect(screen.queryByText('1.200.000 ₫')).toBeNull();
    expect(screen.getByText('Paid')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('contact-billing-load-more'));
    expect(onLoadMoreInvoices).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          showAmounts
          contact={{
            ...sampleContact,
            billing: {
              outstandingLabel: '500.000 ₫',
              invoices: [],
            },
          }}
          permissions={fullPermissions}
          activeTab="billing"
          onTabChange={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('500.000 ₫')).toBeOnTheScreen();
    expect(screen.getByText('No invoices found')).toBeOnTheScreen();
  });

  test('supports adding and editing feedback, shows server errors inside the open sheet while keeping input, and locks double-submit', async () => {
    let resolveEdit!: () => void;
    const onAddFeedback = jest
      .fn()
      .mockRejectedValueOnce(new Error('Permission denied by server'));
    const onEditFeedback = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveEdit = resolve;
        })
    );
    const onDeleteFeedback = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          contact={sampleContact}
          permissions={fullPermissions}
          activeTab="feedback"
          availableGroups={[{ id: 'grp-1', name: 'Morning Class' }]}
          onTabChange={jest.fn()}
          onAddFeedback={onAddFeedback}
          onEditFeedback={onEditFeedback}
          onDeleteFeedback={onDeleteFeedback}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('contact-add-feedback'));
    await fireEvent.changeText(
      screen.getByTestId('contact-feedback-input'),
      'Needs extra practice'
    );
    await fireEvent.press(screen.getByTestId('contact-feedback-save'));

    expect(screen.getByTestId('contact-feedback-sheet')).toBeOnTheScreen();
    expect(screen.getByTestId('contact-feedback-error')).toBeOnTheScreen();
    expect(screen.getByText('Permission denied by server')).toBeOnTheScreen();
    expect(screen.getByTestId('contact-feedback-input').props.value).toBe(
      'Needs extra practice'
    );

    // Closing dirty sheet asks before discarding.
    await fireEvent.press(screen.getAllByLabelText('Close')[0]!);
    expect(
      screen.getByTestId('contact-feedback-discard-dialog')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Discard'));

    // Editing feedback pre-fills values and prevents duplicate submit while in flight.
    await fireEvent.press(screen.getByTestId('contact-feedback-edit-fb-1'));
    expect(screen.getByTestId('contact-feedback-input').props.value).toBe(
      'Great progress'
    );
    await fireEvent.changeText(
      screen.getByTestId('contact-feedback-input'),
      'Updated progress note'
    );
    await fireEvent.press(screen.getByTestId('contact-feedback-save'));
    await fireEvent.press(screen.getByTestId('contact-feedback-save'));
    expect(onEditFeedback).toHaveBeenCalledTimes(1);
    expect(onEditFeedback).toHaveBeenCalledWith('fb-1', {
      groupId: 'grp-1',
      content: 'Updated progress note',
      requireAttention: true,
    });

    await act(async () => {
      resolveEdit();
      await Promise.resolve();
    });

    // Deleting feedback asks with a proper confirmation message naming the group.
    await fireEvent.press(screen.getByTestId('contact-feedback-delete-fb-1'));
    expect(
      screen.getByTestId('contact-delete-feedback-dialog')
    ).toBeOnTheScreen();
    expect(
      screen.getByText('Delete this feedback for Morning Class?')
    ).toBeOnTheScreen();
  });

  test('closes open sheet and dialogs, drops drafts, and ignores late errors on scopeKey change', async () => {
    let rejectSave!: (error: Error) => void;
    const onAddFeedback = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          contact={sampleContact}
          permissions={fullPermissions}
          activeTab="feedback"
          availableGroups={[{ id: 'grp-1', name: 'Morning Class' }]}
          onTabChange={jest.fn()}
          onAddFeedback={onAddFeedback}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('contact-add-feedback'));
    await fireEvent.changeText(
      screen.getByTestId('contact-feedback-input'),
      'Draft for workspace 1'
    );
    await fireEvent.press(screen.getByTestId('contact-feedback-save'));

    await rerender(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-2"
          status="ready"
          contact={{ ...sampleContact, id: 'ct-2', displayTitle: 'Lan Pham' }}
          permissions={fullPermissions}
          activeTab="feedback"
          availableGroups={[{ id: 'grp-2', name: 'Evening Class' }]}
          onTabChange={jest.fn()}
          onAddFeedback={onAddFeedback}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('contact-feedback-sheet')).toBeNull();

    await act(async () => {
      rejectSave(new Error('Stale workspace error'));
      await Promise.resolve();
    });

    expect(screen.queryByText('Stale workspace error')).toBeNull();

    // Reopening in workspace 2 starts with a fresh empty draft.
    await fireEvent.press(screen.getByTestId('contact-add-feedback'));
    expect(screen.getByTestId('contact-feedback-input').props.value).toBe('');
  });

  test('delete contact dialog asks with contact name and preserves offline attendance notice in VI', async () => {
    const onDeleteContact = jest.fn().mockResolvedValue(undefined);
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          contact={sampleContact}
          permissions={fullPermissions}
          activeTab="details"
          onTabChange={jest.fn()}
          onDeleteContact={onDeleteContact}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('contact-delete-button'));
    expect(screen.getByTestId('contact-delete-dialog')).toBeOnTheScreen();
    expect(screen.getByText('Delete Alex Rivera?')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <ContactDetailScreen
          scopeKey="acct-1:ws-2"
          status="ready"
          offline
          locale="vi"
          contact={{ ...sampleContact, attendance: null }}
          permissions={fullPermissions}
          activeTab="attendance"
          onTabChange={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(
      screen.getByText('Không thể xem điểm danh khi ngoại tuyến')
    ).toBeOnTheScreen();
  });
});
