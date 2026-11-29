import { describe, expect, it } from 'vitest';
import en from '../../../../../../messages/en.json';
import vi from '../../../../../../messages/vi.json';
import { aiProductPageConfig } from './config';

describe('AI product page', () => {
  it('shows one Mira card that links to Mira', () => {
    const mira = aiProductPageConfig.features.filter(
      (feature) => feature.key === 'mira'
    );
    expect(mira).toHaveLength(1);
    expect(mira[0]?.href).toBe('/mira');
    expect(
      aiProductPageConfig.features.some((feature) => feature.key === 'rewise')
    ).toBe(false);
  });

  it.each([
    ['en', en, 'Mira, your AI partner'],
    ['vi', vi, 'Mira, người bạn đồng hành AI'],
  ] as const)('has %s copy for every card', (_locale, messages, title) => {
    const features = messages.products.ai.features as Record<
      string,
      { title?: string; description?: string }
    >;
    expect(features.mira?.title).toBe(title);
    expect(features).not.toHaveProperty('rewise');
    for (const { key } of aiProductPageConfig.features) {
      expect(features[key]?.title, key).toBeTruthy();
      expect(features[key]?.description, key).toBeTruthy();
    }
  });
});
