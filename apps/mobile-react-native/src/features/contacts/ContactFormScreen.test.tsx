import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ContactFormScreen } from './ContactFormScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('ContactFormScreen', () => {
  it('validates name and email, locks save during async promise, and submits trimmed fields', async () => {
    let resolveSave: (() => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { getByTestId, getByText } = await wrap(
      <ContactFormScreen status="ready" onSave={onSave} />
    );

    await fireEvent.press(getByTestId('contact-save'));
    expect(getByText('Enter a full name or display name.')).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();

    await fireEvent.changeText(
      getByTestId('contact-full-name'),
      '  Nguyen Minh Linh  '
    );
    await fireEvent.changeText(getByTestId('contact-email'), 'invalid-email');
    await fireEvent.press(getByTestId('contact-save'));
    expect(getByText('Please enter a valid email address')).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();

    await fireEvent.changeText(
      getByTestId('contact-email'),
      'linh@tuturuuu.com'
    );
    await fireEvent.press(getByTestId('contact-save'));
    await fireEvent.press(getByTestId('contact-save'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      id: undefined,
      fullName: 'Nguyen Minh Linh',
      displayName: '',
      email: 'linh@tuturuuu.com',
      phone: '',
      address: '',
      gender: '',
      note: '',
      isGuest: false,
      archived: false,
    });

    await act(async () => {
      resolveSave?.();
      await Promise.resolve();
    });
  });

  it('keeps contact fields visible while offline', async () => {
    const { getByText, getByTestId } = await wrap(
      <ContactFormScreen
        status="ready"
        offline
        initialContact={{ id: 'c-1', fullName: 'Saved Contact' }}
        onSave={jest.fn()}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByTestId('contact-full-name').props.value).toBe('Saved Contact');
  });

  it('hydrates async contact once when loaded, preserves edits on refresh, locks inputs while saving, and confirms dirty discard', async () => {
    const onBack = jest.fn();
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { getByTestId, getByLabelText, rerender } = await wrap(
      <ContactFormScreen status="loading" onSave={onSave} onBack={onBack} />
    );

    await rerender(
      <ThemeProvider mode="light">
        <ContactFormScreen
          status="ready"
          initialContact={{ id: 'c-5', fullName: 'Loaded Contact' }}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    expect(getByTestId('contact-full-name').props.value).toBe('Loaded Contact');

    await fireEvent.changeText(
      getByTestId('contact-full-name'),
      'Edited Contact'
    );

    await rerender(
      <ThemeProvider mode="light">
        <ContactFormScreen
          status="ready"
          initialContact={{ id: 'c-5', fullName: 'Refreshed Contact' }}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    expect(getByTestId('contact-full-name').props.value).toBe('Edited Contact');

    await fireEvent.press(getByTestId('contact-save'));
    expect(getByTestId('contact-full-name').props.editable).toBe(false);

    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });

    await fireEvent.press(getByLabelText('Back'));
    expect(getByTestId('contact-discard-dialog')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
  });
});
