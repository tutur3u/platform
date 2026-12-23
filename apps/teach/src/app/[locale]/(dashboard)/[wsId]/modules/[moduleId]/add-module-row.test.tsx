import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddModuleRow } from './add-module-row';

afterEach(cleanup);

function renderRow() {
  let succeed: () => void = () => {};
  let fail: (error: Error) => void = () => {};
  const onAdd = vi.fn(
    (_name: string) =>
      new Promise<void>((resolve, reject) => {
        succeed = resolve;
        fail = reject;
      })
  );
  const onCancel = vi.fn();
  render(<AddModuleRow isAdding={false} onAdd={onAdd} onCancel={onCancel} />);
  return {
    fail: () => act(async () => fail(new Error('offline'))),
    onAdd,
    onCancel,
    succeed: () => act(async () => succeed()),
  };
}

const field = () => screen.getByRole<HTMLInputElement>('textbox');
const type = (value: string) =>
  fireEvent.change(field(), { target: { value } });
const press = (key: string) => fireEvent.keyDown(field(), { key });

describe('AddModuleRow', () => {
  it('keeps the name until it is saved, then clears it', async () => {
    const { onAdd, succeed } = renderRow();
    type(' Cells ');
    press('Enter');

    expect(onAdd).toHaveBeenCalledExactlyOnceWith('Cells');
    expect(field().value).toBe(' Cells ');

    await succeed();
    expect(field().value).toBe('');
  });

  it('keeps the name after a failure and tries again on Enter', async () => {
    const { fail, onAdd } = renderRow();
    type('Cells');
    press('Enter');
    await fail();

    expect(field().value).toBe('Cells');
    press('Enter');
    expect(onAdd).toHaveBeenCalledTimes(2);
  });

  it('adds one module on a double Enter', () => {
    const { onAdd } = renderRow();
    type('Cells');
    press('Enter');
    press('Enter');

    expect(onAdd).toHaveBeenCalledOnce();
  });

  it('can be cancelled before and after saving, not during it', async () => {
    const { fail, onCancel } = renderRow();
    type('Cells');
    press('Enter');
    press('Escape');
    expect(onCancel).not.toHaveBeenCalled();

    await fail();
    press('Escape');
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
