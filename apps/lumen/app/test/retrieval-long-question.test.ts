import { expect, test } from 'bun:test';
import { prepare } from '../src/retrieval/rank';

const searches = ['lexical', 'outline', 'hybrid'] as const;
const lunches = Array.from({ length: 12 }, (_, n) => ({ id: `lunch${n}`, title: `Lunch ${n}`, text: `On day ${n} there was soup and bread.` }));
const invoice = { id: 'invoice', title: 'Fernhill', text: 'Insurance for Đồi Gió: 1,377 paid in December.' };

test('three words of a long question in one record are enough, one or two are not', () => {
  const search = prepare([invoice, ...lunches]);
  for (const method of searches) {
    for (const ask of ['Bạn xem giúp mình khoản insurance của Đồi Gió năm nay hết tổng cộng khoảng mấy đồng rồi nhé?',
      'Sorry to bother you again but before the meeting tomorrow I need the exact amount of the insurance for Đồi Gió please']) {
      expect(search(ask, method, 3)[0]?.id).toBe('invoice');
    }
    expect(search('Which insurance company covers damage from storms, floods and falling trees near our summer house in December?', method, 3)).toEqual([]);
  }
});

test('the sentence that asks finds its record, and records that share only everyday words of the others are left out', () => {
  const opening = { id: 'opening', title: 'Minutes', text: 'Budget was fine.\n\nCopper Lantern now opens on 19 June.' };
  // They hold more words of the question than the right one does, but never close together.
  const letters = Array.from({ length: 15 }, (_, n) => ({ id: `letter${n}`, title: `Diary ${n}`,
    text: `A letter came on day ${n}.\nThe accountant was out.\nIt rained all afternoon.\nOne glove is missing.` }));
  const search = prepare([...letters, opening, ...lunches]);
  for (const method of searches) {
    for (const ask of ['I am writing a letter to my accountant this afternoon and one thing is missing. When does Copper Lantern open now? Thanks a lot for looking it up.',
      'I am writing a letter to my accountant this afternoon and one thing is missing: when does Copper Lantern open now?']) {
      expect(search(ask, method, 20).map(({ id }) => id)).toEqual(['opening']);
    }
  }
});

test('records nearest in meaning still come along with a long question', () => {
  const search = prepare([invoice, ...lunches]);
  const ids = search('Sorry to bother you again, but before the meeting I need one thing. How much was the insurance for Đồi Gió?', 'hybrid', 20, ['lunch3', 'lunch7']).map(({ id }) => id);
  expect(ids[0]).toBe('invoice');
  expect(ids).toEqual(expect.arrayContaining(['lunch3', 'lunch7']));
});

test('a record that the question calls by its whole name is found, with or without accents', () => {
  const garden = { id: 'garden', title: 'Vườn Hồng', text: 'Trồng rau thơm.' };
  const search = prepare([garden, { id: 'part', title: 'Vườn Hồng Xanh', text: 'Trồng cây.' }, ...lunches]);
  for (const method of searches) {
    for (const ask of ['Ai phụ trách dự án Vườn Hồng của từng tổ chức?', 'Ai phu trach du an Vuon Hong cua tung to chuc?']) {
      // A part of a longer name is not enough.
      expect(search(ask, method, 20).map(({ id }) => id)).toEqual(['garden']);
    }
    // The words of the name are in the question, but not as a name.
    expect(search('Ngoài vườn chiều nay có gió lớn và nắng hồng, ai mang bàn ghế vào nhà?', method, 20)).toEqual([]);
  }
});

test('two records of one name are found together, however many other words one of them shares with the question', () => {
  for (const [title, ask] of [['Lantern', 'Who is responsible for the Lantern project in each of my organizations this year?'], ['Lantern', 'Ai phụ trách dự án Lantern của từng tổ chức?'],
    ['Hội chợ', 'Ai phụ trách dự án Hội chợ của từng tổ chức?'], ['Spring launch', 'Sorry to bother you again, but I really have to know this: who runs the Spring launch project in each team?']] as const) {
    const search = prepare([{ id: 'a', title, text: 'Grow herbs.' }, { id: 'b', title, text: 'Tổ trưởng phụ giúp từng nhóm. Each project team is responsible.' }, ...lunches]);
    for (const method of searches) expect([ask, method, search(ask, method, 20).map(({ id }) => id).sort()]).toEqual([ask, method, ['a', 'b']]);
  }
});

test('weaker matches come only when they are asked for', () => {
  const opening = { id: 'opening', title: 'Minutes', text: 'Budget was fine.\n\nCopper Lantern now opens on 19 June.' };
  const letters = Array.from({ length: 5 }, (_, n) => ({ id: `letter${n}`, title: `Diary ${n}`,
    text: `A letter came on day ${n}.\nThe accountant was out.\nIt rained all afternoon.\nOne glove is missing.` }));
  const search = prepare([...letters, opening, ...lunches]);
  const ask = 'I am writing a letter to my accountant this afternoon and one thing is missing. When does Copper Lantern open now? Thanks a lot for looking it up.';
  for (const method of searches) {
    expect(search(ask, method, 20).map(({ id }) => id)).toEqual(['opening']);
    // Records that share no word with the question still stay out.
    expect(search(ask, method, 20, [], true).map(({ id }) => id).sort()).toEqual([...letters.map(({ id }) => id), 'opening'].sort());
  }
});
