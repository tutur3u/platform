import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailBlockedSendersSheet } from './MailBlockedSendersSheet';
import {
  formatMailSenderBlockDisplay,
  parseMailSenderBlockInput,
  type MailSenderBlock,
} from './mailSettingsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const BLOCKS: readonly MailSenderBlock[] = [
  { id: 'blk-1', kind: 'domain', value: 'spam.example' },
  { id: 'blk-2', kind: 'address', value: 'bad@evil.example' },
];

describe('MailBlockedSendersSheet', () => {
  it('parses @domain and email addresses accurately and confirms before adding', async () => {
    expect(parseMailSenderBlockInput('@Spam.COM')).toEqual({
      kind: 'domain',
      value: 'spam.com',
    });
    expect(parseMailSenderBlockInput('bad@Evil.COM')).toEqual({
      kind: 'address',
      value: 'bad@evil.com',
    });
    expect(parseMailSenderBlockInput('@')).toBeNull();
    expect(formatMailSenderBlockDisplay(BLOCKS[0]!)).toBe('@spam.example');
    expect(formatMailSenderBlockDisplay(BLOCKS[1]!)).toBe('bad@evil.example');

    const onAddBlock = jest.fn().mockResolvedValue(undefined);
    const { getByTestId, getAllByText } = await wrap(
      <MailBlockedSendersSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        canManage
        blocks={BLOCKS}
        onClose={jest.fn()}
        onAddBlock={onAddBlock}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-block-sender-input'),
      '@Spam.COM'
    );
    await fireEvent.press(getByTestId('mail-block-sender-submit'));
    expect(getByTestId('mail-block-confirm-dialog')).toBeTruthy();

    const confirmButtons = getAllByText('Block sender');
    await fireEvent.press(confirmButtons[confirmButtons.length - 1]!);
    expect(onAddBlock).toHaveBeenCalledWith({
      kind: 'domain',
      value: 'spam.com',
      moveExisting: true,
    });
    expect(getByTestId('mail-block-sender-input').props.value).toBe('');
  });

  it('maps HTTP 400 to mailBlockInvalid, keeps typed input on failure, and locks double-submit', async () => {
    let rejectAdd: ((error: unknown) => void) | undefined;
    const onAddBlock = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectAdd = reject;
        })
    );

    const { getByTestId, getAllByText, getByText } = await wrap(
      <MailBlockedSendersSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        canManage
        blocks={[]}
        onClose={jest.fn()}
        onAddBlock={onAddBlock}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-block-sender-input'),
      'invalid-domain'
    );
    await fireEvent.press(getByTestId('mail-block-sender-submit'));

    const confirmButtons = getAllByText('Block sender');
    const confirmBtn = confirmButtons[confirmButtons.length - 1]!;
    await fireEvent.press(confirmBtn);
    await fireEvent.press(confirmBtn);
    expect(onAddBlock).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectAdd?.({ statusCode: 400, message: 'Bad request' });
      await Promise.resolve();
    });

    expect(
      getByText('Enter a valid email address or domain that can be blocked.')
    ).toBeTruthy();

    await fireEvent.press(getByText('Cancel'));
    expect(getByTestId('mail-block-sender-input').props.value).toBe(
      'invalid-domain'
    );
  });

  it('asks restore choice and confirms unblock with the sender name', async () => {
    const onRemoveBlock = jest.fn().mockResolvedValue(undefined);
    const { getByTestId, getAllByText, getByText } = await wrap(
      <MailBlockedSendersSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        canManage
        blocks={BLOCKS}
        onClose={jest.fn()}
        onRemoveBlock={onRemoveBlock}
      />
    );

    await fireEvent.press(getByTestId('mail-unblock-sender-blk-1'));
    expect(getByTestId('mail-unblock-choice-sheet')).toBeTruthy();

    await fireEvent.press(getByTestId('mail-unblock-restore-option'));
    expect(getByTestId('mail-unblock-confirm-dialog')).toBeTruthy();
    expect(getByText(/Unblock @spam\.example\?/)).toBeTruthy();

    const confirmButtons = getAllByText('Unblock sender');
    await fireEvent.press(confirmButtons[confirmButtons.length - 1]!);
    expect(onRemoveBlock).toHaveBeenCalledWith(BLOCKS[0], {
      restoreToInbox: true,
    });
  });

  it('asks before closing with typed text and resets draft and ignores late responses on scopeKey change', async () => {
    let resolveAdd: (() => void) | undefined;
    const onAddBlock = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveAdd = resolve;
        })
    );
    const onClose = jest.fn();

    const {
      getByTestId,
      getAllByLabelText,
      getAllByText,
      getByText,
      rerender,
    } = await wrap(
      <MailBlockedSendersSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        canManage
        blocks={BLOCKS}
        onClose={onClose}
        onAddBlock={onAddBlock}
      />
    );

    await fireEvent.changeText(
      getByTestId('mail-block-sender-input'),
      'draft@example.test'
    );
    await fireEvent(getByTestId('mail-block-sender-input'), 'submitEditing');

    const closeButtons = getAllByLabelText('Close');
    await fireEvent.press(closeButtons[closeButtons.length - 1]!);
    expect(getByTestId('mail-blocked-senders-discard-dialog')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(getByText('Cancel'));
    await fireEvent.press(getByTestId('mail-block-sender-submit'));
    const confirmButtons = getAllByText('Block sender');
    await fireEvent.press(confirmButtons[confirmButtons.length - 1]!);
    expect(onAddBlock).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <MailBlockedSendersSheet
          scopeKey="acct-2:ws-2"
          mailboxId="box-1"
          visible
          status="ready"
          canManage
          blocks={[]}
          onClose={onClose}
          onAddBlock={onAddBlock}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getByTestId('mail-block-sender-input').props.value).toBe('');

    await act(async () => {
      resolveAdd?.();
      await Promise.resolve();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('enforces offline read-only behavior, no-permission isolation, and empty/error states', async () => {
    const onRetry = jest.fn();
    const { getByTestId, getByText, queryByTestId, queryByText, rerender } =
      await wrap(
        <MailBlockedSendersSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          status="ready"
          offline
          canManage
          blocks={BLOCKS}
          onClose={jest.fn()}
          onRetry={onRetry}
          onAddBlock={jest.fn()}
          onRemoveBlock={jest.fn()}
        />
      );

    expect(getByTestId('mail-blocked-senders-offline-banner')).toBeTruthy();
    expect(getByTestId('mail-block-sender-input').props.editable).toBe(false);
    expect(
      getByTestId('mail-unblock-sender-blk-1').props.accessibilityState.disabled
    ).toBe(true);

    await rerender(
      <ThemeProvider mode="light">
        <MailBlockedSendersSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          status="no-permission"
          offline
          blocks={BLOCKS}
          onClose={jest.fn()}
          onAddBlock={jest.fn()}
          onRemoveBlock={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-blocked-senders-no-permission')).toBeTruthy();
    expect(queryByTestId('mail-block-sender-input')).toBeNull();
    expect(queryByText('@spam.example')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <MailBlockedSendersSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          status="error"
          blocks={[]}
          onClose={jest.fn()}
          onRetry={onRetry}
          onAddBlock={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('defaults canManage to false so omitted permission hides add and unblock controls', async () => {
    const { queryByTestId, getByTestId } = await wrap(
      <MailBlockedSendersSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        blocks={BLOCKS}
        onClose={jest.fn()}
        onAddBlock={jest.fn()}
        onRemoveBlock={jest.fn()}
      />
    );

    expect(getByTestId('mail-blocked-sender-blk-1')).toBeTruthy();
    expect(queryByTestId('mail-block-sender-input')).toBeNull();
    expect(queryByTestId('mail-block-sender-submit')).toBeNull();
    expect(queryByTestId('mail-unblock-sender-blk-1')).toBeNull();
  });
});
