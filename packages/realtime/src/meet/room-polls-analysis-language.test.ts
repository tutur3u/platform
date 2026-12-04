import { describe, expect, it } from 'vitest';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import { createMeetRoomSnapshot } from './room';
import {
  ANALYSIS_LEASE_MS,
  applyRoomPolls,
  type PollAnalysis,
  type ProjectedPoll,
  type RoomPoll,
} from './room-polls';
import type { RoomServiceState } from './room-service';

const base = {
  admission: 'open',
  exp: 2_000_000_000,
  limits: {
    maxRoomDurationSeconds: 7200,
    video: {
      defaultCameraEnabled: false,
      maxFrameRate: 24,
      maxHeight: 720,
      maxWidth: 1280,
    },
  },
  meetingId: '7f2a528e-3bff-40ee-bfda-5b944ad03ed8',
  roomId: 'analysis-language-room',
  wsId: '22222222-2222-4222-8222-222222222222',
};
const hostId = '11111111-1111-4111-8111-111111111111';
const cohostId = '11111111-1111-4111-8111-111111111112';
const voterId = '33333333-3333-4333-8333-333333333331';
const tokenFor = (id: string, role: 'host' | 'speaker') =>
  meetRealtimeTokenPayloadSchema.parse({
    ...base,
    role,
    userId: id,
    accountId: id,
    displayName: `Name ${id.at(-1)}`,
  });
const host = tokenFor(hostId, 'host');
const cohost = tokenFor(cohostId, 'host');
const voter = tokenFor(voterId, 'speaker');
const pollId = '55555555-5555-4555-8555-555555555555';
const question: RoomPoll = {
  id: pollId,
  status: 'active',
  question: 'Bạn sẽ dùng AI để giải quyết vấn đề gì trước?',
  anonymous: false,
  resultsVisible: false,
  type: 'short_answer',
  responses: [],
};
const analysis = (id: string): PollAnalysis => ({
  summary: 'Một nhóm câu trả lời.',
  clusters: [
    {
      label: 'Học tập',
      description: 'Hỗ trợ học tập',
      verdict: 'other',
      responseIds: [id],
    },
  ],
  trends: [],
  misconceptions: [],
  strengths: [],
  gaps: [],
  highlights: [],
  nextSteps: [],
  illustration: null,
});
const NOW = 1_700_000_000_000;

function answeredRoom(language?: string): RoomServiceState {
  const state = {
    ...createMeetRoomSnapshot(),
    polls: [question],
    approved: { [voterId]: { userId: voterId, displayName: 'Name 1' } },
    settings: {
      shareNotes: false,
      ...(language ? { assistantLanguage: language } : {}),
    },
  } as RoomServiceState;
  return applyRoomPolls(
    state,
    voter,
    {
      action: 'poll.vote',
      pollId,
      response: { type: 'short_answer', text: 'Ôn bài' },
    },
    NOW
  ).state;
}

type Input = {
  answers?: { id: string }[];
  answerHash?: string;
  language?: 'en' | 'vi' | null;
  current?: true;
};
const input = (state: RoomServiceState, now = NOW, explicit?: true) =>
  applyRoomPolls(
    state,
    host,
    {
      action: 'poll.analysis.input',
      pollId,
      ...(explicit ? { explicit } : {}),
    },
    now
  );
const view = (
  state: RoomServiceState,
  token = host,
  now = NOW
): ProjectedPoll =>
  (
    applyRoomPolls(state, token, { action: 'poll.list' }, now).body as {
      polls: ProjectedPoll[];
    }
  ).polls[0]!;
const withSettings = (state: RoomServiceState, language?: string) =>
  ({
    ...state,
    settings: {
      shareNotes: false,
      ...(language ? { assistantLanguage: language } : {}),
    },
  }) as RoomServiceState;

/** A room holding one analysis saved in `saved`. */
function analyzedIn(saved: 'en' | 'vi', roomLanguage?: string) {
  const granted = input(answeredRoom(roomLanguage));
  const body = granted.body as Input;
  return applyRoomPolls(
    granted.state,
    host,
    {
      action: 'poll.analysis.save',
      pollId,
      answerHash: body.answerHash!,
      answerCount: 1,
      language: saved,
      analysis: analysis(body.answers![0]!.id),
    },
    NOW
  ).state;
}

