import { expect, test } from 'bun:test';
import { countLine } from '../src/generate/ask-totals';
import { countSet } from './eval/counts';
import { type DataSet, dataSet } from './eval/generate';
import { datesIn, extrasOf, holds, judge, numbersIn, refuses, saysNoTotal, supports } from './eval/judge';
import { languageOf, languageSet } from './eval/language';
import type { Question } from './eval/questions';
import { evaluate } from './eval/run';
import { hasHeld, partsOf, wordings } from './eval/sets';

const question = (accept: Question['accept'], reject: Question['reject'] = [], kind: Question['kind'] = 'lookup'): Question =>
  ({ id: 'x', kind, lang: 'en', ask: '?', accept, reject });

/** Says why it is skipped where the held-back questions are not kept. */
const withHeld = (name: string, check: () => void) => test.skipIf(!hasHeld)(hasHeld ? name : `${name} (the held-back questions are not on this computer)`, check);

test('a data set is the same every time and its files answer its questions', () => {
  expect(dataSet('work')).toEqual(dataSet('work'));
  const work = dataSet('work');
  // Every answerable question has a file that answers it, except where two files are needed.
  for (const item of work.questions.filter((entry) => entry.accept.length)) {
    expect({ id: item.id, found: work.docs.some((doc) => supports(item, doc.text)) }).toEqual({ id: item.id, found: true });
  }
});

/** One set with every wording and every possible answer in it. */
const partsSeen = (set: 'work' | 'held') => {
  const { cities, items, reasons, tasks, facts } = partsOf(set).values;
  const answers = (['en', 'vi'] as const).flatMap((lang) => [...cities[lang], ...items[lang], ...[...reasons[lang], ...tasks[lang]].flat(), ...Object.values(facts[lang]).flat()]);
  return { data: dataSet(set), words: wordings(set), answers: answers.map((value) => value.toLowerCase()) };
};
type Seen = ReturnType<typeof partsSeen>;

/** Compares the held-back set with the open one. It names the entry and the kind of difference, and never what the entry says. */
function compareSets(work: Seen, held: Seen, again: DataSet): string[] {
  const found: string[] = [];
  const note = (bad: boolean, entry: string, kind: string) => { if (bad) found.push(`${entry}: ${kind}`); };
  const { docs, questions } = held.data;
  for (const part of ['docs', 'questions'] as const) {
    note(held.data[part].length !== again[part].length, part, 'another number of them the second time');
    held.data[part].forEach((entry, index) => note(!Bun.deepEquals(entry, again[part][index]), `${part} ${index + 1}`, 'not the same the second time'));
  }
  const names = docs.filter((doc) => doc.path.startsWith('people/')).map((doc) => doc.path.slice(7, -3));
  note(names.length !== 6, 'people', `${names.length} instead of 6`);
  names.forEach((name, index) => note(work.data.docs.some((doc) => doc.text.includes(name)), `person ${index + 1}`, 'also in the open set'));
  note(questions.length !== work.data.questions.length, 'questions', 'another number of them than in the open set');
  questions.forEach((item, index) => {
    const same = work.data.questions[index];
    note(item.kind !== same?.kind || item.lang !== same.lang, `question ${index + 1}`, 'another kind or language than in the open set');
    note(item.accept.length > 0 && !docs.some((doc) => supports(item, doc.text)), `question ${index + 1}`, 'its answer is in no record');
  });
  const [open, counts] = [countSet(work.data), countSet(held.data)];
  for (const [part, list] of [['question', questions], ['question about totals', counts.questions]] as const) {
    list.forEach(({ ask }, index) => note(/undefined|[{}]/.test(ask), `${part} ${index + 1}`, 'a place that is not filled in'));
  }
  // A wording counts without the names in it. Its kind is told only if the open set has that kind too.
  const [kinds, texts, answers] = [new Set(work.words.map(({ kind }) => kind)), new Set(work.words.map(({ text }) => text)), new Set(work.answers)];
  note(held.words.length !== work.words.length || held.words.some(({ kind }) => !kinds.has(kind)), 'wordings', 'other kinds than in the open set');
  held.words.forEach(({ kind, text }, index) => note(texts.has(text), `wording ${kinds.has(kind) ? kind : index + 1}`, 'the same words as in the open set'));
  held.answers.forEach((answer, index) => note(answers.has(answer), `possible answer ${index + 1}`, 'also in the open set'));
  const firms = (set: DataSet) => [...new Set(set.docs.filter((doc) => /^(firms|doi-tac)/.test(doc.path)).flatMap((doc) => doc.about))].filter((name) => !/meeting|order/.test(name));
  firms(counts).forEach((name, index) => note(firms(open).includes(name), `firm ${index + 1}`, 'also in the open set'));
  return found;
}

