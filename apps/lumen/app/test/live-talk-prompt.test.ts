import { expect, test } from 'bun:test';
import { plainInstruction, recordInstruction } from '../src/live-talk/prompt';
import { LOOKUPS } from '../src/live-talk/tools';

const withRecords = (style?: 'natural') => recordInstruction({ locale: 'en', style, today: 'Today is Monday.', skills: [], chosen: '' });

test('the length of an answer follows the question, in every kind of talk', () => {
  for (const told of [plainInstruction('en'), plainInstruction('vi', 'natural'), withRecords(), withRecords('natural')]) {
    expect(told).toContain('one or two short sentences');
    expect(told).toContain('tell them about something, to explain, to compare or to say why, give a fuller answer');
    // Still made to be heard, and to be stopped.
    expect(told).toContain('no lists, headings, symbols');
    expect(told).toContain('so they can stop you at any time');
    expect(told).toContain('When you are interrupted, drop what you were saying');
  }
});

test('a fuller answer reads the records that matter first, within the same limits, and adds nothing of its own', () => {
  const told = withRecords();
  expect(told).toContain('read the one to three records that matter most with open_record');
  // One search and the most records it is told to open.
  expect(LOOKUPS.question).toBeGreaterThanOrEqual(1 + 3);
  expect(told).toContain('add nothing to make it longer');
  expect(told).toContain('Never guess a name, a date, an amount or a state.');
  expect(plainInstruction('en')).not.toContain('open_record');
});

test('with records it says what stands there: no advice nobody asked for, and nothing after the answer about having looked', () => {
  for (const told of [withRecords(), withRecords('natural')]) {
    expect(told).toContain('Give advice, ideas or next steps of your own only when they ask for them.');
    expect(told).toContain('Do not add that you looked something up or checked it.');
  }
  // Without records a person may just want to think something through.
  expect(plainInstruction('en')).not.toContain('only when they ask for them');
});
