// "Stays on this Mac" is turned on while somebody speaks to Google. Nothing leaves this process: Google, keys and sound are invented.
import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { type AppOptions, openApp } from '../src/app';
import { observedChat } from '../src/chat/types';
import { openDatabase } from '../src/db/database';
import { databasePath } from '../src/paths';
import { dispatch } from '../src/server/router';
import { SharedSettings } from '../src/shared/settings';
import { type LiveEvent, type RecordingView, TRANSCRIBE_MODEL } from '../src/voice/types';
import type { LocalProject } from '../src/workspaces/catalog';
import { call as talkAbout, cleanUp, cleanup, KEY, workshop } from './fixtures/talk-call';
import { eventReader, fakeLive, pcm, serveVoice } from './fixtures/voice-live';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

const TALK = { consent: true, voice: 'Kore', language: 'en' };
const CLIP = { consent: true, audio: pcm(64), mime: 'audio/wav', style: 'smart', language: 'auto' };
const GOOGLE = { model: TRANSCRIBE_MODEL, style: 'smart', language: 'en' };
const HERE: LiveEvent = { type: 'end', reason: 'here' };

let temporary: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
/** The next talk begins with this one. */
let google: ReturnType<typeof fakeLive>;
/** Every sound that was sent to be written down, and what lets Google answer it. */
let clips: { stopped: () => boolean; answer: () => void }[];

const transcribe = async (input: Request | string | URL, init?: RequestInit) => {
  const { signal } = new Request(input, init);
  await new Promise<void>((resolve, reject) => {
    clips.push({ stopped: () => signal.aborted, answer: resolve });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Said aloud.' }] }] });
};
const call = <T>(project: string | undefined, method: string, path: string, body?: object) => dispatch(app.routes, new Request(`http://localhost/api/${path}`, {
  method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) },
})) as Promise<T>;
const project = async (name: string) => (await call<LocalProject>(undefined, 'POST', 'workspaces', { name, project: name })).id;
const stay = (id: string, here = true) => call(id, 'PUT', 'ai-scope', { here });
const until = async (ready: () => boolean | Promise<boolean>) => { for (let wait = 0; wait < 400; wait += 1) { if (await ready()) return; await Bun.sleep(5); } throw new Error('Nothing came'); };

async function talk(id: string, more: object = {}) {
  const own = google = fakeLive();
  const events = eventReader(await call<Response>(id, 'POST', 'voice/live', { ...TALK, ...more }));
  const ready = await events.next() as Extract<LiveEvent, { type: 'ready' }>;
  expect(ready.type).toBe('ready');
  let seq = 0;
  return { google: own, events, ready, say: () => call(id, 'POST', `voice/live/${ready.id}/audio`, { seq: seq++, data: pcm(320) }) };
}

/** Two seconds of speech that the person agreed to send, on its way to Google. */
async function dictate(id: string) {
  const before = clips.length;
  const samples = Int16Array.from({ length: 32_000 }, (_, index) => 8_000 * Math.sin(index * 0.35));
  const { id: recording } = await call<RecordingView>(id, 'POST', 'voice/recordings', GOOGLE);
  const at = `voice/recordings/${recording}`;
  await call(id, 'POST', `${at}/sound`, { at: 0, have: 0, audio: Buffer.from(samples.buffer).toString('base64') });
  await call(id, 'POST', `${at}/end`, { have: 0 });
  const send = (yes: string = crypto.randomUUID()) => call(id, 'POST', `${at}/again`, { ...GOOGLE, have: 0, consent: true, yes });
  await send();
  await until(() => clips.length > before);
  return { look: () => call<RecordingView>(id, 'GET', at), send, clip: clips[before]! };
}

beforeEach(async () => {
  temporary = temporaryHome();
  clips = [];
  app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:', fetch: transcribe as AppOptions['fetch'], talk: (options, callbacks) => google.connect(options, callbacks),
    localFetch: (async () => { throw new Error('offline'); }) as AppOptions['localFetch'] });
  await call(undefined, 'PUT', 'keys/google', { value: canaryKey() });
});
afterEach(() => { cleanUp(); app.close(); temporary.cleanup(); });

