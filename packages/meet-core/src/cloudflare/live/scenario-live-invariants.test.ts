import type { Session } from '@google/genai/web';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isLiveScenarioSession,
  type LiveSessionClaims,
} from '../../features/live-assistant/contracts';
import { signLiveSession } from '../../features/live-assistant/token';
import {
  liveMiraPublishesPolls,
  readSharedPrivateNotes,
} from './private-share-tool';
import { liveGoogleSearchEnabled, liveProviderTools } from './provider';
import { matchesLiveSocketTicket, type SavedSession } from './session-state';
import type { LiveEnvironment, LiveTurnArchive } from './storage';
import { READ_SHARED_NOTES_TOOL } from './tools';

const f = vi.hoisted(() => ({
  auth: vi.fn(),
  database: vi.fn(),
  room: vi.fn(),
  poll: vi.fn(),
  workspaceAllowsSearch: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('./room', () => ({ liveRoomCommand: f.room, livePollCommand: f.poll }));
vi.mock('./storage', () => ({
  liveAuthUser: f.auth,
  liveDatabase: f.database,
}));
vi.mock('@tuturuuu/ai/tools/workspace-search-policy', () => ({
  workspaceAllowsGoogleSearch: f.workspaceAllowsSearch,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));

import { privateLiveWebSearch } from '../../features/live-assistant/server/mira-search-policy';
import { executeLiveTool } from './session-tools';

const SECRET = [
  'test',
  'live',
  'secret',
  ['01234567', '89abcdef'].join(''),
].join('-');
const OWNER_ID = '00000000-0000-4000-8000-000000000001';
const WS_ID = '00000000-0000-4000-8000-000000000002';
const MEETING_ID = '00000000-0000-4000-8000-000000000003';
const SESSION_ID = '00000000-0000-4000-8000-000000000004';

function baseClaims(
  overrides: Partial<LiveSessionClaims> = {}
): LiveSessionClaims {
  return {
    audience: 'meet-live',
    app: 'meet',
    scenario: true,
    inputSource: 'private-microphone',
    consentVersion: 'private-v1',
    consentRevision: 1,
    workspaceAuthority: 'verified-personal',
    sessionId: SESSION_ID,
    meetingId: MEETING_ID,
    ownerId: OWNER_ID,
    billingWorkspaceId: WS_ID,
    mode: 'personal',
    webSearch: true,
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

function makeSaved(claims: LiveSessionClaims): SavedSession {
  return {
    claims,
    identity: { workspaceId: WS_ID, isHost: true, displayName: 'Host' },
    timezone: 'UTC',
    sharedContext: '',
    journal: { checkpoints: [], turns: [] },
    billing: {},
    startedAt: Date.now(),
    reviews: [],
  } as unknown as SavedSession;
}

const envFor = (uxV2: 'true' | 'false') =>
  ({
    MEET_UX_V2: uxV2,
    MEET_AI_DISABLED: 'false',
    MEET_MIRA_SEARCH_ENABLED: 'true',
  }) as unknown as LiveEnvironment;

beforeEach(() => {
  vi.clearAllMocks();
  f.workspaceAllowsSearch.mockResolvedValue(true);
});

describe('INV-20: Live voice scenario claim binding and search policy', () => {
  it('privateLiveWebSearch returns false when scenario is true even if workspaces allow search', async () => {
    expect(
      await privateLiveWebSearch({
        mode: 'personal',
        workspaceKey: false,
        searchEnabled: true,
        scenario: true,
        meetingWorkspaceId: WS_ID,
        billingWorkspaceId: WS_ID,
      })
    ).toBe(false);
    expect(f.workspaceAllowsSearch).not.toHaveBeenCalled();

    expect(
      await privateLiveWebSearch({
        mode: 'personal',
        workspaceKey: false,
        searchEnabled: true,
        scenario: false,
        meetingWorkspaceId: WS_ID,
        billingWorkspaceId: WS_ID,
      })
    ).toBe(true);
  });

  it('matchesLiveSocketTicket rejects tickets whose scenario claim disagrees with saved claims', () => {
    const scenarioClaims = baseClaims({ scenario: true });
    const ordinaryClaims = baseClaims({ scenario: undefined });

    const scenarioToken = signLiveSession(scenarioClaims, SECRET);
    const ordinaryToken = signLiveSession(ordinaryClaims, SECRET);

    const scenarioHeaders = new Headers({
      'Sec-WebSocket-Protocol': `meet-live, auth.${scenarioToken}`,
    });
    const ordinaryHeaders = new Headers({
      'Sec-WebSocket-Protocol': `meet-live, auth.${ordinaryToken}`,
    });

    expect(
      matchesLiveSocketTicket(scenarioHeaders, scenarioClaims, SECRET)
    ).toBe(true);
    expect(
      matchesLiveSocketTicket(ordinaryHeaders, ordinaryClaims, SECRET)
    ).toBe(true);
    expect(
      matchesLiveSocketTicket(ordinaryHeaders, scenarioClaims, SECRET)
    ).toBe(false);
    expect(
      matchesLiveSocketTicket(scenarioHeaders, ordinaryClaims, SECRET)
    ).toBe(false);
  });

  it('isLiveScenarioSession is true for app=parley or scenario=true and false for ordinary meet', () => {
    expect(isLiveScenarioSession({ app: 'parley' })).toBe(true);
    expect(isLiveScenarioSession({ app: 'meet', scenario: true })).toBe(true);
    expect(isLiveScenarioSession({ app: 'meet' })).toBe(false);
  });
});

describe('INV-21: Live DO disables search, polls, Quiz Arena, code tools, and shared notes in scenario sessions', () => {
  it.each(['true', 'false'] as const)(
    'liveGoogleSearchEnabled and liveProviderTools omit search, polls, Quiz Arena, code tools, and shared notes (MEET_UX_V2=%s)',
    (uxV2) => {
      const claims = baseClaims({
        app: 'meet',
        scenario: true,
        webSearch: true,
      });
      const env = envFor(uxV2);

      expect(liveGoogleSearchEnabled(claims, env)).toBe(false);

      const tools = liveProviderTools(claims, env, true);
      expect(tools).toHaveLength(1);
      expect(tools.every((tool) => !('googleSearch' in tool))).toBe(true);

      const names = (
        tools[0] as { functionDeclarations: Array<{ name?: string }> }
      ).functionDeclarations.map((declaration) => declaration.name);

      for (const forbidden of [
        'draft_poll',
        'launch_poll',
        'summarize_poll',
        'read_selected_code',
        'explain_code_lines',
        'propose_code_fix',
        READ_SHARED_NOTES_TOOL,
        'start_quiz_arena',
        'propose_quiz_question',
      ]) {
        expect(names).not.toContain(forbidden);
      }
    }
  );

  it.each(['true', 'false'] as const)(
    'liveMiraPublishesPolls returns false for scenario claims regardless of MEET_UX_V2=%s (F4 regression)',
    (uxV2) => {
      expect(
        liveMiraPublishesPolls(
          { MEET_UX_V2: uxV2 },
          { claims: baseClaims({ app: 'meet', scenario: true }) }
        )
      ).toBe(false);
      expect(
        liveMiraPublishesPolls(
          { MEET_UX_V2: uxV2 },
          { claims: baseClaims({ app: 'parley', scenario: undefined }) }
        )
      ).toBe(false);
    }
  );

  it('executeLiveTool blocks poll, Quiz Arena, code, and shared-notes tool calls in scenario sessions', async () => {
    const sendToolResponse = vi.fn();
    const saved = makeSaved(baseClaims({ app: 'meet', scenario: true }));

    const runTool = (name: string) =>
      executeLiveTool(
        {
          saved,
          env: envFor('true'),
          provider: { sendToolResponse } as unknown as Session,
          archive: {} as LiveTurnArchive,
          emit: vi.fn(),
          emitReview: vi.fn(),
          persist: vi.fn(),
        },
        `call-${name}`,
        name,
        {}
      );

    for (const toolName of [
      'draft_poll',
      'launch_poll',
      'summarize_poll',
      'quiz_arena_draft',
      'read_selected_code',
      'explain_code_lines',
      'propose_code_fix',
      READ_SHARED_NOTES_TOOL,
    ]) {
      await runTool(toolName);
      const lastResponse = sendToolResponse.mock.calls.at(-1)?.[0]
        .functionResponses[0].response as Record<string, unknown>;
      expect(lastResponse).toHaveProperty('error');
    }

    expect(await readSharedPrivateNotes(envFor('true'), saved)).toHaveProperty(
      'error'
    );
    expect(f.room).not.toHaveBeenCalled();
    expect(f.poll).not.toHaveBeenCalled();
  });
});
