import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocalStorage } from '../use-local-storage';

describe('useLocalStorage', () => {
  const TEST_KEY = 'test-key';

  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('initial state', () => {
    it('should return stored value when localStorage has data', () => {
      const storedValue = 'stored';
      window.localStorage.setItem(TEST_KEY, JSON.stringify(storedValue));

      const { result } = renderHook(() => useLocalStorage(TEST_KEY, 'initial'));

      // Wait for useEffect to run
      expect(result.current[0]).toBe(storedValue);
    });
  });

  describe('setValue', () => {
    it('should update value and localStorage with direct value', () => {
      const { result } = renderHook(() => useLocalStorage(TEST_KEY, 'initial'));

      act(() => {
        result.current[1]('updated');
      });

      expect(result.current[0]).toBe('updated');
      expect(JSON.parse(window.localStorage.getItem(TEST_KEY) ?? '')).toBe(
        'updated'
      );
    });

    it('should update value with function updater', () => {
      const { result } = renderHook(() => useLocalStorage(TEST_KEY, 10));

      act(() => {
        result.current[1]((prev) => prev + 5);
      });

      expect(result.current[0]).toBe(15);
    });
  });

  describe('key changes', () => {
    it('should read from new key when key changes', () => {
      const KEY1 = 'key1';
      const KEY2 = 'key2';

      window.localStorage.setItem(KEY1, JSON.stringify('value1'));
      window.localStorage.setItem(KEY2, JSON.stringify('value2'));

      const { result, rerender } = renderHook(
        ({ key }) => useLocalStorage(key, 'default'),
        { initialProps: { key: KEY1 } }
      );

      expect(result.current[0]).toBe('value1');

      rerender({ key: KEY2 });

      expect(result.current[0]).toBe('value2');
    });
  });

  describe('error handling', () => {
    it('completes initialization with defaults when getItem is denied', () => {
      vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
        throw new DOMException('Synthetic denied read', 'SecurityError');
      });
      const { result } = renderHook(() =>
        useLocalStorage('invoice-compact-view', false)
      );
      expect(result.current).toEqual([false, expect.any(Function), true]);
      expect(console.error).toHaveBeenCalledWith(
        'Unable to read browser preferences.'
      );
      act(() => result.current[1](true));
      expect(result.current[0]).toBe(true);
    });

    it('completes initialization when the storage getter itself is denied', () => {
      const storage = window.localStorage;
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('Synthetic denied getter', 'SecurityError');
        },
      });
      try {
        const { result } = renderHook(() =>
          useLocalStorage('printAfterCreate', true)
        );
        expect(result.current).toEqual([true, expect.any(Function), true]);
        act(() => result.current[1](false));
        expect(result.current[0]).toBe(false);
        expect(console.error).toHaveBeenLastCalledWith(
          'Unable to save browser preferences.'
        );
      } finally {
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          writable: true,
          value: storage,
        });
      }
    });

    it('should handle invalid JSON in localStorage gracefully', () => {
      window.localStorage.setItem(TEST_KEY, 'invalid-json');

      const { result } = renderHook(() => useLocalStorage(TEST_KEY, 'initial'));

      // Should return initial value when JSON parsing fails
      expect(result.current[0]).toBe('initial');
      expect(console.error).toHaveBeenCalled();
    });

    it('should handle localStorage setItem errors', () => {
      const mockSetItem = vi.spyOn(window.localStorage, 'setItem');
      mockSetItem.mockImplementation(() => {
        throw new Error('Storage quota exceeded');
      });

      const { result } = renderHook(() => useLocalStorage(TEST_KEY, 'initial'));

      act(() => {
        result.current[1]('new-value');
      });

      // Value should still update in state even if localStorage fails
      expect(result.current[0]).toBe('new-value');
      expect(console.error).toHaveBeenCalled();

      mockSetItem.mockRestore();
    });
  });
});
