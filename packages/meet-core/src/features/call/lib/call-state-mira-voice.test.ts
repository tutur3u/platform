import { describe, expect, it } from 'vitest';
import { INITIAL_CALL_STATE, reduceCallState } from './call-state';

const voice = {
  id: 'voice-1',
  expiresAt: 2_000_000_000_000,
  mode: 'addressed' as const,
  muted: false,
  speaking: true,
};

describe('Mira room voice state', () => {
  it('tracks the room voice and keeps the latest three captions for it', () => {
    let state = reduceCallState(INITIAL_CALL_STATE, {
      type: 'mira.voice',
      voice,
    });
    expect(state.miraVoice).toEqual(voice);
    for (const text of ['one', 'two', 'three', 'four'])
      state = reduceCallState(state, {
        type: 'mira.voice.caption',
        sessionId: 'voice-1',
        text,
      });
    expect(state.miraVoiceCaptions?.map(({ text }) => text)).toEqual([
      'two',
      'three',
      'four',
    ]);
  });

  it('ignores captions from another voice session and clears on leave', () => {
    let state = reduceCallState(INITIAL_CALL_STATE, {
      type: 'mira.voice',
      voice,
    });
    state = reduceCallState(state, {
      type: 'mira.voice.caption',
      sessionId: 'old-voice',
      text: 'stale',
    });
    expect(state.miraVoiceCaptions ?? []).toEqual([]);
    state = reduceCallState(state, {
      type: 'mira.voice.caption',
      sessionId: 'voice-1',
      text: 'hello',
    });
    state = reduceCallState(state, { type: 'mira.voice', voice: null });
    expect(state.miraVoice).toBeNull();
    expect(state.miraVoiceCaptions).toEqual([]);
  });

  it('clears stale voice state when the room is ready, then takes the replay', () => {
    let state = reduceCallState(INITIAL_CALL_STATE, {
      type: 'mira.voice',
      voice,
    });
    state = reduceCallState(state, {
      type: 'mira.voice.caption',
      sessionId: 'voice-1',
      text: 'old',
    });
    state = reduceCallState(state, {
      type: 'ready',
      admission: 'open',
    } as never);
    expect(state.miraVoice).toBeNull();
    expect(state.miraVoiceCaptions).toEqual([]);
    state = reduceCallState(state, { type: 'mira.voice', voice });
    expect(state.miraVoice).toEqual(voice);
  });

  it('preserves live phase, inputLevel, and consentedCount telemetry on mira.voice updates', () => {
    const detailed = {
      ...voice,
      speaking: false,
      phase: 'hearing-you' as const,
      inputLevel: 58,
      consentedCount: 2,
    };
    const state = reduceCallState(INITIAL_CALL_STATE, {
      type: 'mira.voice',
      voice: detailed,
    });
    expect(state.miraVoice).toEqual(detailed);
  });

  it('records why Mira ended only when the room gives a reason', () => {
    let state = reduceCallState(INITIAL_CALL_STATE, {
      type: 'mira.voice',
      voice,
    });
    state = reduceCallState(state, { type: 'mira.voice', voice: null }, 1_000);
    expect(state.miraVoiceEnd).toBeUndefined();
    state = reduceCallState(
      state,
      { type: 'mira.voice', voice: null, endReason: 'reopen-limit' },
      2_000
    );
    expect(state.miraVoice).toBeNull();
    expect(state.miraVoiceEnd).toEqual({ reason: 'reopen-limit', at: 2_000 });
    // A later invite keeps the last notice; only a new ending replaces it.
    state = reduceCallState(state, { type: 'mira.voice', voice }, 3_000);
    expect(state.miraVoiceEnd).toEqual({ reason: 'reopen-limit', at: 2_000 });
  });
});
