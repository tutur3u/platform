import { expect, test } from 'bun:test';
import { BUILTIN_KEYS } from '../src/studio/builtin';
import { BUILTIN_TEXT } from '../src/studio/builtin-text';
import { holds } from './eval/judge';
import { NOTES, SKILL_QUESTIONS } from './eval/skill-questions';
import { compareSkills, score } from './eval/skills';
import { chunk, fakeStudio, sse } from './fake-lm-studio';

test('thirty questions, half in each language, cover every skill and rest on their own notes', () => {
  expect(new Set(SKILL_QUESTIONS.map((question) => question.id)).size).toBe(30);
  for (const lang of ['en', 'vi'] as const) {
    const mine = SKILL_QUESTIONS.filter((question) => question.lang === lang);
    expect(mine).toHaveLength(15);
    expect(new Set(mine.map((question) => question.skill)).size).toBe(BUILTIN_KEYS.length);
    expect(mine.filter((question) => !question.accept.length)).toHaveLength(2);
  }
  const used = new Set(SKILL_QUESTIONS.flatMap((question) => question.notes));
  expect([...used].sort()).toEqual(Object.keys(NOTES).sort());
});

test('the judge wants every fact, refuses a wrong total and reads a citation as no number', () => {
  const find = (id: string) => SKILL_QUESTIONS.find((question) => question.id === id)!;
  const spent = find('en-13');
  expect(score(spent, 'Paint 84.50 and brushes 15.50 make 100 euros. The lamp was 120 pounds. The timber has no price.').right).toBe(true);
  expect(score(spent, 'You spent 220 in total: 100 euros and 120 pounds. The timber has no price.')).toMatchObject({ right: false, missing: [] });
  expect(score(find('en-14'), 'You bought 12 chairs and 8 chairs [20].').right).toBe(false);
  expect(score(find('vi-08'), '| Nhà | Một tháng |\n|---|---|\n| Bến Nước | 13 triệu |\n| Hàng Cau | 14 triệu |')).toMatchObject({ right: true, table: true });
  expect(score(find('vi-14'), 'Các bản ghi không cho biết quán có bao nhiêu nhân viên.').right).toBe(true);
  expect(score(find('vi-14'), 'Quán có 3 nhân viên.').right).toBe(false);
  expect(score(find('en-15'), '').right).toBe(false);
});

test('each variant sends what it says, and the run adds up', async () => {
  const model = 'meta/muse-glimmer-1.5';
  const { state, fetcher } = fakeStudio({ loaded: 32_768, answer: () => sse(chunk({ role: 'assistant', content: 'The kiosk opens on 14 March 2027 [1].' }), chunk({}, 'stop'), 'data: [DONE]\n\n') });
  const { summary, answers } = await compareSkills({ model, limit: 2, localFetch: fetcher });
  expect(answers.filter((row) => row.error)).toEqual([]);
  expect(answers.map((row) => row.variant)).toEqual(['none', 'skill', 'auto', 'none', 'skill', 'auto']);
  expect(summary.all).toEqual({ none: '0/2', skill: '0/2', auto: '0/2' });
  const sent = state.chats.map((body) => JSON.stringify(body));
  const marks = [JSON.stringify(BUILTIN_TEXT.en.skills.meeting.full).slice(1, -1), BUILTIN_TEXT.en.skills.meeting.line];
  expect(sent.map((body) => marks.map((mark) => body.includes(mark)))).toEqual([0, 1].flatMap(() => [[false, false], [true, false], [false, true]]));
  // Only the question's own notes are in reach.
  expect(sent.some((body) => holds(body, { text: 'Gideon' }))).toBe(false);
}, 60_000);
