import React from 'react';
import { BackHandler, StyleSheet } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { OfficeSlidesReaderScreen } from './OfficeSlidesReaderScreen';
import type { OfficeSlidesDeck } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const DECK: OfficeSlidesDeck = {
  id: 'dk-1',
  title: 'Q4 Review',
  supported: true,
  slides: [
    {
      index: 0,
      heading: 'Welcome',
      bodyText: 'Agenda overview',
      speakerNotes: 'Introduce team leads',
    },
    {
      index: 1,
      heading: 'Metrics',
      bodyText: 'Revenue up 20%',
      speakerNotes: '   ',
    },
  ],
};

describe('OfficeSlidesReaderScreen', () => {
  it('renders slide headings with valid typography, steps through slides, handles speaker notes and presenter mode, and resets on scopeKey change', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    let backCallback: (() => boolean | null | undefined) | null = null;
    const addListenerSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        backCallback = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: jest.fn() };
      });

    const screen = await renderWithTheme(
      <OfficeSlidesReaderScreen
        scopeKey="u1:ws1"
        status="ready"
        deck={DECK}
        onBack={onBack}
      />
    );

    const heading = screen.getByTestId('slides-reader-heading');
    const flatStyle = StyleSheet.flatten(heading.props.style);
    expect(flatStyle.fontSize).toBeGreaterThan(0);

    expect(screen.getByTestId('slides-reader-readonly-badge')).toBeTruthy();
    expect(screen.getByText('Introduce team leads')).toBeTruthy();
    expect(
      screen.getByTestId('slides-reader-prev').props.accessibilityState
        ?.disabled
    ).toBe(true);

    await fireEvent.press(screen.getByTestId('slides-reader-next'));
    expect(
      within(screen.getByTestId('slides-reader-canvas')).getByText('Metrics')
    ).toBeTruthy();
    expect(screen.getByText(en.slidesNotesEmpty)).toBeTruthy();
    expect(
      screen.getByTestId('slides-reader-next').props.accessibilityState
        ?.disabled
    ).toBe(true);

    await fireEvent.press(screen.getByTestId('slides-reader-present-toggle'));
    expect(screen.queryByTestId('slides-reader-notes')).toBeNull();

    // Hardware back exits presenter mode without leaving screen
    await act(async () => {
      backCallback?.();
    });
    expect(await screen.findByTestId('slides-reader-notes')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();

    // Enter presenter mode again, then change scopeKey to verify full reset
    await fireEvent.press(screen.getByTestId('slides-reader-present-toggle'));
    expect(screen.queryByTestId('slides-reader-notes')).toBeNull();

    await screen.rerender(
      <ThemeProvider>
        <OfficeSlidesReaderScreen
          scopeKey="u2:ws2"
          status="ready"
          deck={DECK}
          onBack={onBack}
        />
      </ThemeProvider>
    );
    expect(
      within(screen.getByTestId('slides-reader-canvas')).getByText('Welcome')
    ).toBeTruthy();
    expect(screen.getByTestId('slides-reader-notes')).toBeTruthy();

    addListenerSpy.mockRestore();
  });

  it('hides deck title, Present button, and cached slides on no-permission and shows permission copy', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <OfficeSlidesReaderScreen
        scopeKey="u1:ws1"
        status="no-permission"
        offline
        deck={DECK}
      />
    );

    expect(screen.getByText(en.officeSlidesTitle)).toBeTruthy();
    expect(screen.queryByText('Q4 Review')).toBeNull();
    expect(screen.queryByTestId('slides-reader-present-toggle')).toBeNull();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.getByText(en.screenNoPermissionDescription)).toBeTruthy();
    expect(screen.queryByText(en.officeUnsupportedTitle)).toBeNull();
    expect(screen.queryByTestId('slides-reader-canvas')).toBeNull();
  });

  it('shows unsupported fallback when deck is null or unsupported, and keeps cached deck visible offline', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <OfficeSlidesReaderScreen scopeKey="u1:ws1" status="ready" deck={null} />
    );
    expect(screen.getByTestId('slides-reader-unsupported')).toBeTruthy();
    expect(screen.getByText(en.officeUnsupportedTitle)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <OfficeSlidesReaderScreen
          scopeKey="u1:ws1"
          status="ready"
          deck={{ ...DECK, supported: false }}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.officeUnsupportedTitle)).toBeTruthy();
    expect(screen.getByText(en.officeUnsupportedDescription)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <OfficeSlidesReaderScreen
          scopeKey="u1:ws1"
          status="error"
          offline
          locale="vi"
          deck={DECK}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(
      within(screen.getByTestId('slides-reader-canvas')).getByText('Welcome')
    ).toBeTruthy();
  });
});
