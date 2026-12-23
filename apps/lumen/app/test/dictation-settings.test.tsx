import { afterEach, beforeEach, expect, test } from 'bun:test';
import { LOCAL_SPEECH } from '../src/voice/local-catalog';
import { SAMPLES, type SpeechTest, speechTest } from '../src/ui/lib/speech-test';
import { browserPage, eventually, rest } from './browser-page';

const NANO = 'cohere-transcribe-2-nano';
const LARGE = 'cohere-transcribe-2';
let here: Record<string, number | undefined>;
let supported: boolean;
let job: Record<string, unknown>;
let jobModel: string | undefined;
let transcript: () => Promise<Response>;
let asked: { call: string; body?: Record<string, unknown> }[];
const status = () => Response.json({
  supported, unchecked: false, job, jobModel,
  models: [NANO, LARGE].map((id) => ({ id, name: id, source: '', license: '', bytes: 1, downloaded: id in here, pace: here[id] })),
});
const page = browserPage(async (url, init) => {
  const call = `${init?.method ?? 'GET'} ${url}`;
  asked.push({ call, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  if (call === 'POST /api/voice/local/transcribe') {
    return Promise.race([transcript(), new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))))]);
  }
  if (call === 'POST /api/voice/local') { job = { state: 'working', progress: { completed: 5, total: 10 } }; jobModel = asked.at(-1)!.body!.model as string; return status(); }
  if (call === 'DELETE /api/voice/local/download') { job = { state: 'cancelled' }; return status(); }
  if (call.startsWith('DELETE /api/voice/local/models/')) { delete here[call.split('/').at(-1)!]; return status(); }
  if (url === '/api/voice/local') return status();
  if (call === 'GET /api/voice/read') return Response.json({ supported: true });
  if (call === 'POST /api/voice/read') return Response.json({ audio: btoa('RIFF') });
  return Response.json({ error: 'not_found' }, { status: 404 });
});

/** Nothing here opens a real microphone: it counts who asks, and whether each one was closed. */
let tracks: { readyState: string; stop(): void; addEventListener(): void }[];
let devices: { kind: string; deviceId: string; label: string }[];
let wanted: unknown[];
let ear: { onaudioprocess?: ((event: unknown) => void) | null };
const kept = new Map<string, string>();
const live = () => tracks.filter((track) => track.readyState === 'live').length;
const hear = () => { for (let n = 0; n < 8; n += 1) ear.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.5) } }); };
const stand: [string, object, unknown][] = [
  ['mediaDevices', navigator, { enumerateDevices: async () => devices, addEventListener() {}, removeEventListener() {}, getUserMedia: async ({ audio }: { audio: { deviceId?: unknown } }) => {
    wanted.push(audio.deviceId);
    const track = { readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {} };
    tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  } }],
  ['AudioContext', globalThis, class {
    sampleRate = 16_000;
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return Object.assign(ear, { connect() {}, disconnect() {} }); }
    async resume() {}
    async close() {}
  }],
  ['OfflineAudioContext', globalThis, class { async decodeAudioData() { return { numberOfChannels: 1, getChannelData: () => new Float32Array(16_000) }; } }],
  ['FileReader', globalThis, class { result = 'data:audio/wav;base64,UklGRg=='; onload?: () => void; readAsDataURL() { setTimeout(() => this.onload!(), 0); } }],
  ['localStorage', globalThis, { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } }],
];
const before = stand.map(([name, on]) => [name, on, Object.getOwnPropertyDescriptor(on, name)] as const);
let close: (() => Promise<void>) | undefined;
beforeEach(() => {
  here = {}; supported = true; job = { state: 'idle' }; jobModel = undefined; asked = []; tracks = []; ear = {}; devices = []; wanted = [];
  kept.clear();
  transcript = async () => Response.json({ text: 'Twelve boxes' });
  for (const [name, on, value] of stand) Object.defineProperty(on, name, { value, configurable: true, writable: true });
});
afterEach(async () => {
  await close?.();
  close = undefined;
  for (const [name, on, found] of before) if (found) Object.defineProperty(on, name, found); else Reflect.deleteProperty(on, name);
});

async function open(first = NANO) {
  const [{ createRoot }, query, { DictationSettings }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/dictation-settings'), import('../src/ui/i18n'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = createRoot(page.document.getElementById('root') as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><DictationSettings /></query.QueryClientProvider></I18nProvider>);
  close = async () => { app.unmount(); await rest(); client.clear(); };
  await eventually(() => asked.length > 0 && Boolean(row(first)));
  await rest();
}
const row = (id: string) => page.document.querySelector(`[data-speech-model="${id}"]`);
const button = (id: string, words: string) => [...(row(id)?.querySelectorAll('button') ?? [])].find((item) => item.textContent?.trim() === words);
const press = (id: string, words: string) => button(id, words)!.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true }) as never);
const calls = (part: string) => asked.filter((item) => item.call.includes(part));

