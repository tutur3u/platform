import { describe, expect, it, vi } from 'vitest';
import { supportsGeminiGoogleSearch } from './google-search-tool';
import { workspaceAllowsGoogleSearch } from './workspace-search-policy';

describe('Google Search admission', () => {
  it.each([
    ['google/gemini-2.5-flash', true],
    ['google-vertex/gemini-3.5-flash', true],
    ['gemini-4-hydrogen', true],
    ['openai/gpt-6', false],
    ['anthropic/claude-opus-4', false],
    ['google/gemini-4-live', false],
    ['google/gemini-3.1-flash-image-preview', false],
    ['google/gemma-4', false],
  ])(
    'checks the model rather than the Google account alone (%s)',
    (id, allowed) => {
      expect(supportsGeminiGoogleSearch(id)).toBe(allowed);
    }
  );

  it.each([
    { data: null, error: null, allowed: true },
    { data: { value: 'true' }, error: null, allowed: true },
    { data: { value: 'false' }, error: null, allowed: false },
    { data: { value: 'invalid' }, error: null, allowed: false },
    { data: null, error: { code: 'failure' }, allowed: false },
  ])(
    'defaults on only for an absent setting and fails closed on lookup errors (%j)',
    async ({ data, error, allowed }) => {
      const lookup = {
        from: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data, error }),
      };
      await expect(
        workspaceAllowsGoogleSearch(
          lookup as unknown as Parameters<
            typeof workspaceAllowsGoogleSearch
          >[0],
          'test-workspace'
        )
      ).resolves.toBe(allowed);
      expect(lookup.eq.mock.calls).toEqual([
        ['ws_id', 'test-workspace'],
        ['id', 'MIRA_GOOGLE_SEARCH'],
      ]);
    }
  );
});
