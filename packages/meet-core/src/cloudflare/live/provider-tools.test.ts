import { describe, expect, it } from 'vitest';
import { liveProviderTools } from './provider';

describe('liveProviderTools', () => {
  it.each([
    ['meet', { MEET_UX_V2: 'true' }],
    ['meet', {}],
    ['parley', {}],
    [undefined, {}],
  ] as const)('gives a %s Live session no native Google Search', (app, env) => {
    const tools = liveProviderTools({ mode: 'personal', app }, env, true);
    expect(tools).toHaveLength(1);
    expect(tools.every((tool) => !('googleSearch' in tool))).toBe(true);
    expect(
      tools[0]!.functionDeclarations.map((tool) => tool.name)
    ).not.toContain('google_search');
  });
});