test('a talk that is running ends at once and says why, and one in another project goes on', async () => {
  const [mill, harbour] = [await project('Mill'), await project('Harbour')];
  const [here, other] = [await talk(mill), await talk(harbour)];
  await here.say();
  await stay(mill);
  // Before anything else happens: neither the next sound nor a check was needed.
  expect(here.google.state.closed).toBe(1);
  expect(await here.events.next()).toEqual(HERE);
  expect(await here.events.next()).toBeUndefined();
  await expect(here.say()).rejects.toThrow('voice_ended');
  expect(here.google.sent).toHaveLength(1);
  await other.say();
  expect([other.google.sent.length, other.google.state.closed]).toEqual([1, 0]);
  // A new one does not begin, until the person turns it off again.
  google = fakeLive();
  await expect(call(mill, 'POST', 'voice/live', TALK)).rejects.toThrow('project_stays_here');
  expect(google.calls).toEqual([]);
  await stay(mill, false);
  await (await talk(mill)).say();
  expect(google.sent).toHaveLength(1);
});

test('a talk that Google has not taken up yet ends too, and is ended at Google once it has', async () => {
  const mill = await project('Mill');
  google = fakeLive({ hold: true });
  const events = eventReader(await call<Response>(mill, 'POST', 'voice/live', TALK));
  await until(() => google.calls.length === 1);
  await stay(mill);
  expect(await events.next()).toEqual(HERE);
  google.accept();
  await until(() => google.state.closed === 1);
  expect(google.sent).toEqual([]);
});

/** A talk that may look into the records of a new project. */
async function lookingUp() {
  const mill = await project('Mill');
  await call(mill, 'POST', 'collections/default-notes/records', { data: { title: 'Lantern workshop' } });
  await call(mill, 'POST', 'voice/records', { on: true, paid: true });
  const { id } = await call<{ id: string }>(mill, 'POST', 'chat', { scope: { kind: 'all' } });
  return { mill, here: await talk(mill, { chat: { id, observed: observedChat(await call(mill, 'GET', `chat/${id}`)) } }) };
}

test('a lookup whose answer still waits brings Google nothing', async () => {
  const { mill, here } = await lookingUp();
  expect(here.ready.records).toBe(true);
  here.google.speak('user', 'What about the lantern workshop?');
  // One answer is found and waits for the connection, one is still looked for.
  here.google.lose();
  here.google.say({ type: 'call', id: 'found', name: 'search_records', input: { query: 'lantern workshop' } });
  await until(() => here.google.waits() === 1);
  here.google.say({ type: 'call', id: 'under-way', name: 'search_records', input: { query: 'lantern' } });
  await stay(mill);
  expect(here.google.state.closed).toBe(1);
  here.google.back();
  await Bun.sleep(30);
  expect(here.google.results).toEqual([]);
  let last: LiveEvent | undefined;
  for (let event = await here.events.next(); event; event = await here.events.next()) last = event;
  expect(last).toEqual(HERE);
});

test('a dictation on its way to Google is stopped and keeps its sound, and one in another project goes on', async () => {
  const [mill, harbour] = [await project('Mill'), await project('Harbour')];
  const [here, other] = [await dictate(mill), await dictate(harbour)];
  await stay(mill);
  expect([here.clip.stopped(), other.clip.stopped()]).toEqual([true, false]);
  expect(await here.look()).toMatchObject({ state: 'failed', error: 'voice_stays_here', seconds: 2, words: [] });
  other.clip.answer();
  await until(async () => (await other.look()).state === 'done');
  // One that is finished stays as it is.
  await stay(harbour);
  expect(await other.look()).toMatchObject({ state: 'done', text: 'Said aloud.' });
  // The yes ended with it: nothing is sent by itself, neither now nor after it was turned off again.
  await here.send();
  await until(async () => (await here.look()).state === 'failed');
  expect((await here.look()).error).toBe('project_stays_here');
  await stay(mill, false);
  await Bun.sleep(30);
  expect(clips).toHaveLength(2);
  await here.send();
  await until(() => clips.length === 3);
  clips[2]!.answer();
  await until(async () => (await here.look()).state === 'done');
});

