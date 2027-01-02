import { expect, test } from 'bun:test';
import { readsOf } from '../../src/shared/chat-files';
import { groupsOf, recentModels } from '../src/ui/routes/chat/model-menu';
import type { Model } from '../src/ui/routes/chat/types';
import { waitingName } from '../src/ui/routes/chat/use-files';
import { VAL, valModels } from '../src/ui/routes/chat/val-models';

const models = Array.from({ length: 9 }, (_, at): Model => ({
  provider: at < 5 ? 'ollama' : 'google',
  label: 'x',
  model: `m${at}`,
  place: at < 5 ? 'device' : 'cloud',
}));
const chat = (provider: string | null, model: string | null, updatedAt: number) => ({
  provider,
  model,
  updatedAt,
});

test('the last three models that answered come first, once each, if they are still there', () => {
  const chats = [
    chat('ollama', 'm1', 1),
    chat('google', 'm7', 9),
    chat('google', 'gone', 8),
    chat(null, null, 7),
    chat('google', 'm7', 6),
    chat('ollama', 'm2', 5),
    chat('ollama', 'm3', 4),
  ];
  expect(recentModels(chats, models).map(({ model }) => model)).toEqual([
    'm7',
    'm2',
    'm3',
  ]);
  // A short list needs no other one above it.
  expect(recentModels(chats, models.slice(0, 8))).toEqual([]);
});

test('a waiting file is named by its kind and size, never by its name', () => {
  const file = { id: 'x', name: 'Secret plan.pdf', bytes: 7 };
  expect(waitingName({ ...file, kind: 'pdf' })).toBe('pdf:7');
  expect(waitingName({ ...file, kind: 'audio', seconds: 3 })).toBe('audio:7:3');
  expect(waitingName({ ...file, kind: 'picture', hash: 'ab' })).toBe('picture:ab');
  expect(waitingName({ ...file, kind: 'sheet' })).toBe('document');
});

test('what a model gets of a file', () => {
  const see = { provider: 'x', model: 'y', place: 'cloud' } as const;
  const of = (file: object, pictures?: typeof see) =>
    readsOf({ files: [{ picture: false, part: 'text', ...file }], pictures }, 0);
  expect(of({ picture: true }, see)).toBe('whole');
  expect(of({ picture: true })).toBe('words');
  expect(of({ picture: true, part: 'name' })).toBe('not');
  expect(of({ native: { kind: 'audio', goes: false }, part: 'name' })).toBe('not');
  expect(of({ native: { kind: 'audio', goes: false } })).toBe('words');
  expect(of({ native: { kind: 'video', goes: true }, part: 'name' })).toBe('whole');
  expect(of({ native: { kind: 'pdf', goes: false } })).toBe('whole');
  expect(of({})).toBe('whole');
});

test('the models of RMIT Val stand in the picker as a service of their own', () => {
  const list = [
    ...models.slice(0, 1),
    ...valModels({ ids: ['one', 'two'], round: 7 }),
  ];
  expect(valModels(null)).toEqual([]);
  expect(
    groupsOf(list).map(({ place, provider, models }) => [
      place,
      provider,
      models.map(({ model }) => model),
    ])
  ).toEqual([
    ['device', 'ollama', ['m0']],
    ['cloud', VAL, ['one', 'two']],
  ]);
});
