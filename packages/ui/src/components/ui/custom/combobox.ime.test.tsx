import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Combobox } from './combobox';

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

const options = [
  { label: 'Bún bò', value: 'bun-bo' },
  { label: 'Bánh mì', value: 'banh-mi' },
];

function openSearch() {
  fireEvent.click(screen.getByRole('combobox'));
  return screen.getByPlaceholderText('Search items') as HTMLInputElement;
}

describe('Combobox search with a Vietnamese IME', () => {
  it('keeps the composed text and reports every update, as before', () => {
    const onSearchChange = vi.fn();
    render(
      <Combobox
        onSearchChange={onSearchChange}
        options={options}
        placeholder="Pick item"
        searchPlaceholder="Search items"
        selected=""
      />
    );
    const input = openSearch();

    // Telex "buns" composes B -> Bu -> Bú -> Bún.
    fireEvent.compositionStart(input);
    for (const step of ['B', 'Bu', 'Bú', 'Bún']) {
      fireEvent.change(input, { target: { value: step } });
      expect(input.value).toBe(step);
    }

    // The list follows the composing text without waiting for the end.
    expect(screen.getByText('Bún bò')).toBeInTheDocument();
    expect(screen.queryByText('Bánh mì')).not.toBeInTheDocument();

    fireEvent.compositionEnd(input);

    expect(input.value).toBe('Bún');
    expect(onSearchChange.mock.calls.map(([v]) => v)).toEqual([
      'B',
      'Bu',
      'Bú',
      'Bún',
    ]);
  });
});
