import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ChatStore } from '../src/chat/store';
import { observedChat } from '../src/chat/types';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { estimateTokens } from '../src/local-ai/context-room';
import { ModelCatalog } from '../src/model-catalog/service';
import { BUILTIN_CHOICES, BUILTIN_KEYS, builtinBody, builtinFor, builtinId, builtinPrompt, builtinVersion, SMALL_CONTEXT } from '../src/studio/builtin';
import { BUILTIN_TEXT } from '../src/studio/builtin-text';
import { selectedVersions, studioContext } from '../src/studio/context';
import { Studio } from '../src/studio/service';
import { STUDIO_LIMITS } from '../src/studio/types';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { UsageStore } from '../src/usage/service';
import { temporaryHome } from './helpers';

let store: Store;
let studio: Studio;
let chats: ChatStore;
let thread: string;
let temp: ReturnType<typeof temporaryHome>;
const now = new Date(2026, 11, 23, 9);
const LANGUAGES = ['en', 'vi'] as const;

beforeEach(() => {
  temp = temporaryHome();
  store = new Store(openDatabase(':memory:'));
  studio = new Studio(store);
  chats = new ChatStore(store, new UsageStore(store.db, new ModelCatalog(temp.home)));
  thread = chats.create({}).id;
});
afterEach(() => {
  store.db.close();
  temp.cleanup();
});

const turn = { answer: 'Fine.', provider: 'fixture', model: 'm', sources: [], usage: undefined, activity: undefined };
const say = (id = thread) => chats.append(id, { ...turn, question: 'What is next?' });
function choose(ids: string[], id = thread, locale?: 'en' | 'vi') {
  const { revision, chatRevision } = studio.choices(id);
  return studio.select(id, { revision, chatRevision, ids, locale });
}
const turnOff = (skill: string, enabled = false) => studio.configureBuiltin({ revision: studio.library().revision, skill, enabled });

test('every skill has a full and a shorter form in both languages, and fits a skill of one\'s own', () => {
  const instruction = (language: 'en' | 'vi', key: typeof BUILTIN_KEYS[number], tokens?: number) =>
    estimateTokens(builtinPrompt(key, BUILTIN_KEYS, { locale: language, tokens, now }));
  for (const language of LANGUAGES) for (const key of BUILTIN_KEYS) {
    expect(builtinBody(key, language).length).toBeLessThanOrEqual(STUDIO_LIMITS.skill);
    expect(instruction(language, key, SMALL_CONTEXT)).toBeLessThan(instruction(language, key));
    // Records keep nearly all of the room in a small window.
    expect(instruction(language, key, SMALL_CONTEXT)).toBeLessThan(260);
    expect(builtinPrompt(key, BUILTIN_KEYS, { locale: language, tokens: 4_096, now })).toContain(BUILTIN_TEXT[language].shortRule);
    expect(builtinPrompt(key, BUILTIN_KEYS, { locale: language, tokens: 32_768, now })).toContain(BUILTIN_TEXT[language].rule);
  }
  expect(builtinPrompt('week', BUILTIN_KEYS, { now })).toContain('Today is 2026-12-23.');
  for (const language of LANGUAGES) expect(estimateTokens(builtinPrompt('auto', BUILTIN_KEYS, { locale: language, now }))).toBeLessThan(600);
});

test('ids are fixed and distinct, and every skill is named in both languages', () => {
  expect(new Set(BUILTIN_CHOICES.map(builtinId)).size).toBe(BUILTIN_CHOICES.length);
  // Chats keep these ids, so a change here loses the choice in every chat.
  expect(builtinId('plain')).toBe('6c756d65-6e00-4000-8000-000000000008');
  for (const choice of BUILTIN_CHOICES) {
    expect(builtinFor(builtinId(choice))).toBe(choice);
    for (const words of [en, vi]) {
      expect(words[`skill.${choice}.name`].length).toBeLessThanOrEqual(STUDIO_LIMITS.title - 12);
      expect(words[`skill.${choice}.line`]).toBeTruthy();
    }
  }
});

test('a built-in skill is chosen like any other, stays with the chat, and is never copied into saved entries', () => {
  expect(studioContext(store, thread)).toBe('');
  const picked = choose([builtinId('count')], thread, 'vi');
  expect(picked.entries.filter((entry) => entry.selected).map((entry) => entry.builtin)).toEqual(['count']);
  expect(chats.detail(thread).studio).toEqual([{ id: builtinId('count'), updatedAt: builtinVersion('count') }]);
  expect(studio.status(thread).count).toBe(1);
  // Until the first message nothing about the chat is stored.
  expect(store.getSetting('studio.builtin.chats')).toBeNull();
  // The first message saves the chat. A foreign key would refuse a skill without a row.
  say();
  expect(store.db.query('SELECT * FROM studio_entries').all()).toEqual([]);
  expect(store.db.query('SELECT * FROM studio_selections').all()).toEqual([]);
  expect(studio.status(thread).count).toBe(1);
  expect(studioContext(store, thread, { now })).toBe(builtinPrompt('count', BUILTIN_KEYS, { locale: 'vi', now }));
  // The language of the question wins over the one the skill was chosen in.
  expect(studioContext(store, thread, { now, locale: 'en', tokens: SMALL_CONTEXT })).toBe(builtinPrompt('count', BUILTIN_KEYS, { locale: 'en', tokens: SMALL_CONTEXT, now }));
  choose([]);
  expect(studioContext(store, thread)).toBe('');
});

