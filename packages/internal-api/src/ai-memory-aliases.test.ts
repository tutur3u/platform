import { describe, expect, it } from 'vitest';
import { aiMemoryProductsFor } from './ai-memory';

describe('aiMemoryProductsFor', () => {
  it('folds the stored rewise product into Mira', () => {
    expect(aiMemoryProductsFor('mira')).toEqual(['mira', 'rewise']);
  });

  it('keeps every other product on its own id', () => {
    expect(aiMemoryProductsFor('tasks')).toEqual(['tasks']);
  });
});
