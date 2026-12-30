import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { StorefrontFormScreen } from './StorefrontFormScreen';
import type { Storefront } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const STOREFRONT: Storefront = {
  id: 'sf-1',
  name: 'Booth Shop',
  slug: 'booth-shop',
  currency: 'VND',
  status: 'published',
  visibility: 'public',
  checkoutMode: 'polar',
  accentColor: '#123456',
  themePreset: 'minimal',
  layoutStyle: 'grid',
  surfaceStyle: 'solid',
  cornerStyle: 'rounded',
  showInventoryBadges: true,
  analyticsEnabled: true,
  listingsCount: 4,
  customMeta: 'keep-me',
};

describe('StorefrontFormScreen', () => {
  it('preserves checkoutMode, accentColor, and unknown fields when saving an existing storefront', async () => {
    const onSave = jest.fn();
    const { getByTestId } = await wrap(
      <StorefrontFormScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        initialStorefront={STOREFRONT}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      getByTestId('storefront-form-name'),
      'Booth Updated'
    );
    await fireEvent.press(getByTestId('storefront-form-save'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'sf-1',
        name: 'Booth Updated',
        checkoutMode: 'polar',
        accentColor: '#123456',
        customMeta: 'keep-me',
      })
    );
  });

  it('preserves switch and select edits across prop refreshes and resets on scopeKey change', async () => {
    const onSave = jest.fn();
    const { getByTestId, rerender } = await wrap(
      <StorefrontFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        initialStorefront={STOREFRONT}
        onSave={onSave}
      />
    );

    await fireEvent.press(getByTestId('storefront-form-analytics'));
    await rerender(
      <ThemeProvider mode="light">
        <StorefrontFormScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          initialStorefront={{ ...STOREFRONT, analyticsEnabled: true }}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByTestId('storefront-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ analyticsEnabled: false })
    );

    await rerender(
      <ThemeProvider mode="light">
        <StorefrontFormScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          canManage={false}
          initialStorefront={null}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(getByTestId('storefront-form-name').props.value).toBe('');
    expect(getByTestId('storefront-form-name').props.editable).toBe(false);
  });

  it('uses generic no-permission messaging in VI', async () => {
    const { getByText, queryByText } = await wrap(
      <StorefrontFormScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        locale="vi"
        onSave={jest.fn()}
      />
    );

    expect(getByText('Không có quyền truy cập')).toBeTruthy();
    expect(queryByText(/project management/i)).toBeNull();
  });

  it('shows only the general area title and hides edit title, subtitle, and fields when status is no-permission', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <StorefrontFormScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        initialStorefront={STOREFRONT}
        canManage
        onSave={jest.fn()}
      />
    );

    expect(getByText('Storefront')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Edit store')).toBeNull();
    expect(queryByText('Booth Shop')).toBeNull();
    expect(
      queryByText(
        'Configure identity, checkout, visibility, and the visual presentation of this store.'
      )
    ).toBeNull();
    expect(queryByTestId('storefront-form-name')).toBeNull();
    expect(queryByTestId('storefront-form-save')).toBeNull();
  });

  it('closes open picker sheet, unlocks save, and ignores late save rejection when scopeKey changes', async () => {
    let rejectSave: ((err: Error) => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );
    const onSaveError = jest.fn();

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <StorefrontFormScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        initialStorefront={STOREFRONT}
        onSave={onSave}
        onSaveError={onSaveError}
      />
    );

    await fireEvent.press(getByTestId('storefront-form-status'));
    expect(
      getByTestId('storefront-form-status').props.accessibilityState.expanded
    ).toBe(true);

    await fireEvent.press(getByTestId('storefront-form-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <StorefrontFormScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          initialStorefront={null}
          onSave={onSave}
          onSaveError={onSaveError}
        />
      </ThemeProvider>
    );

    expect(
      getByTestId('storefront-form-status').props.accessibilityState.expanded
    ).toBe(false);

    await act(async () => {
      rejectSave?.(new Error('Stale save error'));
      await Promise.resolve();
    });

    expect(onSaveError).not.toHaveBeenCalled();
    expect(queryByTestId('screen-error-banner')).toBeNull();
  });
});
