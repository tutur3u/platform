import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CreateBoardDialog } from './create-board-dialog';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, reject, resolve };
}

function openWithTitle(title: string) {
  fireEvent.click(screen.getByRole('button', { name: 'open' }));
  fireEvent.change(titleInput(), { target: { value: title } });
}

function titleInput() {
  return screen.getByPlaceholderText<HTMLInputElement>(
    'emptyState.placeholder'
  );
}

function submit() {
  const form = titleInput().closest('form');
  if (!form) throw new Error('The title is not in a form');
  fireEvent.submit(form);
}

describe('CreateBoardDialog', () => {
  it('stays open until the board is created', async () => {
    const request = deferred();
    const onCreateBoard = vi.fn(() => request.promise);
    render(
      <CreateBoardDialog
        onCreateBoard={onCreateBoard}
        trigger={<button type="button">open</button>}
      />
    );

    openWithTitle('  Roadmap  ');
    submit();

    expect(onCreateBoard).toHaveBeenCalledWith('Roadmap');
    expect(screen.queryByRole('dialog')).not.toBeNull();

    await act(async () => request.resolve());

    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    expect(titleInput().value).toBe('');
  });

  it('keeps the title after a failure and can try again', async () => {
    const first = deferred();
    const second = deferred();
    const onCreateBoard = vi
      .fn<(title: string) => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    render(
      <CreateBoardDialog
        onCreateBoard={onCreateBoard}
        trigger={<button type="button">open</button>}
      />
    );

    openWithTitle('Roadmap');
    submit();
    await act(async () => first.reject(new Error('refused')));

    expect(titleInput().value).toBe('Roadmap');

    submit();
    await act(async () => second.resolve());

    expect(onCreateBoard.mock.calls).toEqual([['Roadmap'], ['Roadmap']]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('creates one board when submitted twice', async () => {
    const request = deferred();
    const onCreateBoard = vi.fn(() => request.promise);
    render(
      <CreateBoardDialog
        onCreateBoard={onCreateBoard}
        trigger={<button type="button">open</button>}
      />
    );

    openWithTitle('Roadmap');
    submit();
    submit();
    await act(async () => request.resolve());

    expect(onCreateBoard).toHaveBeenCalledTimes(1);
  });
});
