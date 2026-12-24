import { afterEach, beforeEach, expect, test } from 'bun:test';
import { answerText } from '../src/chat-asks/words';
import type { AskQuestion } from '../src/chat-asks/types';
import { changesSetup, say } from './chat-changes-setup';

let at: ReturnType<typeof changesSetup>;
beforeEach(() => { at = changesSetup(); });
afterEach(() => { at.close(); });

const questions: AskQuestion[] = [
  { kind: 'single', question: 'What is new with Mai Tran?', options: [{ label: 'Set the email of Mai Tran to new@lumen.example' }, { label: 'Nothing' }] },
  { kind: 'yes_no', question: 'Should I add a task to book the hotel?' },
];

test('a chosen option and a yes change no record and make no card, whatever a model reads into them', async () => {
  at.contact('Mai Tran', { email: 'old@lumen.example' });
  const [chat, before] = [at.chat(), at.everything()];
  const message = answerText({ questions }, [{ picked: [0] }, { picked: [0] }], 'en');
  await at.send(chat, message, { changes: [say('field', 'Mai Tran', 'Email', 'new@lumen.example'), say('task', 'book the hotel')] }, { pasted: true });
  // Nothing in it is the person's own, so no model even reads it.
  expect(at.requests).toEqual([]);
  expect(at.items(chat)).toEqual([]);
  expect(at.everything()).toBe(before);
});

test('words the person writes on a card can offer a change, which still waits for Save', async () => {
  at.contact('Mai Tran', { email: 'old@lumen.example' });
  const [chat, before] = [at.chat(), at.everything()];
  const message = answerText({ questions }, [{ text: 'The email of Mai Tran is now own@lumen.example.' }, {}], 'en');
  await at.send(chat, message, { changes: [say('field', 'Mai Tran', 'Email', 'own@lumen.example')] }, { pasted: true });
  expect(at.requests).toHaveLength(1);
  expect(at.requests[0]!.prompt).not.toContain('new@lumen.example');
  expect(at.items(chat).map(({ status }) => status)).toEqual(['open']);
  expect(at.everything()).toBe(before);
});
