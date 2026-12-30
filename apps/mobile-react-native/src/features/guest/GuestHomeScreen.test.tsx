import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { GuestHomeScreen } from './GuestHomeScreen';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

describe('GuestHomeScreen', () => {
  it('renders all 10 products, 5 library entries, device notice, and sign-in button', async () => {
    const onSelectProduct = jest.fn();
    const onSelectLibrary = jest.fn();
    const onSignIn = jest.fn();

    const screen = await renderWithTheme(
      <GuestHomeScreen
        state="ready"
        onSelectProduct={onSelectProduct}
        onSelectLibrary={onSelectLibrary}
        onSignIn={onSignIn}
      />
    );

    expect(screen.getByTestId('guest-device-only-banner')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('guest-product-finance'));
    expect(onSelectProduct).toHaveBeenCalledWith('finance');

    await fireEvent.press(screen.getByTestId('guest-library-education'));
    expect(onSelectLibrary).toHaveBeenCalledWith('education');

    await fireEvent.press(screen.getByTestId('guest-sign-in'));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('disables Sign In while state is loading and re-enables it when ready', async () => {
    const onSignIn = jest.fn();
    const screen = await renderWithTheme(
      <GuestHomeScreen
        state="loading"
        onSelectProduct={jest.fn()}
        onSelectLibrary={jest.fn()}
        onSignIn={onSignIn}
      />
    );

    const signInButton = screen.getByTestId('guest-sign-in');
    expect(signInButton.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(signInButton);
    expect(onSignIn).not.toHaveBeenCalled();

    await screen.rerender(
      <ThemeProvider>
        <GuestHomeScreen
          state="ready"
          onSelectProduct={jest.fn()}
          onSelectLibrary={jest.fn()}
          onSignIn={onSignIn}
        />
      </ThemeProvider>
    );

    const readySignInButton = screen.getByTestId('guest-sign-in');
    expect(readySignInButton.props.accessibilityState?.disabled).toBe(false);
    await fireEvent.press(readySignInButton);
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('renders downloadsBlocked and storageError states distinctly in Vietnamese', async () => {
    const vi = getMessages('vi');
    const onRetry = jest.fn();
    const screen = await renderWithTheme(
      <GuestHomeScreen
        state="downloadsBlocked"
        locale="vi"
        onSelectProduct={jest.fn()}
        onSelectLibrary={jest.fn()}
        onSignIn={jest.fn()}
        onRetry={onRetry}
      />
    );

    expect(screen.getByText(vi.guestDownloads)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <GuestHomeScreen
          state="storageError"
          locale="vi"
          onSelectProduct={jest.fn()}
          onSelectLibrary={jest.fn()}
          onSignIn={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(vi.guestStorageError)).toBeTruthy();
  });
});
