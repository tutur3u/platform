import { describe, expect, test } from 'bun:test';
import { CONVERSATION_DEFAULTS, parseConversationPreferences } from '../src/ui/components/conversation-preferences';
import {
  appendText, remainingForTranscript, composeQuestion, excerpt, plainText, QUESTION_LIMIT, questionRoom, quotedTurn, splitQuestion, startsSession,
} from '../src/ui/components/conversation-text';
import { parseViewed, withViewed } from '../src/ui/components/conversation-viewed';

test('transcript insertion accounts for the draft, separator and quote before accepting text', () => {
  const quote = 'An earlier reply';
  const draft = 'My first thought  ';
  const remaining = remainingForTranscript(draft, quote);
  const transcript = 'x'.repeat(remaining);
  const message = composeQuestion(appendText(draft, transcript), quote);
  expect(message).toHaveLength(QUESTION_LIMIT);
  expect(message.endsWith(transcript)).toBe(true);
  expect(remainingForTranscript('x'.repeat(QUESTION_LIMIT), quote)).toBe(0);
  expect(remainingForTranscript('   ')).toBe(QUESTION_LIMIT);
});

describe('quoting a reply', () => {
  test('Markdown and source numbers are reduced to words', () => {
    expect(plainText('## Tasks\n\n- **Send** the `scope` [1].\n- See [the plan](https://example.com) [12]')).toBe('Tasks Send the scope. See the plan');
    expect(plainText('2 * 3 * 4 is *not* a list')).toBe('2 * 3 * 4 is not a list');
  });

  test('an excerpt ends between words', () => {
    expect(excerpt('short')).toBe('short');
    const cut = excerpt('one two three four', 12);
    expect(cut).toBe('one two…');
    expect(excerpt('x'.repeat(50), 10)).toBe(`${'x'.repeat(9)}…`);
  });

  test('a reply survives storage and leaves room for the longest question', () => {
    const quote = excerpt('Send the workshop outline to An Pham [2].');
    const question = composeQuestion(' Who else?\n\nAnd when? ', quote);
    expect(splitQuestion(question)).toEqual({ quote, text: 'Who else?\n\nAnd when?' });
    expect(composeQuestion('x'.repeat(questionRoom(quote)), quote)).toHaveLength(QUESTION_LIMIT);
    expect(composeQuestion('  ', quote)).toBe('');
  });

  test('other questions are not read as replies', () => {
    for (const question of ['plain', '> only a quote', '> two\n> lines\n\ntext', 'a > b\n\nc']) {
      expect(splitQuestion(question)).toEqual({ text: question });
    }
  });

  test('a quote leads to the latest earlier message that holds it', () => {
    const turns = [
      { id: 'a', question: 'What first?', answer: 'Send the **outline** [1].' },
      { id: 'b', question: '> What first?\n\nAnd then?', answer: 'Send the outline.' },
      { id: 'c', question: 'More?', answer: 'Send the outline.' },
    ];
    expect(quotedTurn(turns, 2, 'Send the…')).toEqual({ id: 'b', mine: false });
    expect(quotedTurn(turns, 1, 'the outline')).toEqual({ id: 'a', mine: false });
    expect(quotedTurn(turns, 2, 'Nothing like it')).toBeUndefined();
    expect(quotedTurn(turns, 2, '…')).toBeUndefined();
    // One's own question, and not the later one that only quotes it.
    expect(quotedTurn(turns, 2, 'What first?')).toEqual({ id: 'a', mine: true });
  });

  test('all of a question leads to the question, also when its answer repeats it', () => {
    const turns = [{ id: 'a', question: 'Who is **An Pham**?', answer: 'Who is An Pham? A designer.' }];
    expect(quotedTurn(turns, 1, 'Who is An Pham?')).toEqual({ id: 'a', mine: true });
    expect(quotedTurn(turns, 1, 'An Pham')).toEqual({ id: 'a', mine: false });
    expect(quotedTurn(turns, 1, 'A designer.')).toEqual({ id: 'a', mine: false });
  });
});

test('dictated text follows the draft without passing the limit', () => {
  expect(appendText('', ' hello ')).toBe('hello');
  expect(appendText('Ask ', 'this')).toBe('Ask this');
  expect(appendText('Ask ', '  ')).toBe('Ask ');
});

test('a time heading marks the first turn, a pause and a new day', () => {
  const noon = new Date(2026, 11, 12, 12).getTime();
  expect(startsSession(noon)).toBe(true);
  expect(startsSession(noon + 60_000, noon)).toBe(false);
  expect(startsSession(noon + 3_600_001, noon)).toBe(true);
  const midnight = new Date(2026, 11, 13).getTime();
  expect(startsSession(midnight + 1_000, midnight - 1_000)).toBe(true);
});

test('unreadable or unknown preferences fall back one by one', () => {
  for (const stored of [null, '{', '[]', 'null', '"x"']) expect(parseConversationPreferences(stored)).toEqual(CONVERSATION_DEFAULTS);
  expect(parseConversationPreferences('{"longReplies":"full","textSize":"huge","animations":false,"viewedTimes":"no"}'))
    .toEqual({ ...CONVERSATION_DEFAULTS, longReplies: 'full', animations: false });
});

test('a reply keeps its first viewed time and old ones make room', () => {
  expect(withViewed({ a: 1 }, 'a', 9)).toEqual({ a: 1 });
  expect(withViewed({ a: 1, b: 2 }, 'c', 3, 2)).toEqual({ c: 3, b: 2 });
  expect(parseViewed('{"a":1,"b":"2","c":null}')).toEqual({ a: 1 });
  expect(parseViewed('[1]')).toEqual({});
  expect(parseViewed('{')).toEqual({});
});

test('chat opens fresh by default, and resuming the last chat is an explicit choice', () => {
  expect(parseConversationPreferences(null).opening).toBe('new');
  expect(parseConversationPreferences('{"opening":"last"}').opening).toBe('last');
  expect(parseConversationPreferences('{"opening":"yes"}').opening).toBe('new');
});

test('words selected around a source number or over list items lead back to their message', () => {
  const turns = [{ id: 'one', question: 'What is left?', answer: 'Two things [1].\n\n- **Caterer:** waits for a head count [2].\n- **Invitations:** not printed yet [3].' }];
  expect(quotedTurn(turns, 1, 'Caterer: waits for a head count .')).toEqual({ id: 'one', mine: false });
  expect(quotedTurn(turns, 1, 'head count. Invitations: not printed')).toEqual({ id: 'one', mine: false });
  expect(quotedTurn(turns, 1, 'head count for the library')).toBeUndefined();
});