test('one skill at a time, and memories go along with it', () => {
  studio.save({ revision: studio.library().revision, kind: 'skill', title: 'Mine', body: 'Answer in rhyme' });
  const { entries } = studio.save({ revision: studio.library().revision, kind: 'memory', title: 'Units', body: 'Prefers metric units' });
  const mine = entries.find((entry) => entry.kind === 'skill');
  const memory = entries.find((entry) => entry.kind === 'memory');
  expect(() => choose([mine!.id, builtinId('week')])).toThrow('invalid_request');
  expect(() => choose([builtinId('week'), builtinId('auto')])).toThrow('invalid_request');
  choose([memory!.id, builtinId('week')]);
  say();
  const text = studioContext(store, thread, { now });
  expect(text.startsWith(builtinPrompt('week', BUILTIN_KEYS, { now }))).toBe(true);
  expect(text).toContain('Prefers metric units');
  expect(selectedVersions(store, thread)).toHaveLength(2);
  choose([mine!.id]);
  expect(studioContext(store, thread)).not.toContain('Today is');
  expect(studioContext(store, thread)).toContain('Answer in rhyme');
});

test('changing the scope or turning the skill off ends the choice, before and after the first message', () => {
  for (const saved of [false, true]) {
    const id = chats.create({}).id;
    if (saved) say(id);
    choose([builtinId('gaps')], id);
    chats.update(id, { scope: { kind: 'collections', ids: ['default-notes'] } });
    expect(studioContext(store, id)).toBe('');
    choose([builtinId('gaps')], id);
    const { revision } = turnOff('gaps');
    expect(studioContext(store, id)).toBe('');
    expect(studio.choices(id).entries.some((entry) => entry.builtin === 'gaps')).toBe(false);
    expect(() => studio.configureBuiltin({ revision: 'a'.repeat(32), skill: 'gaps', enabled: true })).toThrow('studio_stale');
    expect(studio.configureBuiltin({ revision, skill: 'gaps', enabled: true }).builtinOff).toEqual([]);
    // Offered again, but the chat has to choose it again.
    expect(studioContext(store, id)).toBe('');
    expect(studio.choices(id).entries.some((entry) => entry.builtin === 'gaps')).toBe(true);
  }
  expect(() => turnOff('auto')).toThrow('invalid_request');
});

test('letting the model choose sends one line for each skill that is on', () => {
  turnOff('plain');
  choose([builtinId('auto')]);
  const text = studioContext(store, thread, { now });
  expect(text).toContain(BUILTIN_TEXT.en.skills.meeting.line);
  expect(text).not.toContain(BUILTIN_TEXT.en.skills.plain.line);
  expect(text).not.toContain(BUILTIN_TEXT.en.skills.meeting.full);
  for (const key of BUILTIN_KEYS.slice(1)) turnOff(key);
  expect(studioContext(store, thread)).toBe('');
  expect(studio.choices(thread).entries.map((entry) => entry.builtin)).toEqual(['meeting']);
});

test('built-in skills cannot be edited or deleted, and a copy is the person\'s own', () => {
  const { revision } = studio.library();
  const id = builtinId('compare');
  expect(() => studio.save({ revision, kind: 'skill', title: 'Mine', body: 'Changed' }, id)).toThrow('studio_stale');
  expect(() => studio.remove(id, revision)).toThrow('studio_stale');
  const copy = studio.save({ revision, kind: 'skill', title: 'Compare (copy)', body: builtinBody('compare', 'en') });
  expect(copy.entries).toMatchObject([{ kind: 'skill', origin: 'user', title: 'Compare (copy)' }]);
  turnOff('compare');
  expect(studio.library().entries).toEqual(copy.entries);
});

test('choices of deleted chats leave, and damaged or newer settings are ignored', () => {
  choose([builtinId('week')]);
  say();
  const other = chats.create({}).id;
  say(other);
  choose([builtinId('count')], other);
  expect(Object.keys(JSON.parse(store.getSetting('studio.builtin.chats')!))).toEqual([thread, other]);
  chats.remove(thread);
  choose([], other);
  expect(store.getSetting('studio.builtin.chats')).toBeNull();
  store.setSetting('studio.builtin.off', '["week","from-a-newer-version"]');
  expect(studio.library().builtinOff).toEqual(['week']);
  for (const damaged of ['{', 'null', '7']) {
    store.setSetting('studio.builtin.off', damaged);
    store.setSetting('studio.builtin.chats', damaged);
    expect(studio.library().builtinOff).toEqual([]);
    expect(studioContext(store, other)).toBe('');
  }
});

test('the model gets the chosen skill after the records, which stay as they are for the next question, and a change on the way stops the question', async () => {
  store.createRecords('default-notes', [{ title: 'Ferry', body: 'Leaves at nine' }], 'user');
  const calls: TextInput[] = [];
  const generation = new GenerationService(store, [{
    id: 'fixture', label: 'Fixture', defaultModel: 'm', ready: async () => true, generate: async () => [],
    prepareText: async () => async (input) => { calls.push(input); return 'At nine [1].'; },
  }]);
  const ask = () => generation.ask({ provider: 'fixture', threadId: thread, question: 'When?', observed: seen });
  let seen = observedChat(chats.detail(thread));
  choose([builtinId('plain')]);
  await expect(ask()).rejects.toThrow('chat_studio_stale');
  expect(calls).toHaveLength(0);
  seen = observedChat(chats.detail(thread));
  await ask();
  const content = calls[0]!.messages.at(-1)!.content;
  expect(content).toContain(BUILTIN_TEXT.en.skills.plain.full);
  expect(content.indexOf(BUILTIN_TEXT.en.skills.plain.full)).toBeGreaterThan(content.indexOf('Records:'));
});