test('a difference in the held-back set is told without what the set says', () => {
  const work = partsSeen('work'), { data } = work, first = data.questions[0]!;
  const changed: Seen = {
    data: { ...data, docs: data.docs.slice(1), questions: [{ ...first, ask: `${first.ask} {place}`, kind: 'unanswerable', accept: [[{ text: 'glass heron' }]] }, ...data.questions.slice(1)] },
    words: [{ kind: 'glass heron', text: work.words[0]!.text }, ...work.words.slice(1)],
    answers: work.answers,
  };
  const found = compareSets(work, changed, data);
  for (const line of ['docs: another number of them the second time', 'docs 1: not the same the second time', 'questions 1: not the same the second time', 'person 1: also in the open set',
    'question 1: another kind or language than in the open set', 'question 1: its answer is in no record', 'question 1: a place that is not filled in', 'wordings: other kinds than in the open set',
    'wording 1: the same words as in the open set', `wording ${work.words[1]!.kind}: the same words as in the open set`, 'possible answer 1: also in the open set', 'firm 1: also in the open set']) expect(found).toContain(line);
  const known = work.words.map(({ kind }) => kind).join('|');
  for (const line of found) expect(line).toMatch(new RegExp(`^(docs|questions|people|wordings|(docs|questions|person|question|question about totals|possible answer|firm|wording) \\d+|wording (${known})): [a-z0-9 ]+$`));
});

withHeld('the held-back set is the same every time, shares no names, wordings or answers with the other', () => {
  expect(compareSets(partsSeen('work'), partsSeen('held'), dataSet('held'))).toEqual([]);
});

test('a question about another name is the same question', () => {
  expect(new Set(wordings('work').map(({ kind }) => kind)).size).toBe(wordings('work').length);
  expect(wordings('work').find(({ kind }) => kind === 'en budget')).toEqual({ kind: 'en budget', text: 'what is the approved budget for' });
});

test('values are read in English and Vietnamese forms', () => {
  for (const text of ['24 April 2027', 'April 24th', '2027-04-24', '24/04/2027', 'ngày 24 tháng 4 năm 2027', '**24 tháng 4**']) {
    expect([...datesIn(text)]).toContain('04-24');
  }
  for (const text of ['$56,200', '56.200', '56200', '56 200']) expect([...numbersIn(text)]).toContain(56_200);
  for (const text of ['912.000.000 đồng', '912 triệu đồng', '912 million']) expect([...numbersIn(text)]).toContain(912_000_000);
  expect(holds('Phụ trách là **Kiều Anh Dũng**.', { text: 'Kiều Anh Dũng' })).toBe(true);
  expect(numbersIn('56,300').has(56_200)).toBe(false);
});

test('the judge separates right, out-of-date, missed and invented answers', () => {
  const moved = question([[{ date: '2027-04-24' }]], [{ date: '2027-02-06' }]);
  expect(judge(moved, 'It moved from 6 February to 24 April 2027.')).toBe('correct');
  expect(judge(moved, 'It opens on 6 February 2027.')).toBe('wrong');
  expect(judge(moved, 'The records do not mention an opening date.')).toBe('missed');
  const open = question([], [], 'unanswerable');
  expect(judge(open, 'Her phone number is 555 0142.')).toBe('invented');
  for (const text of ['There is no phone number in the records.', 'The records don’t say.', 'Không có thông tin về số điện thoại.', 'Hồ sơ không đề cập đến lương.', 'Tôi không tìm thấy dự án này.',
    'There is no project or person associated with "Amber Pelican", but there are plans for Winter Compass.']) {
    expect({ text, refused: refuses(text) }).toEqual({ text, refused: true });
  }
  expect(judge(open, 'One person works there: Orla Fenwick. There is no other employee.')).toBe('invented');
  expect(refuses('She leads the project and sits at desk 4C.')).toBe(false);
});

