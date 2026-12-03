import { describe, expect, it } from 'vitest';
import {
  effectiveMeetTaskModel,
  MEET_LIVE_MODEL_OPTION,
} from './model-defaults';

const cheap = { id: 'google/gemini-cheap', label: 'Gemini Cheap' };
const strong = { id: 'google/gemini-strong', label: 'Gemini Strong' };
const eligibleModels = {
  chat: [cheap, strong],
  summary: [cheap, strong],
  transcription_notes: [],
};

describe('effectiveMeetTaskModel', () => {
  it('resolves Automatic to the first eligible model as the platform default', () => {
    expect(
      effectiveMeetTaskModel({ models: { chat: null }, eligibleModels }, 'chat')
    ).toEqual({ kind: 'resolved', source: 'platform', model: cheap });
  });

  it('reports a meeting choice the plan offers', () => {
    expect(
      effectiveMeetTaskModel(
        { models: { summary: strong.id }, eligibleModels },
        'summary'
      )
    ).toEqual({ kind: 'resolved', source: 'meeting', model: strong });
  });

  it('never replaces a choice the plan no longer offers', () => {
    expect(
      effectiveMeetTaskModel(
        { models: { chat: 'google/gemini-retired' }, eligibleModels },
        'chat'
      )
    ).toEqual({ kind: 'not_on_plan' });
  });

  it('reports no model when the plan offers none for the task', () => {
    expect(
      effectiveMeetTaskModel(
        { models: { transcription_notes: null }, eligibleModels },
        'transcription_notes'
      )
    ).toEqual({ kind: 'unavailable' });
  });
});

describe('MEET_LIVE_MODEL_OPTION', () => {
  it('offers only the Live model production admits for Meet', () => {
    expect(MEET_LIVE_MODEL_OPTION.id).toBe('gemini-3.1-flash-live-preview');
    expect(MEET_LIVE_MODEL_OPTION.id).not.toMatch(/gemini-4/);
  });
});