test('the yes from before sends nothing once it is off again, also when the same request comes a second time', async () => {
  const mill = await project('Mill');
  const here = await dictate(mill);
  const yes = crypto.randomUUID();
  // The yes that counts is the last one.
  await here.send(yes);
  await stay(mill);
  await stay(mill, false);
  await here.send(yes);
  await Bun.sleep(60);
  expect(clips).toHaveLength(1);
  expect(await here.look()).toMatchObject({ state: 'failed', error: 'voice_stays_here', words: [] });
  await here.send();
  await until(() => clips.length === 2);
  clips[1]!.answer();
  await until(async () => (await here.look()).state === 'done');
});

test('a sound file on its way to Google is stopped too', async () => {
  const mill = await project('Mill');
  const sent = call(mill, 'POST', 'voice/transcribe', CLIP);
  sent.catch(() => {});
  await until(() => clips.length === 1);
  await stay(mill);
  await expect(sent).rejects.toThrow('voice_stays_here');
  expect(clips[0]!.stopped()).toBe(true);
});

/** As another program with the same data would. No part of Lumen is told. */
const silently = (id: string) => {
  const db = new Database(databasePath(`${temporary.home}/projects/${id}`));
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('setting.ai.here', 'true')");
  db.close();
};

test('turned on without a word to the talk, it is still seen before the next sound', async () => {
  const mill = await project('Mill');
  const here = await talk(mill);
  silently(mill);
  await expect(here.say()).rejects.toThrow('voice_ended');
  expect([here.google.sent.length, here.google.state.closed, await here.events.next()]).toEqual([0, 1, HERE]);
});

test('and before the answer to a lookup, also by the part that reads the records', async () => {
  const { mill, here } = await lookingUp();
  here.google.speak('user', 'What about the lantern workshop?');
  here.google.lose();
  here.google.say({ type: 'call', id: 'found', name: 'search_records', input: { query: 'lantern workshop' } });
  await until(() => here.google.waits() === 1);
  silently(mill);
  here.google.back();
  expect([here.google.results, here.google.state.closed]).toEqual([[], 1]);
  const own = workshop();
  const made = await talkAbout(own, undefined, { limits: { checkMs: 60_000 } });
  made.google.speak('user', 'What is the lantern workshop about?');
  own.store.setSetting('ai.here', 'true');
  const { failed, result } = await made.look('search_records', { query: 'lantern workshop' });
  expect([failed, Object.keys(result)]).toEqual([true, ['error']]);
});

test('a talk in which nobody speaks ends by the regular check, also when it cannot be told whether sending is allowed', async () => {
  for (const answer of [() => false, () => { throw new Error('closed'); }]) {
    let allowed = () => true;
    const live = fakeLive();
    const { post } = serveVoice(cleanup, KEY, { connect: live.connect, limits: { checkMs: 15 }, secrets: { get: async () => KEY, get allowed() { return allowed(); } } });
    const events = eventReader(await post('live', TALK));
    expect(await events.next()).toMatchObject({ type: 'ready' });
    allowed = answer;
    expect(await events.next()).toEqual(HERE);
    expect(live.state.closed).toBe(1);
  }
});

test('it is heard of when the switch is turned on, and when an Undo brings it back', () => {
  const db = openDatabase(':memory:');
  const settings = new SharedSettings(db);
  let heard = 0;
  settings.hereNow = () => { heard += 1; };
  settings.stayHere(true);
  expect(heard).toBe(1);
  const rows = settings.kept();
  settings.stayHere(false);
  settings.tell();
  expect(heard).toBe(1);
  settings.restore(rows);
  settings.tell();
  expect(heard).toBe(2);
  db.close();
});
