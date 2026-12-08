import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { InvoiceCustomerSelectCard } from './invoice-customer-select-card';

vi.mock('next-intl', () => ({
  useLocale: () => 'en-US',
  useTranslations: () => (key: string) => key,
}));

beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

const controls = { flush: () => {} };

function Harness({ lag = true }: { lag?: boolean }) {
  const [search, setSearch] = useState('');
  const queueRef = useRef<string[]>([]);

  controls.flush = () => {
    act(() => {
      for (const next of queueRef.current.splice(0)) setSearch(next);
    });
  };

  return (
    <InvoiceCustomerSelectCard
      customers={[]}
      description="description"
      onSearchChange={(next) => {
        if (lag) queueRef.current.push(next);
        else setSearch(next);
      }}
      onSelect={() => {}}
      searchValue={search}
      selectedUserId=""
      title="Customer"
    />
  );
}

function openCustomerSearch() {
  fireEvent.click(screen.getAllByRole('combobox')[0] as HTMLElement);
  return screen.getByPlaceholderText(
    'ws-invoices.search_customers'
  ) as HTMLInputElement;
}

describe('InvoiceCustomerSelectCard search input', () => {
  it('keeps a UniKey rewrite sequence intact while the search state lags', () => {
    render(<Harness />);
    const input = openCustomerSearch();

    for (const step of ['h', 'ho', 'hoa', 'ho', 'hoà', 'hoàn', 'hoàng']) {
      fireEvent.change(input, { target: { value: step } });
      expect(input.value).toBe(step);
    }

    controls.flush();

    expect(input.value).toBe('hoàng');
  });

  it('keeps a UniKey rewrite sequence intact with a parent that commits at once', () => {
    render(<Harness lag={false} />);
    const input = openCustomerSearch();

    for (const step of ['h', 'ho', 'hoa', 'ho', 'hoà', 'hoàn', 'hoàng']) {
      fireEvent.change(input, { target: { value: step } });
      expect(input.value).toBe(step);
    }
  });
});

describe('InvoiceCustomerSelectCard search during an IME composition', () => {
  it('does not send the half-composed word to the customer search', () => {
    const onSearchChange = vi.fn();
    render(
      <InvoiceCustomerSelectCard
        customers={[]}
        description="description"
        onSearchChange={onSearchChange}
        onSelect={() => {}}
        searchValue=""
        selectedUserId=""
        title="Customer"
      />
    );
    const input = openCustomerSearch();

    // macOS Telex keeps "hoàng" as marked text until the word is committed.
    fireEvent.compositionStart(input);
    for (const step of ['h', 'ho', 'hoa', 'hoà', 'hoàn', 'hoàng']) {
      fireEvent.change(input, { target: { value: step } });
      expect(input.value).toBe(step);
    }
    expect(onSearchChange).not.toHaveBeenCalled();

    fireEvent.compositionEnd(input);

    expect(input.value).toBe('hoàng');
    expect(onSearchChange.mock.calls).toEqual([['hoàng']]);
  });
});
