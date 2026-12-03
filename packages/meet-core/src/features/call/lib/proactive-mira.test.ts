import { describe, expect, it } from 'vitest';
import type { CallChatMessage } from './call-state';
import { pickMiraSuggestion, proactiveAnswerState } from './proactive-mira';

const base = Date.parse('2026-12-01T06:00:00.000Z');
let seq = 0;
const msg = (
  body: string,
  userId: string,
  extra: Partial<CallChatMessage> = {}
): CallChatMessage => ({
  id: `m${++seq}`,
  body,
  userId,
  displayName: userId === 'mira' ? 'Mira' : userId.toUpperCase(),
  createdAt: new Date(base + seq * 1000).toISOString(),
  ...extra,
});

describe('proactiveAnswerState', () => {
  const question = msg('Is osmosis the same as diffusion?', 'khoa');
  const answer = msg(
    'Not quite. Osmosis is diffusion of water across a semi-permeable membrane.',
    'mira',
    { assistant: true, proactive: true, replyToMessageId: question.id }
  );

  it('stays open with no follow-up or an unrelated one', () => {
    expect(proactiveAnswerState([question, answer], answer)).toEqual({
      collapsed: false,
    });
    const other = msg('Can everyone see my screen now', 'lan');
    expect(proactiveAnswerState([question, answer, other], answer)).toEqual({
      collapsed: false,
    });
  });

  it('folds when another person answers the same question', () => {
    const reply = msg(
      'Osmosis is specifically water moving through a membrane',
      'lan'
    );
    expect(proactiveAnswerState([question, answer, reply], answer)).toEqual({
      collapsed: true,
    });
  });

  it('marks a correction with the corrector’s name', () => {
    const fix = msg(
      'Actually the membrane is selectively permeable, not semi',
      'teacher'
    );
    expect(proactiveAnswerState([question, answer, fix], answer)).toEqual({
      collapsed: true,
      correctedBy: 'TEACHER',
    });
  });

  it('ignores the asker’s own thanks and non-proactive answers', () => {
    const thanks = msg('Thanks, osmosis membrane makes sense now', 'khoa');
    expect(proactiveAnswerState([question, answer, thanks], answer)).toEqual({
      collapsed: false,
    });
    const mentioned = { ...answer, proactive: undefined };
    const reply = msg('Osmosis is water moving through a membrane', 'lan');
    expect(
      proactiveAnswerState([question, mentioned, reply], mentioned)
    ).toEqual({ collapsed: false });
  });
});

describe('pickMiraSuggestion', () => {
  const now = base + 60_000;
  const asks = ['an', 'binh', 'chi'].map((who) =>
    msg(`What does osmosis mean in this experiment ${who}?`, who)
  );

  it('offers a clarify card when three people ask about one term, then quiz', () => {
    const first = pickMiraSuggestion(asks, now, new Set());
    expect(first).toMatchObject({ kind: 'clarify', count: 3 });
    const second = pickMiraSuggestion(asks, now, new Set([first!.key]));
    expect(second).toMatchObject({ kind: 'quiz', term: first!.term });
    expect(
      pickMiraSuggestion(asks, now, new Set([first!.key, second!.key]))
    ).toBeNull();
  });

  it('offers action items when commitments pile up', () => {
    const lines = [
      msg('I will send the slides tonight', 'an'),
      msg('Deadline is Friday for the lab report', 'binh'),
      msg('We will follow up with the parents', 'chi'),
    ];
    expect(pickMiraSuggestion(lines, now, new Set())).toMatchObject({
      kind: 'actions',
    });
  });

  it('offers action items for Vietnamese commitments in either Unicode form', () => {
    const lines = [
      msg('Hạn chót là thứ Sáu.', 'an'),
      msg('Mình sẽ gửi slide tối nay.'.normalize('NFD'), 'binh'),
      msg('Giao cho Chi soạn báo cáo.', 'chi'),
    ];
    expect(pickMiraSuggestion(lines, now, new Set())).toMatchObject({
      kind: 'actions',
      count: 3,
    });
  });

  it('stays quiet for short calm chats and ignores Mira lines', () => {
    expect(
      pickMiraSuggestion([msg('hello all', 'an')], now, new Set())
    ).toBeNull();
    expect(
      pickMiraSuggestion(
        asks.map((m) => ({ ...m, assistant: true })),
        now,
        new Set()
      )
    ).toBeNull();
  });
});