describe('poll analysis language', () => {
  it('hands the analysis the room language, not the asker locale', () => {
    expect((input(answeredRoom('vi-VN')).body as Input).language).toBe('vi');
    expect((input(answeredRoom('en-US')).body as Input).language).toBe('en');
    // No room language, or one analysis text does not support.
    expect((input(answeredRoom()).body as Input).language).toBeNull();
    expect((input(answeredRoom('ja-JP')).body as Input).language).toBeNull();
  });

  it('rewrites an analysis in the room language only when a manager asks', () => {
    const english = analyzedIn('en', 'en-US');
    expect(view(english).analysis?.language).toBe('en');
    expect(view(english).analysisCurrent).toBe(true);
    expect(view(english)).not.toHaveProperty('analysisLanguageStale');
    expect((input(english).body as Input).current).toBe(true);

    // A language change marks it for a refresh but never re-runs it alone.
    const switched = withSettings(english, 'vi-VN');
    expect(view(switched).analysisCurrent).toBe(true);
    expect(view(switched).analysisLanguageStale).toBe(true);
    expect(view(switched, voter)).not.toHaveProperty('analysisLanguageStale');
    const auto = input(switched);
    expect(auto.body).toEqual({ current: true });
    expect(auto.state).toBe(switched);
    const rerun = input(switched, NOW, true).body as Input;
    expect(rerun.current).toBeUndefined();
    expect(rerun.language).toBe('vi');

    // A room without a text language keeps any stored analysis current.
    expect(view(withSettings(english)).analysisCurrent).toBe(true);
    expect(view(withSettings(english, 'ja-JP')).analysisCurrent).toBe(true);
  });

  it('treats an analysis without a stored language as stale in a set room', () => {
    const granted = input(answeredRoom('vi-VN'));
    const body = granted.body as Input;
    const saved = applyRoomPolls(
      granted.state,
      host,
      {
        action: 'poll.analysis.save',
        pollId,
        answerHash: body.answerHash!,
        answerCount: 1,
        analysis: analysis(body.answers![0]!.id),
      },
      NOW
    ).state;
    expect(view(saved).analysisCurrent).toBe(true);
    expect(view(saved).analysisLanguageStale).toBe(true);
    expect(view(withSettings(saved)).analysisCurrent).toBe(true);
    expect(view(withSettings(saved))).not.toHaveProperty(
      'analysisLanguageStale'
    );
  });
});

describe('poll analysis running status', () => {
  it('tells managers alone of runs on closed polls, keeping the room language and clock', () => {
    const archived = applyRoomPolls(
      answeredRoom('vi-VN'),
      host,
      { action: 'poll.archive', pollId },
      NOW
    );
    // Archived questions run only when a manager asks.
    const granted = input(archived.state, NOW, true);
    expect(granted.status).toBeUndefined();
    expect(granted.body).toMatchObject({ language: 'vi', status: 'closed' });
    expect(granted.messages).toBeUndefined();
    expect(granted.managerMessages).toEqual([
      { type: 'polls.changed', pollId },
    ]);
    const until = NOW + ANALYSIS_LEASE_MS;
    expect(view(granted.state, cohost, until - 1).analysisRunningUntil).toBe(
      until
    );
    expect(
      view(granted.state, cohost, until).analysisRunningUntil
    ).toBeUndefined();

    const released = applyRoomPolls(
      granted.state,
      host,
      { action: 'poll.analysis.release', pollId },
      NOW
    );
    expect(released.messages).toBeUndefined();
    expect(released.managerMessages).toEqual([
      { type: 'polls.changed', pollId },
    ]);
    expect(view(released.state, cohost).analysisRunningUntil).toBeUndefined();
  });

  it('shows every manager the running analysis until its lease ends', () => {
    const state = answeredRoom('vi-VN');
    expect(view(state).analysisRunningUntil).toBeUndefined();
    const granted = input(state);
    // The grant stays quiet; managers' views pick it up on their refresh.
    expect(granted.messages).toBeUndefined();
    const until = NOW + ANALYSIS_LEASE_MS;
    expect(view(granted.state, host).analysisRunningUntil).toBe(until);
    expect(view(granted.state, cohost).analysisRunningUntil).toBe(until);
    expect(view(granted.state, voter)).not.toHaveProperty(
      'analysisRunningUntil'
    );
    // A lease left by a request that died ends on its own.
    expect(
      view(granted.state, cohost, until).analysisRunningUntil
    ).toBeUndefined();
    const released = applyRoomPolls(
      granted.state,
      host,
      { action: 'poll.analysis.release', pollId },
      NOW
    ).state;
    expect(view(released).analysisRunningUntil).toBeUndefined();
  });
});
