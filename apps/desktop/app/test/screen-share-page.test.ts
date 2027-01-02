import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { ipcRenderer } = await import('./fake-electron.ts');
const require = createRequire(import.meta.url);

/** What is really captured and sent, whatever the page reads from a track. */
const real = new WeakMap<Track, { isOn: boolean }>();
class Track extends EventTarget {
  readyState = 'live';
  contentHint = '';
  readonly kind: string;
  constructor(kind: string, isOn = true) {
    super();
    this.kind = kind;
    real.set(this, { isOn });
  }
  get enabled() {
    return real.get(this)!.isOn;
  }
  set enabled(value: boolean) {
    real.get(this)!.isOn = value;
  }
  stop() {
    this.readyState = 'ended';
  }
  clone() {
    return new Track(this.kind, real.get(this)!.isOn);
  }
}
class Stream {
  tracks: Track[];
  constructor(tracks: Track[] = []) {
    this.tracks = [...tracks];
  }
  getTracks = () => [...this.tracks];
  getVideoTracks = () => this.tracks.filter(({ kind }) => kind === 'video');
  getAudioTracks = () => this.tracks.filter(({ kind }) => kind === 'audio');
  addTrack = (track: Track) => void this.tracks.push(track);
  removeTrack(track: Track) {
    this.tracks = this.tracks.filter((one) => one !== track);
  }
  clone() {
    return new Stream(this.tracks.map((track) => track.clone()));
  }
}
class Audio {
  createMediaStreamDestination = () => ({
    stream: new Stream([new Track('audio')]),
  });
  createMediaStreamSource = () => ({ connect() {}, disconnect() {} });
  resume = async () => {};
  close = async () => {};
}

/** Every element of the small window; what it looks like is not tested here. */
const element = (): unknown =>
  new Proxy(() => {}, {
    get: (_target, name) => {
      if (name === 'getBoundingClientRect') return () => ({ height: 1 });
      if (name === 'getAttribute' || name === 'querySelector')
        return () => null;
      return name === Symbol.toPrimitive ? () => '' : element();
    },
    set: () => true,
    apply: () => element(),
  });

/** A page with the preload in it. `capture` answers as Electron does. */
function openPage(capture: () => Promise<Stream>, withSound = false) {
  const heard = new Map<string, (...given: unknown[]) => void>();
  const sent: unknown[][] = [];
  class Devices {
    getDisplayMedia() {
      return capture();
    }
  }
  const devices = new Devices();
  Object.assign(ipcRenderer, {
    on: (name: string, run: (...given: unknown[]) => void) =>
      void heard.set(name, run),
    send: (...given: unknown[]) => void sent.push(given),
    sendSync: (name: string) =>
      name === 'share:started'
        ? {
            ...{ offersSound: true, sound: withSound, motion: false },
            words: {},
            buttons: { microphone: [], camera: [], share: [], stop: [] },
          }
        : 1,
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: devices },
  });
  Object.assign(globalThis, {
    location: new URL('https://tuturuuu.com/meet/r/abc'),
    document: {
      ...{ body: {}, documentElement: { lang: 'en' } },
      querySelectorAll: () => [],
    },
    window: { open: () => ({ closed: false, document: element() }) },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    ...{ AudioContext: Audio, MediaDevices: Devices },
    ...{ MediaStream: Stream, MediaStreamTrack: Track },
  });
  const file = require.resolve('../src/preload/screen-share.cts');
  delete require.cache[file];
  require(file);
  return {
    sent: (name: string) => sent.filter(([one]) => one === name),
    hear: (name: string, value?: unknown) => heard.get(name)?.({}, value),
    share: () => devices.getDisplayMedia(),
  };
}
const isSent = (track: Track) => real.get(track)!.isOn;
const soon = () => new Promise((resolve) => setImmediate(resolve));

