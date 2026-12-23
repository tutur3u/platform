import { afterEach, beforeEach, expect, test } from 'bun:test';
import { chooseMicrophone, idNow, openChosen } from '../src/ui/lib/microphones';

interface Device { id: string; name: string; fault?: string }
let plugged: Device[];
/** Before a microphone was allowed, a browser names none. */
let named: boolean;
let asked: (string | undefined)[];
let live: string[];
let refuse: (request: number) => boolean;
const fault = (name: string) => Object.assign(new Error('words of the browser'), { name });
/** The first one plugged in is the usual one. Chrome takes `ideal` for a microphone as no wish at all, and so does this. */
const media = {
  enumerateDevices: async () => named ? [{ kind: 'audioinput', deviceId: 'default', label: `Default - ${plugged[0]?.name}`, groupId: plugged[0]?.id },
    ...plugged.map(({ id, name }) => ({ kind: 'audioinput', deviceId: id, label: name, groupId: id }))] : [{ kind: 'audioinput', deviceId: '', label: '', groupId: '' }],
  getUserMedia: async ({ audio }: { audio: { deviceId?: { exact?: string } } }) => {
    const wanted = audio.deviceId?.exact;
    asked.push(wanted);
    if (refuse(asked.length)) throw fault('NotAllowedError');
    const found = wanted ? plugged.find(({ id }) => id === wanted) : plugged[0];
    if (!found) throw fault(wanted ? 'OverconstrainedError' : 'NotFoundError');
    if (found.fault) throw fault(found.fault);
    named = true;
    live.push(found.name);
    const track = { label: wanted ? found.name : `Default - ${found.name}`, getSettings: () => ({ deviceId: wanted ?? 'default', groupId: found.id }), stop: () => { live.splice(live.indexOf(found.name), 1); } };
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  },
};
const before = [['mediaDevices', navigator], ['localStorage', globalThis]].map(([name, on]) => [name as string, on as object, Object.getOwnPropertyDescriptor(on as object, name as string)] as const);
beforeEach(() => {
  const kept = new Map<string, string>();
  named = true; asked = []; live = []; refuse = () => false;
  plugged = [{ id: 'one', name: 'Desk' }, { id: 'two', name: 'Headset' }];
  Object.defineProperty(navigator, 'mediaDevices', { value: media, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } }, configurable: true, writable: true });
});
afterEach(() => { for (const [name, on, found] of before) if (found) Object.defineProperty(on, name, found); else Reflect.deleteProperty(on, name); });
const open = async (signal = new AbortController().signal) => (await openChosen(signal)).instead;
const chosen = (id: string, name: string) => chooseMicrophone({ id, name });

test('the chosen microphone is the one that opens, without a word', async () => {
  chosen('two', 'Headset');
  expect([await open(), live, asked]).toEqual([undefined, ['Headset'], ['two']]);
});

test('without a choice the usual one opens', async () => {
  expect([await open(), live, asked]).toEqual([undefined, ['Desk'], [undefined]]);
});

test('an id from another address of Lumen still finds the microphone by its name', async () => {
  chosen('from-yesterday', 'Headset');
  expect([await open(), live, asked]).toEqual([undefined, ['Headset'], ['two']]);
  // The same before the browser gives any names: then one has to be open first, and it is closed again.
  live = []; asked = []; named = false;
  expect([await open(), live, asked]).toEqual([undefined, ['Headset'], ['from-yesterday', undefined, 'two']]);
  // The usual one was chosen, so nothing else has to open.
  live = []; asked = []; named = false;
  chosen('from-yesterday', 'Desk');
  expect([await open(), live, asked]).toEqual([undefined, ['Desk'], ['from-yesterday', undefined]]);
});

test('one that is missing or does not open is named together with the one that is used', async () => {
  chosen('gone', 'Studio microphone');
  expect([await open(), live]).toEqual([{ wanted: 'Studio microphone', used: 'Desk' }, ['Desk']]);
  live = [];
  for (const name of ['NotReadableError', 'AbortError']) {
    plugged[1]!.fault = name;
    chosen('two', 'Headset');
    expect([await open(), live.splice(0)]).toEqual([{ wanted: 'Headset', used: 'Desk' }, ['Desk']]);
  }
});

test('two with the same name are not guessed at', async () => {
  plugged = [{ id: 'one', name: 'Desk' }, { id: 'two', name: 'USB' }, { id: 'three', name: 'USB' }];
  chosen('old', 'USB');
  expect(await open()).toEqual({ wanted: 'USB', used: 'Desk' });
  chosen('three', 'USB');
  expect(await open()).toBeUndefined();
  expect(idNow([{ id: 'two', name: 'USB' }, { id: 'three', name: 'USB' }], { id: 'three', name: 'USB' })).toBe('three');
});

test('a refusal opens nothing else, and the one press of the Mac app is not used for another microphone in silence', async () => {
  chosen('two', 'Headset');
  refuse = () => true;
  await expect(open()).rejects.toMatchObject({ name: 'NotAllowedError' });
  expect(asked).toEqual(['two']);
  asked = []; plugged[1]!.fault = 'NotReadableError';
  refuse = (request) => request > 1;
  await expect(open()).rejects.toMatchObject({ code: 'voice_mic_chosen' });
  expect(live).toEqual([]);
});

test('whoever left in the meantime gets no second microphone', async () => {
  chosen('gone', 'Headphones');
  const left = new AbortController();
  refuse = () => { left.abort(); return false; };
  await expect(open(left.signal)).rejects.toMatchObject({ code: 'cancelled' });
  expect([live, asked]).toEqual([[], ['gone']]);
  await expect(open(left.signal)).rejects.toMatchObject({ code: 'cancelled' });
  expect(asked).toEqual(['gone']);
});

test('without any microphone the reason of the browser stays', async () => {
  plugged = [];
  chosen('gone', 'Headphones');
  await expect(open()).rejects.toMatchObject({ name: 'NotFoundError' });
});
