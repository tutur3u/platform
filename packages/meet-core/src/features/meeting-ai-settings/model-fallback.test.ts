import { afterEach, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));

import { showModelFallbackNotice, usedModelFallback } from './model-fallback';

afterEach(() => vi.clearAllMocks());

it('reads the fallback notice only from a notices list', () => {
  expect(usedModelFallback({ notices: ['model_fallback_used'] })).toBe(true);
  expect(usedModelFallback({ notices: ['other'] })).toBe(false);
  expect(usedModelFallback({ notice: 'model_fallback_used' })).toBe(false);
  expect(usedModelFallback(undefined)).toBe(false);
});

it('shows one calm toast for a response that fell back', () => {
  showModelFallbackNotice({ notices: ['model_fallback_used'] }, 'Fell back');
  showModelFallbackNotice({ text: 'answer' }, 'Fell back');
  expect(toast.info).toHaveBeenCalledOnce();
  expect(toast.info).toHaveBeenCalledWith('Fell back', {
    id: 'model_fallback_used',
  });
});