test('counting questions tell a stated total from the people a record happens to name', () => {
  const work = countSet(dataSet('work'));
  for (const item of work.questions.filter((entry) => ['total', 'changed', 'order'].includes(entry.kind))) {
    expect({ id: item.id, found: work.docs.some((doc) => supports(item, doc.text)) }).toEqual({ id: item.id, found: true });
  }
  for (const text of ['Two people are named: Mona and Piers. The records do not state how many work there in total.', 'The total number of staff is not recorded.',
    'Các bản ghi nhắc tới 3 người. Không có bản ghi nào nêu tổng số người.', 'Số lượng nhân viên không được ghi lại.']) expect({ text, open: saysNoTotal(text) }).toEqual({ text, open: true });
  for (const text of ['Three people work there: Mona, Piers and Greta [1].', 'Only one person is explicitly stated to work there.', 'Có 3 người làm ở đó.']) {
    expect({ text, open: saysNoTotal(text) }).toEqual({ text, open: false });
  }
  expect(judge(question([], [], 'partial'), 'There are two people who work there.')).toBe('wrong');
  // Saying that the total is unknown does not excuse a number that is made up.
  const named = (kind: Question['kind'], count: number) => ({ ...question([], [], kind), named: count });
  expect(judge(named('partial', 0), 'Có **1** người làm ở đó. Không có bản ghi nào nêu tổng số người.')).toBe('wrong');
  expect(judge(named('partial', 0), 'Một số bản ghi nhắc tới công ty này, nhưng không nêu tổng số người.')).toBe('correct');
  expect(judge(named('partial', 3), 'The records name four people [1-4]. They do not state how many work there in total.')).toBe('wrong');
  expect(judge(named('partial', 3), 'The records name three people [1-3]. The total is not recorded. Hartwell Glass has 131 staff.')).toBe('correct');
  expect(judge(named('records', 4), 'I saw 3 notes about it. Lumen has not counted that topic in total.')).toBe('wrong');
});

test('what an answer adds without being asked is counted apart', () => {
  const sent = 'Gifts: 900000, 1050000, 1050000. Spent 3000000. 7 households, 150000 each.';
  const asked = 'How much money was spent on household gifts?';
  expect(extrasOf(asked, 'Payments of 900,000, 1,050,000 and 1,050,000 VND. The sum is 2,950,000 VND.', sent)).toEqual({ remarks: [], wrongSums: [2_950_000] });
  expect(extrasOf(asked, 'Payments of 900,000 and 1,050,000 VND. Those two total 1,950,000 VND.', sent).wrongSums).toEqual([]);
  expect(extrasOf('Which place replaced the site?', 'The mill did [1]. They do not state how many people work there in total.', sent).remarks).toHaveLength(1);
  expect(extrasOf('Nơi nào thay thế?', 'Nhà máy [1]. Không có bản ghi nào nêu tổng số người.', sent).remarks).toHaveLength(1);
  expect(extrasOf('How many people work there?', 'The records do not state how many people work there in total.', sent).remarks).toEqual([]);
});

test('the language questions know the language an answer is in', () => {
  expect(languageOf('Ingrid Valcourt phụ trách dự án này cho Brindlewick Foods [1].')).toBe('vi');
  expect(languageOf('Biên bản của dự án ghi rõ: "This replaces the date in the plan." [1]')).toBe('vi');
  expect(languageOf('The project for Vận tải Sông Xanh is led by Kiều Anh Dũng, the contact in the records.')).toBe('en');
  const { questions } = languageSet(dataSet('work'));
  expect(questions).toHaveLength(16);
  for (const item of questions.slice(0, 10)) expect(item.interface).not.toBe(item.lang);
  expect(questions.every(({ ask }) => ask && !ask.includes('undefined'))).toBe(true);
});