test('each choice says where the sound goes, how big it is, and the speed only when it was measured', async () => {
  here = { [NANO]: 3.2 };
  kept.set('lumen.voice.dictation', NANO);
  await open();
  expect(row(NANO)!.textContent).toContain('The sound stays on this Mac.');
  expect(row(NANO)!.textContent).toMatch(/334\.7\sMB/);
  expect(row(NANO)!.textContent).toContain('About 3 s for a minute of speech');
  expect(row(LARGE)!.textContent).toContain('The sound stays on this Mac.');
  expect(row(LARGE)!.textContent).toMatch(/1\.4\sGB/);
  expect(row(LARGE)!.textContent).not.toContain('minute of speech');
  expect(row('cloud')!.textContent).toContain('The sound goes to Google');
  expect(row(NANO)!.querySelector('[role="radio"]')!.getAttribute('aria-checked')).toBe('true');
  expect(tracks).toEqual([]);
});

test('a download is asked for by hand, shows how far it is in its own row, and can be stopped', async () => {
  kept.set('lumen.voice.dictation', NANO);
  await open();
  expect(calls('POST')).toEqual([]);
  press(LARGE, 'Download');
  await eventually(() => Boolean(button(LARGE, 'Cancel')));
  expect(calls('POST').map((item) => item.body)).toEqual([{ consent: true, model: LARGE }]);
  // No other model works yet, so this is the one to use.
  expect(kept.get('lumen.voice.dictation')).toBe(LARGE);
  expect(row(NANO)!.querySelector('[role="progressbar"]')).toBeNull();
  expect(row(LARGE)!.querySelector('[role="progressbar"]')).not.toBeNull();
  press(LARGE, 'Cancel');
  await eventually(() => Boolean(button(LARGE, 'Download')));
  expect(calls('DELETE /api/voice/local/download')).toHaveLength(1);
});

test('getting another model changes neither a model that works nor the choice of Google', async () => {
  here = { [NANO]: undefined };
  await open();
  press(LARGE, 'Download');
  await eventually(() => calls('POST').length === 1);
  expect(kept.has('lumen.voice.dictation')).toBe(false);
  await close!();
  job = { state: 'idle' }; here = {};
  kept.set('lumen.voice.dictation', 'cloud');
  await open();
  press(LARGE, 'Download');
  await eventually(() => calls('POST').length === 2);
  expect(kept.get('lumen.voice.dictation')).toBe('cloud');
});

test('removing takes away that model only, and never turns the choice into Google', async () => {
  here = { [NANO]: 1, [LARGE]: 1 };
  kept.set('lumen.voice.dictation', NANO);
  await open();
  press(NANO, 'Remove');
  await eventually(() => Boolean(button(NANO, 'Download')));
  expect(calls('DELETE').map((item) => item.call)).toEqual([`DELETE /api/voice/local/models/${NANO}`]);
  expect(button(LARGE, 'Remove')).toBeDefined();
  expect(row('cloud')!.querySelector('[role="radio"]')!.getAttribute('aria-checked')).toBe('false');
});

test('a test opens the microphone only at Speak, shows the words and asks only the model here', async () => {
  here = { [LARGE]: undefined };
  await open();
  press(LARGE, 'Test');
  await eventually(() => Boolean(button(LARGE, 'Speak')));
  expect(tracks).toEqual([]);
  press(LARGE, 'Speak');
  await eventually(() => Boolean(row(LARGE)!.querySelector('[data-dictation-test="recording"]')));
  expect(live()).toBe(1);
  hear();
  press(LARGE, 'Stop');
  await eventually(() => /It wrote: “Twelve boxes”/.test(row(LARGE)!.textContent ?? ''));
  expect(live()).toBe(0);
  expect(calls('POST').map((item) => [item.call, item.body!.model])).toEqual([['POST /api/voice/local/transcribe', LARGE]]);
});

test('the example opens no microphone and shows what was read beside what was written', async () => {
  here = { [NANO]: undefined };
  await open();
  press(NANO, 'Test');
  await eventually(() => Boolean(button(NANO, 'Use an example')));
  press(NANO, 'Use an example');
  await eventually(() => /It wrote/.test(row(NANO)!.textContent ?? ''));
  expect(row(NANO)!.textContent).toContain(SAMPLES.en);
  expect(tracks).toEqual([]);
  expect(calls('POST').map((item) => item.call)).toEqual(['POST /api/voice/read', 'POST /api/voice/local/transcribe']);
});

for (const [name, leave] of Object.entries({
  'the page is left': async () => { await close!(); close = undefined; },
  'the test is closed': async () => press(NANO, 'Close'),
  'another model is tested': async () => press(LARGE, 'Test'),
})) {
  test(`the microphone is off and nothing is written down when ${name}`, async () => {
    here = { [NANO]: undefined, [LARGE]: undefined };
    await open();
    press(NANO, 'Test');
    await eventually(() => Boolean(button(NANO, 'Speak')));
    press(NANO, 'Speak');
    await eventually(() => live() === 1);
    hear();
    await leave();
    await eventually(() => live() === 0);
    await rest();
    expect(calls('transcribe')).toEqual([]);
  });
}

