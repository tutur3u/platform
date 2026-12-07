import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useStableArray } from '../use-stable-array';

describe('useStableArray', () => {
  describe('basic functionality', () => {
    it('should return the same array reference for identical content', () => {
      const initialArray = [1, 2, 3];
      const { result, rerender } = renderHook(
        ({ array }) => useStableArray(array),
        { initialProps: { array: initialArray } }
      );

      const firstResult = result.current;

      // Re-render with a new array instance but same content
      rerender({ array: [1, 2, 3] });

      expect(result.current).toBe(firstResult);
    });

    it('should return a new reference when content changes', () => {
      const { result, rerender } = renderHook(
        ({ array }) => useStableArray(array),
        { initialProps: { array: [1, 2, 3] } }
      );

      const firstResult = result.current;

      // Re-render with different content
      rerender({ array: [1, 2, 4] });

      expect(result.current).not.toBe(firstResult);
      expect(result.current).toEqual([1, 2, 4]);
    });

    it('should detect length changes', () => {
      const { result, rerender } = renderHook(
        ({ array }) => useStableArray(array),
        { initialProps: { array: [1, 2, 3] } }
      );

      const firstResult = result.current;

      // Re-render with different length
      rerender({ array: [1, 2] });

      expect(result.current).not.toBe(firstResult);
      expect(result.current).toEqual([1, 2]);
    });
  });
});