test('a hidden picture is black in every copy, and comes back as it was', async () => {
  const page = openPage(async () => new Stream([new Track('video')]));
  // Without a share there is nothing to hide, now or later.
  page.hear('share:hide', 1);
  assert.deepEqual(page.sent('share:hidden'), []);
  const stream = await page.share();
  const [track] = stream.getVideoTracks() as [Track];
  const copy = track.clone();
  const off = track.clone();
  off.enabled = false;
  assert.deepEqual([track, copy, off].map(isSent), [true, true, false]);

  page.hear('share:hide', 2);
  assert.deepEqual(page.sent('share:hidden'), [['share:hidden', 2]]);
  const [late] = stream.clone().getVideoTracks() as [Track];
  const all = [track, copy, off, late];
  assert.deepEqual(all.map(isSent), [false, false, false, false]);
  // Meet can't show it meanwhile, and what it wanted counts afterwards.
  track.enabled = true;
  copy.enabled = false;
  assert.deepEqual(all.map(isSent), [false, false, false, false]);
  page.hear('share:show');
  assert.deepEqual(all.map(isSent), [true, false, false, true]);

  page.hear('share:hide', 3);
  page.hear('share:stop');
  assert.ok(all.every(({ readyState }) => readyState === 'ended'));
  assert.equal(page.sent('share:ended').length, 1);
  // The next share begins in view.
  const [next] = (await page.share()).getVideoTracks() as [Track];
  assert.equal(isSent(next), true);
  page.hear('share:stop');
});

test('the page stops a sound that is no longer wanted when it comes', async () => {
  const given: ((stream: Stream) => void)[] = [];
  const page = openPage(() => new Promise((resolve) => given.push(resolve)));
  const shared = page.share();
  given[0]?.(new Stream([new Track('video')]));
  await shared;
  const turn = (sound: boolean) =>
    page.hear('share:switch', { sound, motion: false });
  const arrive = async (at: number) => {
    const sound = new Track('audio');
    given[at]?.(new Stream([new Track('video'), sound]));
    await soon();
    return sound;
  };
  turn(true);
  turn(false);
  assert.equal((await arrive(1)).readyState, 'ended');
  assert.deepEqual(page.sent('share:sound').at(-1), ['share:sound', false]);
  // On again before it has come: one capture, which then counts.
  turn(true);
  turn(false);
  turn(true);
  const sound = await arrive(2);
  assert.equal(given.length, 3);
  assert.equal(sound.readyState, 'live');
  assert.deepEqual(page.sent('share:sound').at(-1), ['share:sound', true]);
  turn(false);
  assert.equal(sound.readyState, 'ended');
  page.hear('share:stop');
});

test('the picture waits for no answer about the sound', async () => {
  const asks: PromiseWithResolvers<Stream>[] = [];
  const page = openPage(() => {
    const ask = Promise.withResolvers<Stream>();
    asks.push(ask);
    return ask.promise;
  }, true);
  const shared = page.share();
  asks[0]?.resolve(new Stream([new Track('video')]));
  const stream = await shared;
  const [picture] = stream.getVideoTracks() as [Track];
  // The page has its picture, and macOS still asks about the sound.
  assert.equal(asks.length, 2);
  assert.equal(isSent(picture), true);
  assert.deepEqual(page.sent('share:sound'), []);
  // The app has given up on it meanwhile. A late yes is stopped, a no is fine.
  page.hear('share:switch', { sound: false, motion: false });
  const late = new Track('audio');
  asks[1]?.resolve(new Stream([new Track('video'), late]));
  await soon();
  assert.equal(late.readyState, 'ended');
  page.hear('share:switch', { sound: true, motion: false });
  asks[2]?.reject(new Error('refused'));
  await soon();
  assert.deepEqual(page.sent('share:sound').at(-1), ['share:sound', false]);
  assert.equal(picture.readyState, 'live');
  // Asked for again and allowed, it is there.
  page.hear('share:switch', { sound: true, motion: false });
  asks[3]?.resolve(new Stream([new Track('video'), new Track('audio')]));
  await soon();
  assert.deepEqual(page.sent('share:sound').at(-1), ['share:sound', true]);
  page.hear('share:stop');
});