test('a test ends by itself, and one that was ended reports nothing', async () => {
  const seen: SpeechTest[] = [];
  const first = speechTest(NANO, (state) => { seen.push(state); }, () => {}, 40);
  first.speak();
  await eventually(() => live() === 1);
  hear();
  await eventually(() => seen.at(-1)?.name === 'done');
  expect([live(), seen.map((state) => state.name)]).toEqual([0, ['opening', 'recording', 'writing', 'done']]);
  transcript = () => new Promise(() => {});
  const second = speechTest(NANO, (state) => { seen.push(state); }, () => {}, 40);
  second.speak();
  await eventually(() => live() === 1);
  hear();
  await eventually(() => seen.at(-1)?.name === 'writing');
  const count = seen.length;
  second.end();
  await rest();
  expect(seen).toHaveLength(count);
});

const part = (label: string) => [...page.document.querySelectorAll('.settings-row')].find((item) => item.querySelector('[data-slot="settings-row-title"]')?.textContent === label)!;
const inPart = (label: string, words: string) => [...part(label).querySelectorAll('button')].find((item) => item.textContent?.trim() === words)!
  .dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true }) as never);

test('the microphone is never open twice: one test ends the other', async () => {
  here = { [NANO]: undefined };
  await open();
  inPart('Microphone test', 'Test');
  await eventually(() => live() === 1);
  press(NANO, 'Test');
  await eventually(() => live() === 0 && Boolean(button(NANO, 'Speak')));
  press(NANO, 'Speak');
  await eventually(() => live() === 1);
  inPart('Microphone test', 'Test');
  await eventually(() => tracks.length === 3 && live() === 1);
  expect(button(NANO, 'Speak')).toBeUndefined();
  expect(tracks[2]!.readyState).toBe('live');
  await close!();
  close = undefined;
  expect(live()).toBe(0);
});

test('microphones are listed once their names are known, and looking for them opens none', async () => {
  devices = [{ kind: 'audioinput', deviceId: '', label: '' }];
  await open();
  expect(part('Microphone').textContent).toContain('after you press Test below once');
  devices = [{ kind: 'audioinput', deviceId: 'default', label: 'Default' }, { kind: 'audioinput', deviceId: 'desk', label: 'Desk microphone' }, { kind: 'audiooutput', deviceId: 'loud', label: 'Loudspeaker' }];
  expect(tracks).toEqual([]);
  inPart('Microphone test', 'Test');
  await eventually(() => live() === 1);
  inPart('Microphone test', 'Stop');
  await eventually(() => !part('Microphone').textContent!.includes('after you press Test'));
  expect(live()).toBe(0);
});

test('the chosen microphone is asked for, and Settings says when it is not connected', async () => {
  const { chooseMicrophone, chosenMicrophone } = await import('../src/ui/lib/microphones');
  here = { [NANO]: undefined };
  devices = [{ kind: 'audioinput', deviceId: 'desk', label: 'Desk microphone' }];
  chooseMicrophone({ id: 'headset', name: 'Headset' });
  await open();
  await eventually(() => part('Microphone').textContent!.includes('Headset is not connected. Until it is, Lumen uses the one macOS uses.'));
  inPart('Microphone test', 'Test');
  await eventually(() => live() === 1);
  chooseMicrophone();
  press(NANO, 'Test');
  await eventually(() => Boolean(button(NANO, 'Speak')));
  press(NANO, 'Speak');
  await eventually(() => tracks.length === 2);
  expect(wanted).toEqual([{ exact: 'headset' }, undefined]);
  for (const damaged of ['{', '"x"', '{"id":3}', 'null']) {
    kept.set('lumen.voice.microphone', damaged);
    expect(chosenMicrophone()).toBeUndefined();
  }
});

test.if(LOCAL_SPEECH)('where the engine does not run, there is nothing to download or test', async () => {
  supported = false;
  await open();
  expect(page.document.body.textContent).toContain('cannot turn speech into text on this Mac');
  for (const id of [NANO, LARGE]) expect(row(id)!.querySelectorAll('button:not([role="radio"])')).toHaveLength(0);
});

test.if(!LOCAL_SPEECH)('switched off, only Google is offered, and nothing speaks of a model on this Mac', async () => {
  supported = false;
  await open('cloud');
  expect([row(NANO), row(LARGE)]).toEqual([null, null]);
  expect(row('cloud')!.querySelector('[role="radio"]')!.getAttribute('aria-checked')).toBe('true');
  expect(page.document.body.textContent).not.toContain('on this Mac');
});
