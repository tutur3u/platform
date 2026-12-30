import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { GuestEntryEditorScreen } from './GuestEntryEditorScreen';
import type { GuestEntryRecord } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const EXISTING_FINANCE: GuestEntryRecord = {
  id: 'f-1',
  product: 'finance',
  title: 'Lunch',
  details: 'Noodles',
  amountMinor: -50000n,
  currency: 'VND',
  dateIso: '2026-12-25T05:00:00Z',
  extraFields: { receiptHash: 'sha256-abc', deviceTag: 'offline-1' },
};

describe('GuestEntryEditorScreen', () => {
  it('validates exact BigInt VND/USD amounts, uses currency-specific keyboards, labels finance kind neutrally, and preserves extraFields', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <GuestEntryEditorScreen
        scopeKey="guest:1"
        product="finance"
        entry={EXISTING_FINANCE}
        onSave={onSave}
      />
    );

    // Finance kind uses neutral Type label (not Expense)
    expect(screen.getByText(en.financeType)).toBeTruthy();

    // VND uses integer number-pad and rejects decimals
    expect(screen.getByTestId('guest-editor-number').props.keyboardType).toBe(
      'number-pad'
    );
    await fireEvent.changeText(
      screen.getByTestId('guest-editor-number'),
      '12.50'
    );
    await fireEvent.press(screen.getByTestId('guest-editor-save'));
    expect(onSave).not.toHaveBeenCalled();

    // Switch currency to USD -> decimal-pad and accept comma decimal
    await fireEvent.press(screen.getByTestId('guest-editor-currency'));
    await fireEvent.press(screen.getByText('USD'));
    expect(screen.getByTestId('guest-editor-number').props.keyboardType).toBe(
      'decimal-pad'
    );
    await fireEvent.changeText(
      screen.getByTestId('guest-editor-number'),
      '12,50'
    );
    await fireEvent.press(screen.getByTestId('guest-editor-save'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'f-1',
        amountMinor: -1250n,
        currency: 'USD',
        extra: '',
        dateIso: '2026-12-25T05:00:00.000Z',
        extraFields: { receiptHash: 'sha256-abc', deviceTag: 'offline-1' },
      })
    );
  });

  it('stamps non-null UTC dateIso and empty string extra on new entries including timers', async () => {
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <GuestEntryEditorScreen
        scopeKey="guest:1"
        product="timer"
        entry={null}
        nowIso="2026-12-26T09:15:00Z"
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('guest-editor-title'),
      'Deep work'
    );
    await fireEvent.press(screen.getByTestId('guest-editor-save'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        product: 'timer',
        title: 'Deep work',
        extra: '',
        dateIso: '2026-12-26T09:15:00.000Z',
      })
    );
  });

  it('displays localized local date/time instead of raw UTC ISO and updates on picker result', async () => {
    const onPickDateTime = jest.fn(async () => '2026-12-26T14:30:00Z');
    const screen = await renderWithTheme(
      <GuestEntryEditorScreen
        scopeKey="guest:1"
        product="calendar"
        entry={null}
        nowIso="2026-12-25T05:00:00Z"
        onSave={jest.fn()}
        onPickDateTime={onPickDateTime}
      />
    );

    const dateField = screen.getByTestId('guest-editor-date');
    const initialDisplay = dateField.props.accessibilityValue?.text;
    expect(initialDisplay).toBeTruthy();
    expect(initialDisplay).not.toBe('2026-12-25T05:00:00Z');
    expect(initialDisplay).not.toBe('2026-12-25T05:00:00.000Z');

    await fireEvent.press(dateField);
    expect(onPickDateTime).toHaveBeenCalledWith('2026-12-25T05:00:00.000Z');
  });

  it('validates inventory quantity as non-negative safe integer and rejects MAX_SAFE_INTEGER overflow', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <GuestEntryEditorScreen
        scopeKey="guest:1"
        product="inventory"
        entry={null}
        nowIso="2026-12-26T08:00:00Z"
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('guest-editor-number').props.keyboardType).toBe(
      'number-pad'
    );
    await fireEvent.changeText(
      screen.getByTestId('guest-editor-title'),
      'Notebooks'
    );

    // Rejects overflow beyond Number.MAX_SAFE_INTEGER
    await fireEvent.changeText(
      screen.getByTestId('guest-editor-number'),
      '9007199254740992'
    );
    await fireEvent.press(screen.getByTestId('guest-editor-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(en.guestInvalidQuantity)).toBeTruthy();

    // Rejects huge digit string
    await fireEvent.changeText(
      screen.getByTestId('guest-editor-number'),
      '99999999999999999999'
    );
    await fireEvent.press(screen.getByTestId('guest-editor-save'));
    expect(onSave).not.toHaveBeenCalled();

    // Accepts zero and valid safe integer
    await fireEvent.changeText(screen.getByTestId('guest-editor-number'), '0');
    await fireEvent.press(screen.getByTestId('guest-editor-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        product: 'inventory',
        title: 'Notebooks',
        quantity: 0,
        extra: '',
        dateIso: '2026-12-26T08:00:00.000Z',
      })
    );
  });

  it('clears validation errors and open discard dialog when switching product or entry within the same scopeKey', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <GuestEntryEditorScreen
        scopeKey="guest:1"
        product="finance"
        entry={EXISTING_FINANCE}
        onSave={jest.fn()}
        onBack={jest.fn()}
      />
    );

    // Trigger validation error and open discard dialog
    await fireEvent.changeText(screen.getByTestId('guest-editor-title'), '');
    await fireEvent.press(screen.getByTestId('guest-editor-save'));
    expect(screen.getByText(en.commonRequired)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText(en.navBack));
    expect(screen.getByTestId('guest-editor-discard-dialog')).toBeTruthy();

    // Switch product within the SAME scopeKey
    await screen.rerender(
      <ThemeProvider>
        <GuestEntryEditorScreen
          scopeKey="guest:1"
          product="notes"
          entry={null}
          onSave={jest.fn()}
          onBack={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByText(en.commonRequired)).toBeNull();
    expect(screen.queryByTestId('guest-editor-discard-dialog')).toBeNull();
    expect(screen.getByTestId('guest-editor-title').props.value).toBe('');
  });

  it('blocks backing out and duplicate saves while save is in flight and keeps draft on save error', async () => {
    const en = getMessages('en');
    let rejectSave!: (reason: Error) => void;
    const onBack = jest.fn();
    const onSave = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );

    const screen = await renderWithTheme(
      <GuestEntryEditorScreen
        scopeKey="guest:1"
        product="notes"
        entry={null}
        onSave={onSave}
        onBack={onBack}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('guest-editor-title'),
      'Unsaved note'
    );
    await fireEvent.press(screen.getByTestId('guest-editor-save'));
    await fireEvent.press(screen.getByTestId('guest-editor-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    // Pressing Back while saving is ignored (neither navigates nor opens discard dialog)
    await fireEvent.press(screen.getByLabelText(en.navBack));
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.queryByTestId('guest-editor-discard-dialog')).toBeNull();

    await act(async () => {
      rejectSave(new Error('storage failed'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('guest-editor-error')).toBeTruthy();
    expect(screen.getByText(en.guestStorageError)).toBeTruthy();
    expect(screen.getByTestId('guest-editor-title').props.value).toBe(
      'Unsaved note'
    );
  });

  it('resets draft text, chosen currency, and discard dialog when scopeKey changes', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <GuestEntryEditorScreen
        scopeKey="guest:1"
        product="finance"
        entry={EXISTING_FINANCE}
        onSave={jest.fn()}
        onBack={jest.fn()}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('guest-editor-title'),
      'Changed locally'
    );
    await fireEvent.press(screen.getByLabelText(en.navBack));
    expect(screen.getByTestId('guest-editor-discard-dialog')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <GuestEntryEditorScreen
          scopeKey="guest:2"
          product="finance"
          entry={null}
          onSave={jest.fn()}
          onBack={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('guest-editor-title').props.value).toBe('');
    expect(screen.queryByTestId('guest-editor-discard-dialog')).toBeNull();
  });

  it('prompts before discarding dirty edits on header back and Android hardware back', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    let hardwareHandler: (() => boolean) | null = null;
    const addSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        hardwareHandler = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        return { remove: jest.fn() };
      });

    try {
      const screen = await renderWithTheme(
        <GuestEntryEditorScreen
          scopeKey="guest:1"
          product="notes"
          entry={null}
          onSave={jest.fn()}
          onBack={onBack}
        />
      );

      await fireEvent.changeText(
        screen.getByTestId('guest-editor-title'),
        'Draft note'
      );

      await act(async () => {
        hardwareHandler?.();
      });
      expect(onBack).not.toHaveBeenCalled();
      expect(screen.getByTestId('guest-editor-discard-dialog')).toBeTruthy();

      await fireEvent.press(
        within(screen.getByTestId('guest-editor-discard-dialog')).getByText(
          en.commonCancel
        )
      );
      expect(screen.queryByTestId('guest-editor-discard-dialog')).toBeNull();

      await fireEvent.press(screen.getByLabelText(en.navBack));
      await fireEvent.press(
        within(screen.getByTestId('guest-editor-discard-dialog')).getByText(
          en.guestDiscardAction
        )
      );
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      addSpy.mockRestore();
    }
  });

  it('reads EN/VI typed and pasted VND/USD amounts and saves stored fractional USD amount unchanged in VI', async () => {
    const onSave = jest.fn();
    const storedUsd: GuestEntryRecord = {
      ...EXISTING_FINANCE,
      id: 'f-usd',
      currency: 'USD',
      amountMinor: -10050n,
    };

    const screen = await renderWithTheme(
      <GuestEntryEditorScreen
        scopeKey="guest:vi-stored"
        product="finance"
        locale="vi"
        entry={storedUsd}
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('guest-editor-number').props.value).toBe('100,5');
    await fireEvent.press(screen.getByTestId('guest-editor-save'));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'f-usd',
        currency: 'USD',
        amountMinor: -10050n,
      })
    );

    for (const [locale, currency, cases] of [
      [
        'en',
        'VND',
        [
          ['50.000', -50000n],
          ['50,000', -50000n],
        ],
      ],
      [
        'vi',
        'VND',
        [
          ['50.000', -50000n],
          ['50,000', -50000n],
        ],
      ],
      [
        'en',
        'USD',
        [
          ['100.50', -10050n],
          ['100,50', -10050n],
          ['1.250,50', -125050n],
          ['1,250.50', -125050n],
        ],
      ],
      [
        'vi',
        'USD',
        [
          ['100.50', -10050n],
          ['100,50', -10050n],
          ['1.250,50', -125050n],
          ['1,250.50', -125050n],
        ],
      ],
    ] as const) {
      await screen.rerender(
        <ThemeProvider>
          <GuestEntryEditorScreen
            scopeKey={`guest:${locale}:${currency}`}
            product="finance"
            locale={locale}
            entry={{ ...EXISTING_FINANCE, currency }}
            onSave={onSave}
          />
        </ThemeProvider>
      );
      for (const [raw, expectedMinor] of cases) {
        await fireEvent.changeText(
          screen.getByTestId('guest-editor-number'),
          raw
        );
        await fireEvent.press(screen.getByTestId('guest-editor-save'));
        expect(onSave).toHaveBeenLastCalledWith(
          expect.objectContaining({ currency, amountMinor: expectedMinor })
        );
      }
    }

    // Ambiguous 1,000 in USD VI is refused.
    const countBefore = onSave.mock.calls.length;
    await fireEvent.changeText(
      screen.getByTestId('guest-editor-number'),
      '1,000'
    );
    await fireEvent.press(screen.getByTestId('guest-editor-save'));
    expect(onSave).toHaveBeenCalledTimes(countBefore);
  });
});
