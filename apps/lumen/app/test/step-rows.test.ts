import { describe, expect, test } from 'bun:test';
import type { ActivityStep, ChatActivity } from '../src/chat/types';
import { finishedRows, headline, type LiveMessage, liveRows, type Progress, searchRows, type SearchRow, type StepRow } from '../src/ui/lib/step-rows';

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

describe('what the model looked up itself', () => {
  const looked: ActivityStep[] = [{ kind: 'search', elapsedMs: 3_000, count: 2, lookup: { kind: 'search' } }, { kind: 'search', elapsedMs: 4_000, count: 0, lookup: { kind: 'open', failed: true } }];

  test('has a row each in a finished answer, and does not change the search before it', () => {
    const activity: ChatActivity = { mode: 'standard', steps: [...STEPS.slice(0, 3), ...looked, ...done.slice(3)], speed: { startMs: 1_000, wordMs: 7_000, totalMs: 10_700 } };
    // The time between the first sign of the model and its answer also went into looking, so it is not called thinking.
    expect(brief(finishedRows(activity))).toEqual(['search done 900', 'read done', 'history done', 'search done', 'words done', 'wait done 7000', 'write done 3700', 'check done']);
    expect(headline(activity).parts).toEqual([{ text: 'step.readMany', n: 12 }, { text: 'search.manyOne', n: 1 }]);
  });

  test('appears while the answer is made, and the model is waited for again after it', () => {
    const steps: ActivityStep[] = [...STEPS, { ...looked[0]!, lookup: { kind: 'search', words: 'Ines Vale' } }];
    const message: LiveMessage = { steps, progress: { began: 0, at: [100, 1_000, 1_010, 1_020, 3_100] } };
    expect(brief(liveRows(message))).toEqual(['search done 900', 'read done', 'search done', 'wait running', 'write waiting']);
    expect(liveRows(message)[2]).toMatchObject({ text: 'activity.lookup.words', words: 'Ines Vale', n: 2 });
    expect(liveRows(message)[3]!.since).toBe(3_100);
    const thinking = { text: 'Hm', kind: 'full', since: 2_000 } as const;
    expect(liveRows({ ...message, thinking, progress: { ...message.progress!, read: 3_600 } })[3]).toMatchObject({ icon: 'think', state: 'running', since: 3_600 });
  });
});

describe('what is searched for right now', () => {
  const short = (rows: readonly SearchRow[]) => rows.map(({ child, state, words, text, n }) => `${child ? '- ' : ''}${words ?? text} ${state === 'done' ? n ?? 'done' : state}`);
  const progress = (more: Partial<Progress> = {}): Progress => ({ began: 0, at: [100, 1_000, 1_010, 1_020], ...more });

  test('begins with the question, whose number comes with the records', () => {
    expect(short(searchRows({ steps: STEPS.slice(0, 1), progress: progress() }))).toEqual(['search.question running']);
    expect(short(searchRows({ steps: STEPS, progress: progress() }))).toEqual(['search.question 12']);
    expect(searchRows({ steps: STEPS })).toEqual([]);
  });

  test('shows several searches at once, and each row stays while its number comes', () => {
    const looking = { after: 0, list: [{ kind: 'search' as const, searches: [{ words: 'customs' }, { words: 'fire permit' }] }, { kind: 'open' as const }] };
    const asked = searchRows({ steps: STEPS, progress: progress({ looking }) });
    expect(short(asked)).toEqual(['search.question 12', 'search.many running', '- customs running', '- fire permit running', 'search.open running']);
    const found: ActivityStep = { kind: 'search', elapsedMs: 2_000, count: 14, lookup: { kind: 'search', searches: [{ words: 'customs', count: 9 }, { words: 'fire permit', count: 8 }] } };
    const half = searchRows({ steps: [...STEPS, found], progress: progress({ looking }) });
    // A record can be found by both, so the whole is what Lumen counted and not their sum.
    expect(short(half)).toEqual(['search.question 12', 'search.many 14', '- customs 9', '- fire permit 8', 'search.open running']);
    expect(half.map(({ key }) => key)).toEqual(asked.map(({ key }) => key));
  });

  test('is what the one line says, until the last of it is over', () => {
    const looking = { after: 0, since: 1_500, list: [{ kind: 'search' as const }, { kind: 'open' as const }] };
    const at = [100, 1_000, 1_010, 1_020, 2_000, 2_100];
    const now = (...lookups: ActivityStep[]) => liveRows({ steps: [...STEPS, ...lookups], progress: progress({ at, looking }) }).find(({ state }) => state === 'running');
    const found: ActivityStep = { kind: 'search', elapsedMs: 2_000, count: 3, lookup: { kind: 'search', words: 'customs' } };
    expect(now()).toEqual({ icon: 'search', state: 'running', text: 'step.searching', since: 1_500 });
    expect(now(found)).toEqual({ icon: 'open', state: 'running', text: 'step.lookingUp', since: 1_500 });
    expect(now(found, { kind: 'search', elapsedMs: 2_100, count: 1, lookup: { kind: 'open' } })).toMatchObject({ icon: 'wait', text: 'step.waiting', since: 2_100 });
  });

  test('says when nothing came of it, and why only words were searched for', () => {
    const steps: ActivityStep[] = [...STEPS, { kind: 'search', elapsedMs: 2_000, count: 0, lookup: { kind: 'search', words: 'a quay', noMeaning: true } }, { kind: 'search', elapsedMs: 3_000, lookup: { kind: 'open', failed: true } }];
    expect(short(searchRows({ steps, progress: progress() }))).toEqual(['search.question 12', 'a quay 0', '- activity.lookup.noMeaning done', 'search.open failed']);
  });

  test('stays short: only the latest are in it, whole', () => {
    const steps: ActivityStep[] = [...STEPS, ...Array.from({ length: 3 }, (_, at): ActivityStep => ({ kind: 'search', elapsedMs: at, count: at, lookup: { kind: 'search', searches: [{ words: `a${at}`, count: 1 }, { words: `b${at}`, count: 1 }] } }))];
    expect(short(searchRows({ steps, progress: progress() }))).toEqual(['search.many 1', '- a1 1', '- b1 1', 'search.many 2', '- a2 1', '- b2 1']);
  });

  test('is counted in a finished answer, search by search, without its words', () => {
    const kept: ActivityStep = { kind: 'search', elapsedMs: 2_000, count: 14, lookup: { kind: 'search', searches: [{ count: 9 }, { count: 8 }, { count: 0 }] } };
    const activity: ChatActivity = { mode: 'standard', steps: [...STEPS.slice(0, 3), kept, ...done.slice(3)] };
    expect(headline(activity).parts.at(-1)).toEqual({ text: 'search.many', n: 3 });
    const more = (['open', 'linked', 'open', 'history'] as const).map((kind): ActivityStep => ({ kind: 'search', elapsedMs: 2_000, count: 1, lookup: { kind } }));
    expect(headline({ ...activity, steps: [...activity.steps, ...more, { kind: 'search', elapsedMs: 2_000, lookup: { kind: 'search', failed: true } }] }).parts.slice(1))
      .toEqual([{ text: 'search.many', n: 3 }, { text: 'activity.openedMany', n: 2 }, { text: 'activity.openedLinked' }, { text: 'activity.openedHistory' }]);
    expect(finishedRows(activity).filter(({ text }) => text.startsWith('activity.lookup'))).toEqual([{ icon: 'search', state: 'done', n: 14, words: '3', text: 'activity.lookup.many' }]);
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
