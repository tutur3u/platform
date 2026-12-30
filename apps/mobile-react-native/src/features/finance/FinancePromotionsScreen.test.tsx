import React from 'react';
import { BackHandler } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { FinancePromotionsScreen } from './FinancePromotionsScreen';
import {
  formatPromotionDraftValue,
  isPromotionUsedUp,
  parsePromotionMaxUses,
  parsePromotionValue,
  toPromotionApiBody,
} from './promotionLogic';
import type { FinancePromotionRecord } from './promotionTypes';

const PROMOTIONS: readonly FinancePromotionRecord[] = [
  {
    id: 'spring',
    name: 'Spring sale',
    code: 'SPRING10',
    value: '10',
    useRatio: true,
    maxUses: 50,
    currentUses: 12,
    description: 'Seasonal discount',
    createdAt: '2026-01-01T00:00:00.000Z',
    preservedFields: { campaignTag: 'q1' },
  },
  {
    id: 'loyal',
    name: 'Loyal customer',
    code: 'LOYAL',
    value: '50000',
    useRatio: false,
    maxUses: null,
    currentUses: 4,
    createdAt: '2026-02-01T00:00:00.000Z',
    preservedFields: { tier: 'vip' },
  },
  {
    id: 'launch',
    name: 'Launch week',
    code: 'LAUNCH',
    value: '20',
    useRatio: true,
    maxUses: 5,
    currentUses: 5,
  },
];

describe('promotionLogic exact parsing and usage', () => {
  test('parses percentage (arbitrary precision) and fixed currency values via shared reader, refusing ambiguous 1-vs-1000 inputs', () => {
    expect(parsePromotionValue('10,5', true, 'USD', 'en')).toBe('10.5');
    expect(parsePromotionValue('10.5', true, 'USD', 'vi')).toBe('10.5');
    expect(parsePromotionValue('33.333', true, 'USD', 'en')).toBe('33.333');
    expect(parsePromotionValue('33,333', true, 'USD', 'vi')).toBe('33.333');
    expect(parsePromotionValue('33,333', true, 'USD', 'en')).toBe('33.333');
    expect(parsePromotionValue('33.333', true, 'USD', 'vi')).toBe('33.333');
    expect(parsePromotionValue('7,125', true, 'USD', 'en')).toBe('7.125');
    expect(parsePromotionValue('7.125', true, 'USD', 'vi')).toBe('7.125');
    expect(parsePromotionValue('100', true, 'USD', 'en')).toBe('100');
    expect(parsePromotionValue('0', true, 'USD', 'en')).toBe('0');
    expect(parsePromotionValue('100.01', true, 'USD', 'en')).toBeNull();
    expect(parsePromotionValue('1,250.50', true, 'USD', 'en')).toBeNull();
    expect(parsePromotionValue('-5', true, 'USD', 'en')).toBeNull();

    expect(parsePromotionValue('100,50', false, 'USD', 'en')).toBe('100.5');
    expect(parsePromotionValue('100.50', false, 'USD', 'vi')).toBe('100.5');
    expect(parsePromotionValue('1.250,50', false, 'USD', 'en')).toBe('1250.5');
    expect(parsePromotionValue('1,250.50', false, 'USD', 'vi')).toBe('1250.5');
    expect(parsePromotionValue('50.000', false, 'VND', 'vi')).toBe('50000');
    expect(parsePromotionValue('50,000', false, 'VND', 'en')).toBe('50000');
    // VND has 0 decimals so both 50.000 and 50,000 mean 50000 in both languages.
    expect(parsePromotionValue('50.000', false, 'VND', 'en')).toBe('50000');
    expect(parsePromotionValue('50,000', false, 'VND', 'vi')).toBe('50000');
    // Ambiguous 1-vs-1,000 amounts in 2-decimal currencies are refused, never guessed.
    expect(parsePromotionValue('1.250', false, 'USD', 'en')).toBeNull();
    expect(parsePromotionValue('1,000', false, 'USD', 'vi')).toBeNull();
    expect(parsePromotionValue('50,5', false, 'VND', 'vi')).toBeNull();

    // Stored amounts use toAmountInputText with the person's decimal separator.
    expect(
      formatPromotionDraftValue(
        { ...PROMOTIONS[0]!, value: '33.333', useRatio: true },
        'USD',
        'vi'
      )
    ).toBe('33,333');
    expect(
      formatPromotionDraftValue(
        { ...PROMOTIONS[1]!, value: '12.50', useRatio: false },
        'USD',
        'vi'
      )
    ).toBe('12,5');

    expect(parsePromotionMaxUses('')).toEqual({ value: null, valid: true });
    expect(parsePromotionMaxUses('50')).toEqual({ value: 50, valid: true });
    expect(parsePromotionMaxUses('0')).toEqual({ value: null, valid: false });
    expect(parsePromotionMaxUses('3.5')).toEqual({ value: null, valid: false });

    expect(isPromotionUsedUp(PROMOTIONS[0]!)).toBe(false);
    expect(isPromotionUsedUp(PROMOTIONS[2]!)).toBe(true);
  });
});

