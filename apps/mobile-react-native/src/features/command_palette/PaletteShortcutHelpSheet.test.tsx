import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { PaletteShortcutHelpSheet } from './PaletteShortcutHelpSheet';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);

describe('PaletteShortcutHelpSheet', () => {
  it('lists every Flutter shortcut with macOS hints, New item description, and palette navigation keys', async () => {
    const en = getMessages('en');
    const screen = await wrap(
      <PaletteShortcutHelpSheet
        scopeKey="u1:ws1"
        visible
        platform="macos"
        onClose={jest.fn()}
      />
    );

    expect(screen.getByText(en.commandPaletteTitle)).toBeTruthy();
    expect(screen.getByText('⌘K')).toBeTruthy();
    expect(screen.getByText('⌘1')).toBeTruthy();
    expect(screen.getByText('⌘2')).toBeTruthy();
    expect(screen.getByText('⌘3')).toBeTruthy();
    expect(screen.getByText('⌘4')).toBeTruthy();
    expect(screen.getByText('⌘5')).toBeTruthy();
    expect(screen.getByText('⌘,')).toBeTruthy();
    expect(screen.getByText('⌘/')).toBeTruthy();
    expect(screen.getByText('⌘N')).toBeTruthy();
    expect(screen.getByText(en.commandPaletteNewItemDescription)).toBeTruthy();
    expect(screen.getByText(en.commandPaletteMoveSelection)).toBeTruthy();
    expect(screen.getByText('↑ / ↓')).toBeTruthy();
    expect(screen.getByText(en.commandPaletteRunSelection)).toBeTruthy();
    expect(screen.getByText(en.commandPaletteEnterKey)).toBeTruthy();
    expect(screen.getByText(en.commandPaletteEscapeKey)).toBeTruthy();
  });

  it('formats Ctrl+ hints on non-macOS platforms and auto-closes when scopeKey changes', async () => {
    const onClose = jest.fn();
    const screen = await wrap(
      <PaletteShortcutHelpSheet
        scopeKey="u1:ws1"
        visible
        platform="other"
        onClose={onClose}
      />
    );

    expect(screen.getByText('Ctrl+K')).toBeTruthy();
    expect(screen.getByText('Ctrl+N')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <PaletteShortcutHelpSheet
          scopeKey="u2:ws2"
          visible
          platform="other"
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders loading, empty, error with retry, offline, and no-permission states', async () => {
    const en = getMessages('en');
    const onRetry = jest.fn();

    const screen = await wrap(
      <PaletteShortcutHelpSheet
        scopeKey="u1:ws1"
        visible
        status="loading"
        onClose={jest.fn()}
      />
    );
    expect(screen.getByLabelText(en.commonLoading)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <PaletteShortcutHelpSheet
          scopeKey="u1:ws1"
          visible
          status="empty"
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('shortcut-help-empty')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <PaletteShortcutHelpSheet
          scopeKey="u1:ws1"
          visible
          status="error"
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('shortcut-help-error')).toBeTruthy();
    await fireEvent.press(screen.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <PaletteShortcutHelpSheet
          scopeKey="u1:ws1"
          visible
          status="ready"
          offline
          platform="macos"
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('shortcut-help-offline-banner')).toBeTruthy();
    expect(screen.getByText('⌘K')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <PaletteShortcutHelpSheet
          scopeKey="u1:ws1"
          visible
          status="no-permission"
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('shortcut-help-no-permission')).toBeTruthy();
    expect(screen.queryByText('⌘K')).toBeNull();
    expect(screen.queryByText('Ctrl+K')).toBeNull();
  });
});