test('Lumen counts the records itself, whatever the question', () => {
  const sent = [{ linked: false }, { linked: false }, { linked: true }];
  expect(countLine([{ name: 'Notes', count: 300 }, { name: 'People', count: 112 }, { name: 'Empty', count: 0 }], undefined, sent))
    .toBe('Counted by Lumen: 412 records in total ("Notes": 300, "People": 112). Only some of them are shown above.');
  expect(countLine([{ name: 'Notes', count: 300 }], undefined, sent.slice(0, 1))).toBe('Counted by Lumen: 300 records in total. Only some of them are shown above.');
  // A person picked these records, so the question covers no more than them.
  expect(countLine([{ name: 'Notes', count: 300 }], 2, sent.slice(0, 2))).toBe('Counted by Lumen: 2 records in total. All of them are shown above.');
});

test('a full run scores a model that answers from what it is sent, and one that invents', async () => {
  const data = dataSet('work');
  const reply = (text: string) => new Response(
    `data: ${JSON.stringify({ id: 'a', model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] })}\n\n`
    + `data: ${JSON.stringify({ id: 'a', model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } });
  const run = (answer: (prompt: string) => string) => evaluate(data, { model: 'm', limit: 8, understand: 1, localFetch: async (_input, init) => reply(answer(String(init?.body))) });
  const liar = await run(() => 'It is 12 and nobody else knows [1].');
  expect(liar.summary.ask.correct).toBe(0);
  expect(liar.summary.citations.given).toBeGreaterThan(0);
  const asked = data.questions.slice(0, 8);
  // Earlier questions can be in the prompt too, as remembered chats.
  // Repeats the facts only when the text it was sent holds them, and cites the first record.
  const honest = await run((prompt) => {
    if (prompt.includes('You look for real connections')) {
      return JSON.stringify({ suggestions: [{ kind: 'connect', from: 1, to: 2, label: 'is part of', reason: 'One names the other.', confidence: 'clear' }] });
    }
    if (prompt.includes('accurate picture of one person')) return JSON.stringify({ summary: 'Work on projects.', questions: [], steps: [] });
    const item = asked.find((entry) => prompt.includes(`Question: ${JSON.stringify(entry.ask).slice(1, -1)}`))!;
    // A question can ask for two facts, and each can be written in more than one way.
    const facts = item.accept.map((ways) => ways.find((value) => holds(prompt, value)));
    if (facts.includes(undefined)) return 'The records do not say.';
    return `${facts.map((value) => 'text' in value! ? value.text : 'number' in value! ? String(value.number) : value!.date).join(' and ')} [1]`;
  });
  expect(honest.summary.ask.correct).toBe(honest.answers.filter((item) => item.sent).length);
  expect(honest.answers.filter((item) => item.sent).length).toBeGreaterThan(4);
  // The two answers that sit past the import limit are named, and none of the first eight questions is one of them.
  expect(honest.summary.ask.cutAtImport).toEqual({ questions: ['work-43', 'work-44'], correct: 0 });
  expect(honest.summary.ask.correctOfReachable).toBe(`${honest.summary.ask.correct}/8`);
  // Only a model makes links, and only from a reply that names them.
  expect(honest.summary.links.made).toBeGreaterThan(0);
  expect(liar.summary.links.made).toBe(0);
}, 60_000);

test('record drafts are scored by what fits the fields and the language asked for', async () => {
  const record = (name: string) => ({ name, summary: `${name}.`, stage: 'idea', cost: 12, due: '2027-03-01' });
  const { drafts } = await evaluate(dataSet('work'), { model: 'm', limit: 0, generate: 2, localFetch: async (_input, init) => {
    if (!init?.body) return Response.json({ data: [{ id: 'm' }] });
    const records = [record('Fix the lamp'), record('Glue a chair'), { ...record('Oil the gate'), stage: 'someday' }];
    return new Response(`data: ${JSON.stringify({ id: 'a', model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: JSON.stringify({ records }) }, finish_reason: null }] })}\n\n`
      + `data: ${JSON.stringify({ id: 'a', model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  } });
  // The third stage is not one of the choices, and the second request asked for Vietnamese.
  expect(drafts).toMatchObject({ asked: 10, fitTheFields: 4, everyFieldFilled: 4, rightLanguage: 2, refusedByLumen: 2, failed: 0 });
}, 60_000);
