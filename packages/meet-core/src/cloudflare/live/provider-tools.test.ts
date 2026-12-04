import { describe, expect, it } from 'vitest';
import {
  buildLiveInstructions,
  EMPTY_LIVE_JOURNAL,
} from '../../features/live-assistant/context';
import { liveGoogleSearchEnabled, liveProviderTools } from './provider';

describe('liveProviderTools', () => {
  it.each([
    ['meet', { MEET_UX_V2: 'true' }],
    ['meet', {}],
    [undefined, {}],
  ] as const)(
    'gives a private %s Live session native Google Search beside its function tools',
    (app, env) => {
      const tools = liveProviderTools(
        { mode: 'personal', app, webSearch: true },
        env,
        true
      );
      expect(tools).toHaveLength(2);
      expect(tools[0]).toHaveProperty('functionDeclarations');
      expect(
        (tools[0] as { functionDeclarations: unknown[] }).functionDeclarations
          .length
      ).toBeGreaterThan(0);
      expect(tools[1]).toEqual({ googleSearch: {} });
    }
  );

  it.each([
    ['room mode', { mode: 'room', app: 'meet', webSearch: true }, {}],
    ['Parley', { mode: 'personal', app: 'parley', webSearch: true }, {}],
    [
      'a session whose workspaces turned Search off or that pays with a workspace key',
      { mode: 'personal', app: 'meet', webSearch: false },
      {},
    ],
    [
      'a session started before the policy claim existed',
      { mode: 'personal', app: 'meet' },
      {},
    ],
    [
      'the kill switch',
      { mode: 'personal', app: 'meet', webSearch: true },
      { MEET_MIRA_SEARCH_ENABLED: 'false' },
    ],
    [
      'the zero kill switch',
      { mode: 'personal', app: 'meet', webSearch: true },
      { MEET_MIRA_SEARCH_ENABLED: '0' },
    ],
  ] as const)('gives no native Google Search for %s', (_, claims, env) => {
    const tools = liveProviderTools(claims, env, true);
    expect(tools).toHaveLength(1);
    expect(tools.every((tool) => !('googleSearch' in tool))).toBe(true);
    expect(liveGoogleSearchEnabled(claims, env)).toBe(false);
  });

  it('never declares google_search as a function tool', () => {
    const [functions] = liveProviderTools(
      { mode: 'personal', app: 'meet', webSearch: true },
      {},
      true
    );
    expect(
      (functions as { functionDeclarations: Array<{ name?: string }> })
        .functionDeclarations
    ).not.toContainEqual(expect.objectContaining({ name: 'google_search' }));
  });
});

describe('Live search instructions', () => {
  const build = (webSearch: boolean) =>
    buildLiveInstructions({
      mode: 'personal',
      language: 'en-US',
      now: '2026-12-04T16:00:00Z',
      timezone: 'Asia/Ho_Chi_Minh',
      memoryEnabled: false,
      memories: [],
      sharedContext: '',
      journal: EMPTY_LIVE_JOURNAL,
      webSearch,
    });

  it('tells a searching session to use Search and keep private details out', () => {
    const text = build(true);
    expect(text).toContain('You can search the web with Google Search');
    expect(text).toContain('never put participant names');
    expect(text).not.toContain('has no web search');
  });

  it('keeps the no-search wording for a session without Search', () => {
    expect(build(false)).toContain('This voice session has no web search');
  });
});
