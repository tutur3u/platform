import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useInvoiceRounding } from './use-invoice-rounding';

const start = (total: number, currency?: string | null) =>
  renderHook(
    (props: { currency?: string | null; total: number }) =>
      useInvoiceRounding(props.total, props.currency),
    { initialProps: { currency, total } }
  );

describe('useInvoiceRounding', () => {
  it('rounds a large đồng total both ways and back', () => {
    const { result } = start(10_400, 'VND');
    expect(result.current.canRound).toBe(true);
    act(() => result.current.roundUp());
    expect(result.current.roundedTotal).toBe(11_000);
    act(() => result.current.roundDown());
    expect(result.current.roundedTotal).toBe(10_000);
    act(() => result.current.resetRounding());
    expect(result.current.roundedTotal).toBe(10_400);
  });

  it.each([
    [19.99, 'USD'],
    [19_990, 'USD'],
    [19_990, undefined],
    [9999, 'VND'],
    [10_000, 'VND'],
  ])('keeps %s in %s exact', (total, currency) => {
    const { result } = start(total, currency);
    expect(result.current.canRound).toBe(false);
    act(() => result.current.roundUp());
    expect(result.current.roundedTotal).toBe(total);
  });

  it('drops the rounding when another wallet is chosen', () => {
    const { result, rerender } = start(19_990, 'VND');
    act(() => result.current.roundUp());
    expect(result.current.roundedTotal).toBe(20_000);
    rerender({ currency: 'USD', total: 19_990 });
    expect(result.current.roundedTotal).toBe(19_990);
    rerender({ currency: 'VND', total: 19_990 });
    expect(result.current.roundedTotal).toBe(19_990);
  });
});
