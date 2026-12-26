import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ProductFeedbackScreen } from './ProductFeedbackScreen';
import { isValidFeedbackMedia } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('ProductFeedbackScreen', () => {
  it('validates media requires non-empty image data payload', () => {
    expect(
      isValidFeedbackMedia({
        contentType: 'image/png',
        byteSize: 1024,
        data: '',
      })
    ).toBe(false);
    expect(
      isValidFeedbackMedia({
        contentType: 'image/png',
        byteSize: 1024,
        data: 'iVBORw0KGgo=',
      })
    ).toBe(true);
  });

  it('persists idempotency key before dispatch, clears it on submit success, and renders selectable receipt ID', async () => {
    const order: string[] = [];
    const onPersistPendingKey = jest.fn(async () => {
      order.push('persist');
    });
    const onSubmit = jest.fn(async () => {
      order.push('submit');
      return { id: 'rcpt-123', createdAt: '2026-12-25T10:00:00Z' };
    });
    const onClearPendingKey = jest.fn(async () => {
      order.push('clear');
    });

    const { getByTestId } = await wrap(
      <ProductFeedbackScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        createIdempotencyKey={() => 'idem-1'}
        onPersistPendingKey={onPersistPendingKey}
        onSubmit={onSubmit}
        onCheckReceipt={jest.fn()}
        onClearPendingKey={onClearPendingKey}
      />
    );

    await fireEvent.changeText(getByTestId('feedback-subject'), 'Bug report');
    await fireEvent.changeText(getByTestId('feedback-details'), 'Details here');
    await fireEvent.press(getByTestId('feedback-submit'));

    expect(order).toEqual(['persist', 'submit', 'clear']);
    expect(onPersistPendingKey).toHaveBeenCalledWith('idem-1');
    expect(getByTestId('feedback-receipt-banner')).toBeTruthy();
    expect(getByTestId('feedback-receipt-id').props.selectable).toBe(true);
    expect(getByTestId('feedback-receipt-id').props.children).toBe('rcpt-123');
  });

  it('hydrates late initialPendingKey, renders selectable pending key, and clears it on receipt check', async () => {
    const onClearPendingKey = jest.fn().mockResolvedValue(undefined);
    const onCheckReceipt = jest.fn().mockResolvedValue({
      id: 'rcpt-late',
      createdAt: '2026-12-25T10:05:00Z',
    });

    const { getByTestId, getByText, rerender } = await wrap(
      <ProductFeedbackScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        initialPendingKey={null}
        createIdempotencyKey={() => 'idem-new'}
        onSubmit={jest.fn()}
        onCheckReceipt={onCheckReceipt}
        onClearPendingKey={onClearPendingKey}
      />
    );

    await rerender(
      <ThemeProvider mode="light">
        <ProductFeedbackScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          initialPendingKey="idem-late"
          createIdempotencyKey={() => 'idem-new'}
          onSubmit={jest.fn()}
          onCheckReceipt={onCheckReceipt}
          onClearPendingKey={onClearPendingKey}
        />
      </ThemeProvider>
    );

    expect(getByTestId('feedback-pending-key').props.selectable).toBe(true);
    expect(getByTestId('feedback-pending-key').props.children).toBe(
      'idem-late'
    );
    await fireEvent.press(getByText('Check original receipt'));
    expect(onCheckReceipt).toHaveBeenCalledWith('idem-late');
    expect(onClearPendingKey).toHaveBeenCalledTimes(1);
    expect(getByTestId('feedback-receipt-banner')).toBeTruthy();
  });

  it('shows failure message when handleEditRejected fails to clear pending key', async () => {
    const onSubmit = jest.fn().mockRejectedValue({ statusCode: 400 });
    const onClearPendingKey = jest
      .fn()
      .mockRejectedValue(new Error('storage failed'));

    const { getByTestId } = await wrap(
      <ProductFeedbackScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        createIdempotencyKey={() => 'idem-err'}
        onPersistPendingKey={jest.fn().mockResolvedValue(undefined)}
        onSubmit={onSubmit}
        onCheckReceipt={jest.fn()}
        onClearPendingKey={onClearPendingKey}
      />
    );

    await fireEvent.changeText(getByTestId('feedback-subject'), 'Subject');
    await fireEvent.changeText(getByTestId('feedback-details'), 'Details');
    await fireEvent.press(getByTestId('feedback-submit'));
    await fireEvent.press(getByTestId('feedback-edit-rejected'));

    expect(onClearPendingKey).toHaveBeenCalledTimes(1);
    expect(getByTestId('feedback-status-banner')).toBeTruthy();
    expect(getByTestId('feedback-pending-banner')).toBeTruthy();
  });

  it('validates bounds in VI and clears draft, pending keys, and receipts when scopeKey changes', async () => {
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <ProductFeedbackScreen
        status="ready"
        locale="vi"
        scopeKey="acct-1:ws-1"
        createIdempotencyKey={() => 'idem-vi'}
        onSubmit={jest.fn().mockResolvedValue({
          id: 'rcpt-vi',
          createdAt: '2026-12-25T10:10:00Z',
        })}
        onCheckReceipt={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('feedback-submit'));
    expect(getByTestId('feedback-subject').props.value).toBe('');

    await fireEvent.changeText(getByTestId('feedback-subject'), 'Góp ý');
    await fireEvent.changeText(getByTestId('feedback-details'), 'Chi tiết');
    await fireEvent.press(getByTestId('feedback-submit'));
    expect(getByTestId('feedback-receipt-banner')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ProductFeedbackScreen
          status="ready"
          locale="vi"
          scopeKey="acct-2:ws-2"
          createIdempotencyKey={() => 'idem-vi-2'}
          onSubmit={jest.fn()}
          onCheckReceipt={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('feedback-receipt-banner')).toBeNull();
    expect(getByTestId('feedback-subject').props.value).toBe('');
  });

  it('asks before leaving with unsaved text on header Back and Android BackHandler and resets on scopeKey change', async () => {
    const onBack = jest.fn();
    let backListener: (() => boolean) | null = null;
    const addListenerSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        backListener = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return {
          remove: jest.fn(() => {
            backListener = null;
          }),
        };
      });

    try {
      const {
        getByLabelText,
        getByTestId,
        getByText,
        queryByTestId,
        rerender,
      } = await wrap(
        <ProductFeedbackScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          createIdempotencyKey={() => 'idem-leave'}
          onSubmit={jest.fn()}
          onCheckReceipt={jest.fn()}
          onBack={onBack}
        />
      );

      expect(backListener).toBeNull();

      await fireEvent.changeText(getByTestId('feedback-subject'), 'Sync issue');
      expect(backListener).not.toBeNull();

      await fireEvent.press(getByLabelText('Back'));
      expect(getByTestId('feedback-discard-dialog')).toBeTruthy();
      expect(onBack).not.toHaveBeenCalled();
      expect(backListener).toBeNull();

      await fireEvent.press(getByText('Cancel'));
      expect(queryByTestId('feedback-discard-dialog')).toBeNull();
      expect(getByTestId('feedback-subject').props.value).toBe('Sync issue');
      expect(backListener).not.toBeNull();

      await act(async () => {
        expect(backListener?.()).toBe(true);
      });
      expect(getByTestId('feedback-discard-dialog')).toBeTruthy();
      expect(backListener).toBeNull();

      // Switching scopeKey drops unsaved text and closes the dialog.
      await rerender(
        <ThemeProvider mode="light">
          <ProductFeedbackScreen
            status="ready"
            scopeKey="acct-2:ws-2"
            createIdempotencyKey={() => 'idem-leave-2'}
            onSubmit={jest.fn()}
            onCheckReceipt={jest.fn()}
            onBack={onBack}
          />
        </ThemeProvider>
      );
      expect(queryByTestId('feedback-discard-dialog')).toBeNull();
      expect(backListener).toBeNull();

      // Typing again and confirming Discard leaves.
      await fireEvent.changeText(getByTestId('feedback-details'), 'Steps...');
      await fireEvent.press(getByLabelText('Back'));
      await fireEvent.press(getByText('Discard'));
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      addListenerSpy.mockRestore();
    }
  });
});
