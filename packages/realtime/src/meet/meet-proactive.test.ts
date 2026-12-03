import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  admitProactiveMira,
  isLikelyMeetQuestion,
  isProactiveSkip,
  MEET_PROACTIVE_LIMITS,
} from './meet-proactive';

const now = Date.parse('2026-12-01T06:00:00.000Z');
const line = (id: string, body: string, userId = 'asker', ageMs = 1000) => ({
  id,
  body,
  userId,
  createdAt: new Date(now - ageMs).toISOString(),
});

describe('isLikelyMeetQuestion', () => {
  it.each([
    'Is osmosis the same as diffusion?',
    'what is the deadline for the report',
    'Tại sao tế bào không bị vỡ trong nước',
    'Hạn nộp bài là khi nào vậy',
  ])('accepts %s', (text) => expect(isLikelyMeetQuestion(text)).toBe(true));

  it('classifies normalization-equivalent questions identically (seed 20261203)', () => {
    let seed = 20261203;
    const pick = <T>(values: readonly T[]) => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return values[Math.floor((seed / 2 ** 32) * values.length)]!;
    };
    const questions = [
      'có ai ạ',
      'Hạn nộp bài là khi nào',
      'what is this',
      'ｗｈａｔ ｉｓ ｔｈｉｓ',
    ];
    expect(isLikelyMeetQuestion('có ai ạ'.normalize('NFD'))).toBe(false);
    for (let index = 0; index < 256; index++) {
      const sample = `${pick(['', '', '💡 ', '@mira '])}${pick(questions)}${pick(['', '?', '  ', '？'])}`;
      const baseline = isLikelyMeetQuestion(sample);
      for (const form of ['NFC', 'NFD', 'NFKC'] as const) {
        expect(
          isLikelyMeetQuestion(sample.normalize(form)),
          `${form}: ${sample}`
        ).toBe(baseline);
      }
    }
  });

  it.each([
    'ok?',
    'Thanks everyone, see you tomorrow',
    '@mira what is osmosis?',
    '/summary please now',
    `why ${'very '.repeat(200)}long?`,
  ])('rejects %s', (text) => expect(isLikelyMeetQuestion(text)).toBe(false));
});

describe('admitProactiveMira', () => {
  const question = line(
    'q1',
    'What is the difference between mitosis and meiosis?'
  );

  it('admits the asker’s own fresh question and records the reservation', () => {
    const result = admitProactiveMira({ chat: [question] }, 'asker', 'q1', now);
    expect(result).toEqual({
      ok: true,
      state: { reserved: [{ accountId: 'asker', at: now }] },
      options: { confidence: 'balanced', length: 'standard', language: 'auto' },
    });
  });

  it('accepts a Vietnamese chat question with decomposed accents', () => {
    const message = line('vi', 'Hạn nộp bài là khi nào vậy'.normalize('NFD'));
    expect(
      admitProactiveMira({ chat: [message] }, 'asker', message.id, now)
    ).toMatchObject({ ok: true });
  });

  it('admits canonically equivalent Vietnamese questions identically', () => {
    const wording = fc.constantFrom(
      ['Tại sao', 'bị trì hoãn'],
      ['Khi nào', 'bắt đầu'],
      ['Vì sao', 'lại quan trọng']
    );
    fc.assert(
      fc.property(
        wording,
        fc.constantFrom(
          'bản báo cáo',
          'buổi học',
          'thí nghiệm',
          'bài kiểm tra'
        ),
        fc.integer({ min: 0, max: 60_000 }),
        ([opening, ending], topic, ageMs) => {
          const question = `${opening} ${topic} ${ending}`;
          const reserve = (form: 'NFC' | 'NFD') =>
            admitProactiveMira(
              { chat: [line('vi', question.normalize(form), 'asker', ageMs)] },
              'asker',
              'vi',
              now
            );

          const composed = reserve('NFC');
          expect(composed.ok).toBe(true);
          expect(reserve('NFD')).toEqual(composed);
        }
      ),
      { seed: 20261203, numRuns: 64 }
    );
  });

  it('refuses when the host turned proactive answers off', () => {
    expect(
      admitProactiveMira(
        { settings: { miraProactive: false }, chat: [question] },
        'asker',
        'q1',
        now
      )
    ).toMatchObject({ ok: false, status: 409 });
  });

  it('refuses someone else’s question, statements and assistant lines', () => {
    expect(
      admitProactiveMira({ chat: [question] }, 'other', 'q1', now)
    ).toMatchObject({ ok: false, status: 404 });
    expect(
      admitProactiveMira(
        { chat: [line('s', 'I will send the slides later today')] },
        'asker',
        's',
        now
      )
    ).toMatchObject({ ok: false, status: 404 });
    expect(
      admitProactiveMira(
        { chat: [{ ...question, assistant: true }] },
        'asker',
        'q1',
        now
      )
    ).toMatchObject({ ok: false, status: 404 });
  });

  it('refuses stale questions', () => {
    const old = line(
      'q2',
      'Why does the cell wall matter here?',
      'asker',
      MEET_PROACTIVE_LIMITS.maxAgeMs + 1
    );
    expect(
      admitProactiveMira({ chat: [old] }, 'asker', 'q2', now)
    ).toMatchObject({ ok: false, status: 409 });
  });

  it('enforces the per-account and per-room budgets inside the window', () => {
    const own = Array.from(
      { length: MEET_PROACTIVE_LIMITS.perAccount },
      (_, i) => ({ accountId: 'asker', at: now - i })
    );
    expect(
      admitProactiveMira(
        { chat: [question], miraProactive: { reserved: own } },
        'asker',
        'q1',
        now
      )
    ).toMatchObject({ ok: false, status: 429 });
    const room = Array.from(
      { length: MEET_PROACTIVE_LIMITS.perWindow },
      (_, i) => ({ accountId: `p${i}`, at: now - i })
    );
    expect(
      admitProactiveMira(
        { chat: [question], miraProactive: { reserved: room } },
        'asker',
        'q1',
        now
      )
    ).toMatchObject({ ok: false, status: 429 });
    const expired = room.map((entry) => ({
      ...entry,
      at: now - MEET_PROACTIVE_LIMITS.windowMs,
    }));
    expect(
      admitProactiveMira(
        { chat: [question], miraProactive: { reserved: expired } },
        'asker',
        'q1',
        now
      )
    ).toMatchObject({
      ok: true,
      state: { reserved: [{ accountId: 'asker', at: now }] },
    });
  });
});

describe('isProactiveSkip', () => {
  it('treats the skip token and empty replies as silence', () => {
    expect(isProactiveSkip('NO_ANSWER')).toBe(true);
    expect(isProactiveSkip(' NO_ANSWER. ')).toBe(true);
    expect(isProactiveSkip('')).toBe(true);
    expect(isProactiveSkip('Osmosis moves water across a membrane.')).toBe(
      false
    );
  });
});
