import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailComposeScreen } from './MailComposeScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('MailComposeScreen', () => {
  it('validates recipient addresses, splits multiple recipients, and locks send during async promise', async () => {
    let resolveSend: (() => void) | undefined;
    const onSend = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSend = resolve;
        })
    );

    const { getByTestId, getByText } = await wrap(
      <MailComposeScreen
        status="ready"
        fromAddress="me@tuturuuu.com"
        onSend={onSend}
      />
    );

    await fireEvent.changeText(getByTestId('mail-to-input'), 'bad-address');
    await fireEvent.press(getByTestId('mail-send-button'));
    expect(getByText('Enter valid recipient email addresses.')).toBeTruthy();
    expect(onSend).not.toHaveBeenCalled();

    await fireEvent.changeText(
      getByTestId('mail-to-input'),
      'a@tuturuuu.com, b@tuturuuu.com'
    );
    await fireEvent.changeText(getByTestId('mail-subject-input'), 'Hello');
    await fireEvent.changeText(getByTestId('mail-body-input'), 'Plain text');
    await fireEvent.press(getByTestId('mail-send-button'));
    await fireEvent.press(getByTestId('mail-send-button'));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith({
      to: ['a@tuturuuu.com', 'b@tuturuuu.com'],
      cc: [],
      bcc: [],
      subject: 'Hello',
      bodyPlainText: 'Plain text',
    });

    await act(async () => {
      resolveSend?.();
      await Promise.resolve();
    });
  });

  it('keeps draft inputs visible offline and confirms draft deletion', async () => {
    const onDeleteDraft = jest.fn();
    const { getByTestId, getByText } = await wrap(
      <MailComposeScreen
        status="ready"
        offline
        fromAddress="me@tuturuuu.com"
        draftId="d-1"
        initialSubject="Saved draft"
        onSend={jest.fn()}
        onDeleteDraft={onDeleteDraft}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByTestId('mail-subject-input').props.value).toBe('Saved draft');

    await fireEvent.press(getByTestId('mail-delete-draft'));
    await fireEvent.press(getByText('Delete'));
    expect(onDeleteDraft).toHaveBeenCalledTimes(1);
  });

  it('hydrates async draft, reports Cc/Bcc errors on their own fields, clears them on edit, and confirms discard on back', async () => {
    const onBack = jest.fn();
    const onSend = jest.fn();

    const { getByTestId, getByLabelText, queryByText, rerender } = await wrap(
      <MailComposeScreen
        status="loading"
        fromAddress="me@tuturuuu.com"
        onSend={onSend}
        onBack={onBack}
      />
    );

    await rerender(
      <ThemeProvider mode="light">
        <MailComposeScreen
          status="ready"
          fromAddress="me@tuturuuu.com"
          draftId="d-9"
          initialTo="valid@tuturuuu.com"
          initialSubject="Loaded Subject"
          onSend={onSend}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-to-input').props.value).toBe('valid@tuturuuu.com');
    expect(getByTestId('mail-subject-input').props.value).toBe(
      'Loaded Subject'
    );

    await fireEvent.changeText(getByTestId('mail-cc-input'), 'broken-cc');
    await fireEvent.press(getByTestId('mail-send-button'));
    expect(onSend).not.toHaveBeenCalled();
    expect(getByTestId('mail-to-input').props.accessibilityLabel).not.toContain(
      'Enter valid recipient email addresses.'
    );
    expect(getByTestId('mail-cc-input').props.accessibilityLabel).toContain(
      'Enter valid recipient email addresses.'
    );

    await fireEvent.changeText(getByTestId('mail-cc-input'), 'cc@tuturuuu.com');
    expect(queryByText('Enter valid recipient email addresses.')).toBeNull();

    await fireEvent.press(getByLabelText('Back'));
    expect(getByTestId('mail-discard-dialog')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
  });
});
