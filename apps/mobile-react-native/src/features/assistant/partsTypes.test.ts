import {
  ASSISTANT_LOCAL_MODELS,
  DEFAULT_ASSISTANT_THEME_PREFERENCES,
  assistantLocalModelsForSettings,
  assistantModelUsesProviderDefaults,
  buildLocalModelSourceUrl,
  computeCreditMetrics,
  formatCompactCreditCount,
  formatModelTokenPrice,
  isAssistantModelAllowed,
  matchingAssistantThemePreset,
  normalizeAssistantThemePreferences,
  presetAssistantThemePreferences,
} from './partsTypes';

describe('assistant partsTypes helpers', () => {
  it('checks model allowlist using gateway-qualified and bare model IDs and blocks disabled models', () => {
    expect(
      isAssistantModelAllowed(
        { id: 'google/gemini-2.5-flash', disabled: false },
        []
      )
    ).toBe(true);
    expect(
      isAssistantModelAllowed(
        { id: 'google/gemini-2.5-flash', disabled: true },
        []
      )
    ).toBe(false);
    expect(
      isAssistantModelAllowed(
        { id: 'google/gemini-2.5-flash', disabled: false },
        ['gemini-2.5-flash']
      )
    ).toBe(true);
    expect(
      isAssistantModelAllowed(
        { id: 'google/gemini-2.5-pro', disabled: false },
        ['google/gemini-2.5-flash']
      )
    ).toBe(false);
    expect(assistantModelUsesProviderDefaults('chatgpt/gpt-5')).toBe(true);
    expect(assistantModelUsesProviderDefaults('google/gemini-2.5-pro')).toBe(
      false
    );
  });

  it('formats token prices per million and rejects invalid numbers', () => {
    expect(formatModelTokenPrice(0.0000001)).toBe('$0.10/M');
    expect(formatModelTokenPrice(0.000000005)).toBe('$0.0050/M');
    expect(formatModelTokenPrice(-1)).toBeNull();
    expect(formatModelTokenPrice(Number.NaN)).toBeNull();
    expect(formatModelTokenPrice(Number.POSITIVE_INFINITY)).toBeNull();
    expect(formatModelTokenPrice(null)).toBeNull();
  });

  it('computes credit totals, clamping, compact counts, and warning thresholds', () => {
    expect(
      computeCreditMetrics({
        totalAllocated: 1000,
        bonusCredits: 200,
        totalUsed: 200,
        remaining: 0,
      })
    ).toEqual({
      total: 1200,
      remaining: 1000,
      percentRemaining: (1000 / 1200) * 100,
      barTone: 'primary',
    });

    expect(
      computeCreditMetrics({
        totalAllocated: 100,
        bonusCredits: 0,
        totalUsed: 80,
        remaining: 20,
      }).barTone
    ).toBe('warning');

    expect(
      computeCreditMetrics({
        totalAllocated: 100,
        bonusCredits: 0,
        totalUsed: 95,
        remaining: 5,
      }).barTone
    ).toBe('destructive');

    expect(
      computeCreditMetrics({
        totalAllocated: Number.NaN,
        bonusCredits: -10,
        totalUsed: Number.POSITIVE_INFINITY,
        remaining: 42,
      })
    ).toEqual({
      total: 0,
      remaining: 42,
      percentRemaining: 0,
      barTone: 'destructive',
    });

    expect(formatCompactCreditCount(1500)).toBe('1.5K');
    expect(formatCompactCreditCount(12_000)).toBe('12K');
    expect(formatCompactCreditCount(2_500_000)).toBe('2.5M');
  });

  it('normalizes unknown appearance values safely and resolves presets', () => {
    const ocean = presetAssistantThemePreferences('ocean');
    expect(ocean).toEqual({
      messageTheme: 'ocean',
      textAccent: 'neutral',
      backgroundTheme: 'ocean',
      backgroundStyle: 'gradient',
      intensity: 0.6,
    });
    expect(matchingAssistantThemePreset(ocean)).toBe('ocean');
    expect(
      matchingAssistantThemePreset({ ...ocean, textAccent: 'rose' })
    ).toBeNull();

    const aurora = presetAssistantThemePreferences('aurora');
    expect(aurora.backgroundStyle).toBe('ombre');

    expect(
      normalizeAssistantThemePreferences({
        messageTheme: 'unknown-theme',
        textAccent: 'invalid',
        backgroundTheme: 123,
        backgroundStyle: 'blobs',
        intensity: Number.NaN,
      })
    ).toEqual(DEFAULT_ASSISTANT_THEME_PREFERENCES);
  });

  it('filters local models by hardware support, installed status, and active operation', () => {
    const supportedNone = assistantLocalModelsForSettings({
      targetSupported: true,
      installedIds: [],
    });
    expect(supportedNone.map((m) => m.id)).toEqual([
      'qwen3-600m',
      'smollm2-360m',
    ]);

    const unsupportedWithInstalled = assistantLocalModelsForSettings({
      targetSupported: false,
      installedIds: ['gemma3-270m-q8'],
    });
    expect(unsupportedWithInstalled.map((m) => m.id)).toEqual([
      'gemma3-270m-q8',
    ]);

    const activeLicensed = assistantLocalModelsForSettings({
      targetSupported: true,
      installedIds: [],
      activeModelId: 'gemma3-270m-q8',
    });
    expect(activeLicensed.map((m) => m.id)).toContain('gemma3-270m-q8');

    const first = ASSISTANT_LOCAL_MODELS[0];
    expect(first).toBeDefined();
    if (first) {
      expect(buildLocalModelSourceUrl(first)).toBe(
        `https://huggingface.co/${first.repository}/blob/${first.revision}/${first.filename}`
      );
    }
  });
});