describe('FinancePromotionsScreen states, permissions, and privacy', () => {
  test('renders loading, empty, error with retry, offline, and no-permission without leaking records', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="loading"
          currency="VND"
          promotions={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="empty"
          currency="VND"
          promotions={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No promotions')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="error"
          currency="VND"
          promotions={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          offline
          currency="VND"
          promotions={PROMOTIONS}
          showAmounts
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Spring sale')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          currency="VND"
          promotions={PROMOTIONS}
          canCreatePromotion
          canUpdatePromotion
          canDeletePromotion
          onSavePromotion={jest.fn()}
          onDeletePromotion={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Promotions')).toBeOnTheScreen();
    expect(screen.queryByText('Spring sale')).toBeNull();
    expect(screen.queryByTestId('finance-promotions-create')).toBeNull();
    expect(
      screen.queryByTestId('finance-promotions-toggle-amounts')
    ).toBeNull();
  });

  test('hides fixed-amount promotion values in list, edit form, and accessibility labels when showAmounts is false', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="VND"
          promotions={PROMOTIONS}
          showAmounts={false}
          canUpdatePromotion
          onSavePromotion={jest.fn()}
        />
      </ThemeProvider>
    );

    // Percent stays visible; fixed amount is masked
    expect(screen.getByText('10%')).toBeOnTheScreen();
    expect(screen.queryByText('50.000 ₫')).toBeNull();
    expect(screen.getByText('••••••')).toBeOnTheScreen();
    expect(
      screen.getByTestId('finance-promotion-row-loyal').props.accessibilityLabel
    ).toContain('Hidden amount');

    // Opening edit form for fixed-amount promotion never puts hidden amount into input or label.
    await fireEvent.press(screen.getByTestId('finance-promotion-row-loyal'));
    const valueField = screen.getByTestId('promotion-value');
    expect(valueField.props.value).toBe('');
    expect(valueField.props.secureTextEntry).toBe(true);
    expect(valueField.props.accessibilityLabel).toContain('Hidden amount');
    expect(valueField.props.accessibilityLabel).not.toContain('50000');

    // Switching unit tab to Percent never reveals the hidden fixed amount.
    await fireEvent.press(screen.getByText('Percent'));
    expect(screen.getByTestId('promotion-value').props.value).toBe('');
    expect(screen.queryByDisplayValue('50000')).toBeNull();
  });

  test('validates, creates, preserves unshown fields on edit, deletes with named dialog, and handles background refresh & failure retention', async () => {
    let hardwareBackCallback!: () => boolean;
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        hardwareBackCallback = handler as () => boolean;
        return { remove: jest.fn() };
      });

    const onSavePromotion = jest
      .fn()
      .mockRejectedValueOnce({
        statusCode: 409,
        message: 'Code already exists',
      })
      .mockResolvedValueOnce(undefined);
    const onDeletePromotion = jest.fn().mockResolvedValue(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          promotions={PROMOTIONS}
          showAmounts
          canCreatePromotion
          canUpdatePromotion
          canDeletePromotion
          onSavePromotion={onSavePromotion}
          onDeletePromotion={onDeletePromotion}
        />
      </ThemeProvider>
    );

    // Create validation
    await fireEvent.press(screen.getByTestId('finance-promotions-create'));
    await fireEvent.changeText(screen.getByTestId('promotion-value'), '150');
    await fireEvent.press(screen.getByTestId('promotion-save'));
    expect(screen.getByText('Enter a name')).toBeOnTheScreen();
    expect(screen.getByText('Enter a code')).toBeOnTheScreen();
    expect(
      screen.getByText('Enter a discount from 0 to 100%')
    ).toBeOnTheScreen();
    expect(onSavePromotion).not.toHaveBeenCalled();

    // Submit valid values; first attempt fails with 409 -> form stays open with typed text
    await fireEvent.changeText(
      screen.getByTestId('promotion-name'),
      'Autumn sale'
    );
    await fireEvent.changeText(
      screen.getByTestId('promotion-code'),
      'AUTUMN15'
    );
    await fireEvent.changeText(screen.getByTestId('promotion-value'), '15,5');
    await fireEvent.changeText(screen.getByTestId('promotion-max-uses'), '20');
    await fireEvent.press(screen.getByTestId('promotion-save'));

    expect(await screen.findByText('Code already exists')).toBeOnTheScreen();
    expect(screen.getByTestId('promotion-name').props.value).toBe(
      'Autumn sale'
    );
    expect(screen.getByTestId('promotion-code').props.value).toBe('AUTUMN15');

    // Android hardware back prompts discard confirmation
    hardwareBackCallback();
    expect(
      await screen.findByTestId('promotion-discard-dialog')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Discard'));

    // Edit existing promotion: background refresh keeps touched name, updates untouched description, and carries unshown fields
    await fireEvent.press(screen.getByTestId('finance-promotion-row-spring'));
    await fireEvent.changeText(
      screen.getByTestId('promotion-name'),
      'Spring VIP'
    );

    const refreshedPromotions: readonly FinancePromotionRecord[] = [
      {
        ...PROMOTIONS[0]!,
        name: 'Server Renamed',
        description: 'Refreshed from server',
      },
      PROMOTIONS[1]!,
      PROMOTIONS[2]!,
    ];

    await rerender(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          promotions={refreshedPromotions}
          showAmounts
          canCreatePromotion
          canUpdatePromotion
          canDeletePromotion
          onSavePromotion={onSavePromotion}
          onDeletePromotion={onDeletePromotion}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('promotion-name').props.value).toBe('Spring VIP');
    expect(screen.getByTestId('promotion-description').props.value).toBe(
      'Refreshed from server'
    );

    await fireEvent.press(screen.getByTestId('promotion-save'));
    expect(onSavePromotion).toHaveBeenLastCalledWith({
      id: 'spring',
      name: 'Spring VIP',
      code: 'SPRING10',
      description: 'Refreshed from server',
      value: '10',
      unit: 'percentage',
      max_uses: 50,
    });
    const wire = toPromotionApiBody(onSavePromotion.mock.calls.at(-1)![0]);
    expect(Object.keys(wire).sort()).toEqual([
      'code',
      'description',
      'max_uses',
      'name',
      'unit',
      'value',
    ]);

    // Delete asks confirmation with promotion's name
    await fireEvent.press(screen.getByTestId('finance-promotion-row-loyal'));
    await fireEvent.press(screen.getByTestId('promotion-delete'));
    expect(screen.getByText('Delete Loyal customer?')).toBeOnTheScreen();
    expect(screen.getByText('This cannot be undone.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Delete'));
    expect(onDeletePromotion).toHaveBeenCalledWith('loyal');

    // Switching scopeKey closes open sheet and resets draft
    await fireEvent.press(screen.getByTestId('finance-promotions-create'));
    await fireEvent.changeText(
      screen.getByTestId('promotion-name'),
      'Temp draft'
    );
    await rerender(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-2"
          status="ready"
          currency="USD"
          promotions={[]}
          showAmounts
          canCreatePromotion
          onSavePromotion={onSavePromotion}
        />
      </ThemeProvider>
    );
    expect(screen.queryByText('Temp draft')).toBeNull();

    backSpy.mockRestore();
  });

  test('prevents duplicate saves on double tap and closes edit sheet if update permission is revoked', async () => {
    let resolveSave!: () => void;
    const onSavePromotion = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          promotions={PROMOTIONS}
          showAmounts
          canCreatePromotion
          canUpdatePromotion
          onSavePromotion={onSavePromotion}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-promotion-row-spring'));
    await fireEvent.press(screen.getByTestId('promotion-save'));
    await fireEvent.press(screen.getByTestId('promotion-save'));
    expect(onSavePromotion).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveSave();
    });

    // Open edit again then revoke update_inventory permission -> sheet closes immediately
    await fireEvent.press(screen.getByTestId('finance-promotion-row-spring'));
    expect(screen.getByTestId('promotion-form-sheet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          promotions={PROMOTIONS}
          showAmounts
          canCreatePromotion={false}
          canUpdatePromotion={false}
          onSavePromotion={onSavePromotion}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('promotion-form-sheet')).toBeNull();
    expect(screen.queryByTestId('finance-promotions-create')).toBeNull();
  });

  test('omits blank description on create, sends empty string when cleared on edit, allows >2-decimal percent edit, closes after save during refresh, and ignores late errors on scopeKey change', async () => {
    let resolveSave!: () => void;
    let rejectDelete!: (err: unknown) => void;
    const onSavePromotion = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveSave = resolve;
          })
      );
    const onDeletePromotion = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectDelete = reject;
        })
    );

    const fractionalPromo: FinancePromotionRecord = {
      id: 'frac',
      name: 'One third off',
      code: 'THIRD',
      value: '33.333',
      useRatio: true,
      maxUses: null,
      currentUses: 0,
      description: 'Remove me',
    };

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          promotions={[fractionalPromo]}
          showAmounts
          canCreatePromotion
          canUpdatePromotion
          canDeletePromotion
          onSavePromotion={onSavePromotion}
          onDeletePromotion={onDeletePromotion}
        />
      </ThemeProvider>
    );

    // Create with blank description omits description (never null) and uses snake_case max_uses.
    await fireEvent.press(screen.getByTestId('finance-promotions-create'));
    await fireEvent.changeText(
      screen.getByTestId('promotion-name'),
      'New deal'
    );
    await fireEvent.changeText(screen.getByTestId('promotion-code'), 'NEW10');
    await fireEvent.changeText(screen.getByTestId('promotion-value'), '10');
    await fireEvent.press(screen.getByTestId('promotion-save'));
    expect(onSavePromotion).toHaveBeenCalledWith({
      name: 'New deal',
      code: 'NEW10',
      value: '10',
      unit: 'percentage',
      max_uses: null,
    });
    expect('description' in onSavePromotion.mock.calls[0]![0]).toBe(false);

    // Edit promotion with 33.333% discount, clear description, and refresh promotions while save is in flight.
    await fireEvent.press(screen.getByTestId('finance-promotion-row-frac'));
    await fireEvent.changeText(
      screen.getByTestId('promotion-name'),
      'One third VIP'
    );
    await fireEvent.changeText(screen.getByTestId('promotion-description'), '');
    await fireEvent.press(screen.getByTestId('promotion-save'));

    expect(onSavePromotion).toHaveBeenLastCalledWith({
      id: 'frac',
      name: 'One third VIP',
      code: 'THIRD',
      description: '',
      value: '33.333',
      unit: 'percentage',
      max_uses: null,
    });

    // Background refresh arrives while save is in flight -> sheet still closes when save resolves.
    await rerender(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          currency="USD"
          promotions={[{ ...fractionalPromo, currentUses: 1 }]}
          showAmounts
          canCreatePromotion
          canUpdatePromotion
          canDeletePromotion
          onSavePromotion={onSavePromotion}
          onDeletePromotion={onDeletePromotion}
        />
      </ThemeProvider>
    );
    resolveSave();
    await waitFor(() => {
      expect(screen.queryByTestId('promotion-form-sheet')).toBeNull();
    });

    // Start delete, switch scopeKey, then reject -> late error must not appear in new scope.
    await fireEvent.press(screen.getByTestId('finance-promotion-row-frac'));
    await fireEvent.press(screen.getByTestId('promotion-delete'));
    await fireEvent.press(screen.getByText('Delete'));

    await rerender(
      <ThemeProvider reducedMotion>
        <FinancePromotionsScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          currency="USD"
          promotions={[]}
          showAmounts
          canDeletePromotion
          onDeletePromotion={onDeletePromotion}
        />
      </ThemeProvider>
    );
    rejectDelete({ statusCode: 409, message: 'Old workspace delete error' });
    await waitFor(() => {
      expect(screen.queryByText('Old workspace delete error')).toBeNull();
    });
  });
});
