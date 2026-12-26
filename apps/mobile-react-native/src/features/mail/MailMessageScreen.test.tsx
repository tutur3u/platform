import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailMessageScreen } from './MailMessageScreen';
import type { MailMessageDetail } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const UNTRUSTED_BODY =
  'Hello <script>alert(1)</script> <img src="https://tracker.invalid/p.png"> https://example.invalid';

const MESSAGE: MailMessageDetail = {
  id: 'msg-1',
  subject: 'Invoice',
  from: 'stranger@external.example',
  to: ['me@tuturuuu.com'],
  dateLabel: 'Jun 11, 2026 09:30',
  bodyPlainText: UNTRUSTED_BODY,
  attachments: [{ id: 'a-1', fileName: 'invoice.pdf', sizeLabel: '120 KB' }],
};

describe('MailMessageScreen', () => {
  it('renders untrusted body strictly as literal plain text with no auto-links or images', async () => {
    const onReply = jest.fn();
    const { getByTestId, getByText } = await wrap(
      <MailMessageScreen status="ready" message={MESSAGE} onReply={onReply} />
    );

    const bodyNode = getByTestId('mail-plain-body');
    expect(bodyNode.props.children).toBe(UNTRUSTED_BODY);
    expect(bodyNode.props.dataDetectorType).toBeUndefined();
    expect(getByText('Shown as plain text for safety.')).toBeTruthy();

    await fireEvent.press(getByText('Reply'));
    expect(onReply).toHaveBeenCalledTimes(1);
  });

  it('keeps saved message visible while offline', async () => {
    const { getByText } = await wrap(
      <MailMessageScreen status="ready" offline message={MESSAGE} />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText(UNTRUSTED_BODY)).toBeTruthy();
  });

  it('confirms trash and locks archive/trash against rapid double taps', async () => {
    let resolveTrash!: () => void;
    const onTrash = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveTrash = resolve;
        })
    );
    let resolveArchive!: () => void;
    const onArchive = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveArchive = resolve;
        })
    );

    const { getByTestId, getAllByText } = await wrap(
      <MailMessageScreen
        status="ready"
        message={MESSAGE}
        onArchive={onArchive}
        onTrash={onTrash}
      />
    );

    await fireEvent.press(getByTestId('mail-message-archive'));
    await fireEvent.press(getByTestId('mail-message-archive'));
    expect(onArchive).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveArchive();
      await Promise.resolve();
    });

    await fireEvent.press(getByTestId('mail-message-trash'));
    expect(onTrash).not.toHaveBeenCalled();

    const trashButtons = getAllByText('Trash');
    const confirmButton = trashButtons[trashButtons.length - 1];
    if (!confirmButton) throw new Error('Missing trash confirm button');
    await fireEvent.press(confirmButton);
    await fireEvent.press(confirmButton);
    expect(onTrash).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveTrash();
      await Promise.resolve();
    });
  });
});
