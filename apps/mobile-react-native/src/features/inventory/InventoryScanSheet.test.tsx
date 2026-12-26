import React from 'react';
import { Text as RNText } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { InventoryScanSheet } from './InventoryScanSheet';
import type {
  InventoryScanCameraRenderProps,
  InventoryScanLookupResult,
} from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('InventoryScanSheet', () => {
  it('starts the injected camera only when the sheet is open and camera permission is granted', async () => {
    const renderCamera = jest.fn((_props: InventoryScanCameraRenderProps) => (
      <RNText>Camera active</RNText>
    ));

    const { rerender, queryByText, getByText } = await wrap(
      <InventoryScanSheet
        visible={false}
        scopeKey="acct-1:ws-1"
        cameraPermission="granted"
        renderCamera={renderCamera}
        onResolveScan={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(renderCamera).not.toHaveBeenCalled();
    expect(queryByText('Camera active')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <InventoryScanSheet
          visible
          scopeKey="acct-1:ws-1"
          cameraPermission="granted"
          renderCamera={renderCamera}
          onResolveScan={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(renderCamera).toHaveBeenCalled();
    expect(getByText('Camera active')).toBeTruthy();
  });

  it('explains denied camera permission, offers phone settings, and keeps manual code entry working', async () => {
    const onOpenSettings = jest.fn();
    const onResolveScan = jest.fn(
      async (): Promise<InventoryScanLookupResult> => ({
        status: 'search',
        query: '8934567890123',
      })
    );
    const onClose = jest.fn();

    const { getByTestId, getByText } = await wrap(
      <InventoryScanSheet
        visible
        scopeKey="acct-1:ws-1"
        cameraPermission="denied"
        onOpenSettings={onOpenSettings}
        onResolveScan={onResolveScan}
        onClose={onClose}
      />
    );

    expect(getByTestId('inventory-scan-permission-denied')).toBeTruthy();
    await fireEvent.press(getByText('Open settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    await fireEvent.changeText(
      getByTestId('inventory-scan-manual-input'),
      '8934567890123'
    );
    await fireEvent.press(getByTestId('inventory-scan-manual-submit'));

    expect(onResolveScan).toHaveBeenCalledWith(
      { kind: 'search', query: '8934567890123' },
      '8934567890123'
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('deduplicates repeated camera reads of the same code until it leaves the picture and never adds on unknown codes', async () => {
    let cameraProps: InventoryScanCameraRenderProps | null = null;
    const onResolveScan = jest.fn(
      async (): Promise<InventoryScanLookupResult> => ({
        status: 'not-found',
        code: 'UNKNOWN-123',
      })
    );
    const onClose = jest.fn();

    const { getByTestId } = await wrap(
      <InventoryScanSheet
        visible
        scopeKey="acct-1:ws-1"
        cameraPermission="granted"
        renderCamera={(props) => {
          cameraProps = props;
          return <RNText>Camera</RNText>;
        }}
        onResolveScan={onResolveScan}
        onClose={onClose}
      />
    );

    expect(cameraProps).not.toBeNull();
    await act(async () => {
      cameraProps!.onCodeDetected('UNKNOWN-123');
      await Promise.resolve();
    });

    // Consecutive reads of the same code in the picture count once.
    await act(async () => {
      cameraProps!.onCodeDetected('UNKNOWN-123');
      cameraProps!.onCodeDetected('UNKNOWN-123');
      await Promise.resolve();
    });
    expect(onResolveScan).toHaveBeenCalledTimes(1);
    expect(getByTestId('inventory-scan-feedback-error')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    // Once the code leaves the picture, reading it again counts once more.
    await act(async () => {
      cameraProps!.onFrameEmpty?.();
      cameraProps!.onCodeDetected('UNKNOWN-123');
      await Promise.resolve();
    });
    expect(onResolveScan).toHaveBeenCalledTimes(2);
  });

  it('does not deduplicate a second barcode seen in the same tick while the first lookup is in flight', async () => {
    let cameraProps: InventoryScanCameraRenderProps | null = null;
    let resolveFirst: ((res: InventoryScanLookupResult) => void) | undefined;
    const onResolveScan = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<InventoryScanLookupResult>((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockResolvedValueOnce({ status: 'not-found', code: 'CODE-B' });

    await wrap(
      <InventoryScanSheet
        visible
        scopeKey="acct-1:ws-1"
        cameraPermission="granted"
        renderCamera={(props) => {
          cameraProps = props;
          return <RNText>Camera</RNText>;
        }}
        onResolveScan={onResolveScan}
        onClose={jest.fn()}
      />
    );

    expect(cameraProps).not.toBeNull();
    // Both codes arrive in the same tick before React re-renders.
    await act(async () => {
      cameraProps!.onCodeDetected('CODE-A');
      cameraProps!.onCodeDetected('CODE-B');
    });
    expect(onResolveScan).toHaveBeenCalledTimes(1);

    // Finish CODE-A.
    await act(async () => {
      resolveFirst?.({ status: 'not-found', code: 'CODE-A' });
      await Promise.resolve();
    });

    // Next frame showing CODE-B must be accepted rather than silently deduplicated.
    await act(async () => {
      cameraProps!.onCodeDetected('CODE-B');
      await Promise.resolve();
    });
    expect(onResolveScan).toHaveBeenCalledTimes(2);
    expect(onResolveScan).toHaveBeenLastCalledWith(
      { kind: 'search', query: 'CODE-B' },
      'CODE-B'
    );
  });

  it('treats scanned codes as plain text, rejects unsupported URI schemes, retains typed input on failure, and resets on scopeKey change', async () => {
    let resolveLookup: ((res: InventoryScanLookupResult) => void) | undefined;
    const onResolveScan = jest.fn(
      () =>
        new Promise<InventoryScanLookupResult>((resolve) => {
          resolveLookup = resolve;
        })
    );
    const onClose = jest.fn();

    const { getByTestId, rerender } = await wrap(
      <InventoryScanSheet
        visible
        scopeKey="acct-1:ws-1"
        cameraSupported={false}
        onResolveScan={onResolveScan}
        onClose={onClose}
      />
    );

    // Unsupported URI schemes never trigger lookup or open as URLs.
    await fireEvent.changeText(
      getByTestId('inventory-scan-manual-input'),
      'https://evil.example/steal?token=1'
    );
    await fireEvent.press(getByTestId('inventory-scan-manual-submit'));
    expect(onResolveScan).not.toHaveBeenCalled();
    expect(getByTestId('inventory-scan-feedback-error')).toBeTruthy();
    expect(getByTestId('inventory-scan-manual-input').props.value).toBe(
      'https://evil.example/steal?token=1'
    );

    // Start an async lookup, then switch scopeKey before it resolves.
    await fireEvent.changeText(
      getByTestId('inventory-scan-manual-input'),
      'Matcha'
    );
    await fireEvent.press(getByTestId('inventory-scan-manual-submit'));
    expect(onResolveScan).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <InventoryScanSheet
          visible
          scopeKey="acct-2:ws-2"
          cameraSupported={false}
          onResolveScan={onResolveScan}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getByTestId('inventory-scan-manual-input').props.value).toBe('');

    // Late resolution from previous scope is ignored (no second onClose).
    await act(async () => {
      resolveLookup?.({ status: 'search', query: 'Matcha' });
      await Promise.resolve();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
