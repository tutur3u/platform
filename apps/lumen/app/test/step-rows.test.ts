import { describe, expect, test } from 'bun:test';
import type { ActivityStep, ChatActivity } from '../src/chat/types';
import { finishedRows, headline, type LiveMessage, liveRows, type Progress, type StepRow } from '../src/ui/lib/step-rows';

const brief = (rows: readonly StepRow[]) => rows.map(({ icon, state, ms }) => `${icon} ${state}${ms === undefined ? '' : ` ${ms}`}`);
const STEPS: ActivityStep[] = [{ kind: 'search', elapsedMs: 10 }, { kind: 'history', elapsedMs: 900, count: 4 }, { kind: 'context', elapsedMs: 910, count: 12, of: 397 }, { kind: 'answer', elapsedMs: 920 }];
const done: ActivityStep[] = [...STEPS, { kind: 'citations', elapsedMs: 11_690, count: 3 }, { kind: 'complete', elapsedMs: 11_700 }];

describe('a finished answer', () => {
  test('gives each step its own time, and the whole in its line', () => {
    const activity: ChatActivity = { mode: 'standard', steps: done, speed: { startMs: 4_000, wordMs: 7_000, totalMs: 10_700 } };
    expect(brief(finishedRows(activity))).toEqual(['search done 900', 'read done', 'history done', 'wait done 4000', 'think done 3000', 'write done 3700', 'check done']);
    expect(headline(activity)).toEqual({ parts: [{ text: 'step.readMany', n: 12 }], ms: 11_700 });
  });

  test('names no thinking that was not seen, and no waiting where the reply came in one piece', () => {
    expect(brief(finishedRows({ mode: 'standard', steps: done, speed: { startMs: 4_000, wordMs: 4_000, totalMs: 10_700 } })).slice(3)).toEqual(['wait done 4000', 'write done 6700', 'check done']);
    const whole = finishedRows({ mode: 'standard', steps: done, speed: { totalMs: 10_700 } });
    expect(whole.find(({ icon }) => icon === 'write')).toMatchObject({ text: 'step.answered', ms: 10_700 });
  });

  test('from before times were measured, or without any step, says only what is known', () => {
    expect(finishedRows({ mode: 'standard', steps: [] })).toEqual([]);
    const old: ChatActivity = { mode: 'summary', summary: 'Looked at both.', steps: [{ kind: 'context', elapsedMs: 1, count: 0 }, { kind: 'answer', elapsedMs: 2 }] };
    expect(brief(finishedRows(old))).toEqual(['search done', 'read done', 'think done', 'write done']);
    expect(headline(old)).toEqual({ parts: [{ text: 'step.readNone' }], ms: undefined });
  });

  test('with a plan says how long the plan took', () => {
    const steps: ActivityStep[] = [...STEPS.slice(0, 3), { kind: 'outline', elapsedMs: 915 }, { kind: 'answer', elapsedMs: 3_915 }];
    expect(finishedRows({ mode: 'research', steps }).find(({ icon }) => icon === 'plan')).toMatchObject({ state: 'done', ms: 3_000 });
    expect(headline({ mode: 'research', steps }).parts.map(({ text }) => text)).toEqual(['step.readMany', 'step.planned']);
  });
});

describe('an answer on its way', () => {
  const live = (count: number, progress: Partial<Progress> = {}, more: LiveMessage = {}) =>
    ({ steps: STEPS.slice(0, count), progress: { began: 0, at: [100, 1_000, 1_010, 1_020].slice(0, count), ...progress }, ...more });

  test('keeps the same number of rows from the question to the first word', () => {
    const states = [live(0), live(1, { now: 'question' }), live(1, { now: 'search' }), live(3), live(4), live(4, {}, { thinking: { text: 'Hm', kind: 'full', since: 5_000 } })].map((message) => brief(liveRows(message)));
    expect(states).toEqual([
      ['search running', 'read waiting', 'wait waiting', 'write waiting'],
      ['question running', 'read waiting', 'wait waiting', 'write waiting'],
      ['search running', 'read waiting', 'wait waiting', 'write waiting'],
      ['search done 900', 'read running', 'wait waiting', 'write waiting'],
      ['search done 900', 'read done', 'wait running', 'write waiting'],
      ['search done 900', 'read done', 'think running', 'write waiting'],
    ]);
    expect(liveRows({})).toEqual([]);
  });

  test('has one running step at a time, whose time starts with it', () => {
    const thinking = { text: 'Hm', kind: 'full', since: 5_000, until: 8_000 } as const;
    for (const [message, since] of [[live(0), 0], [live(1), 100], [live(3), 1_010], [live(4), 1_020], [live(4, {}, { thinking }), 5_000], [live(4, { word: 8_000 }, { thinking }), 8_000]] as const) {
      expect(liveRows(message).filter(({ state }) => state === 'running').map((row) => row.since)).toEqual([since]);
    }
    expect(brief(liveRows(live(4, { word: 8_000 }, { thinking })))).toEqual(['search done 900', 'read done', 'history done', 'wait done 3980', 'think done 3000', 'write running']);
  });

  test('says a plan is to come only where one is made', () => {
    expect(brief(liveRows(live(4)))).not.toContain('plan waiting');
    expect(brief(liveRows(live(1, {}, { mode: 'research' })))).toEqual(['search running', 'read waiting', 'plan waiting', 'wait waiting', 'write waiting']);
  });

  test('that was stopped or failed ends at the step that ran', () => {
    expect(brief(liveRows(live(4, { ended: 6_020 })))).toEqual(['search done 900', 'read done', 'history done', 'wait stopped 5000']);
    expect(brief(liveRows(live(1, { ended: 400 }), true))).toEqual(['search failed 300']);
    expect(brief(liveRows(live(4, { word: 8_000, ended: 9_000 }), true)).at(-1)).toBe('write failed 1000');
  });
});
