import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Button } from '../Button';
import { ThemeProvider } from '../theme';
import { useSubmitLock } from '../useSubmitLock';

function LockHarness({
  locked = false,
  onSave,
  onError,
}: {
  locked?: boolean;
  onSave: () => void | Promise<void>;
  onError?: (error: unknown) => void;
}) {
  const { isLocked, run } = useSubmitLock({ locked, onError });
  return (
    <ThemeProvider reducedMotion>
      <Button
        testID="submit-btn"
        label="Save"
        disabled={isLocked}
        loading={isLocked}
        onPress={() => run(onSave)}
      />
    </ThemeProvider>
  );
}

describe('useSubmitLock', () => {
  test('two quick taps while a promise is open call onSave once, then unlocks on resolve', async () => {
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    await render(<LockHarness onSave={onSave} />);
    const btn = screen.getByTestId('submit-btn');

    await fireEvent.press(btn);
    await fireEvent.press(btn);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('submit-btn')).toBeDisabled();

    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });

    await fireEvent.press(screen.getByTestId('submit-btn'));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('passes rejection to onError without unhandled rejection and allows retry tap', async () => {
    let rejectSave!: (reason: Error) => void;
    const failure = new Error('network down');
    const onError = jest.fn();
    const onSave = jest
      .fn<void | Promise<void>, []>()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            rejectSave = reject;
          })
      )
      .mockImplementationOnce(() => undefined);

    await render(<LockHarness onSave={onSave} onError={onError} />);
    await fireEvent.press(screen.getByTestId('submit-btn'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectSave(failure);
      await Promise.resolve();
    });

    expect(onError).toHaveBeenCalledWith(failure);

    await fireEvent.press(screen.getByTestId('submit-btn'));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('reopens immediately after a synchronous return without external saving prop', async () => {
    const onSave = jest.fn(() => undefined);
    await render(<LockHarness onSave={onSave} />);

    await fireEvent.press(screen.getByTestId('submit-btn'));
    await fireEvent.press(screen.getByTestId('submit-btn'));

    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('catches synchronous throw, forwards to onError, and reopens lock', async () => {
    const boom = new Error('validation rejected');
    const onError = jest.fn();
    const onSave = jest
      .fn<void | Promise<void>, []>()
      .mockImplementationOnce(() => {
        throw boom;
      })
      .mockImplementationOnce(() => undefined);

    await render(<LockHarness onSave={onSave} onError={onError} />);

    await fireEvent.press(screen.getByTestId('submit-btn'));
    expect(onError).toHaveBeenCalledWith(boom);

    await fireEvent.press(screen.getByTestId('submit-btn'));
    expect(onSave).toHaveBeenCalledTimes(2);
  });
});
