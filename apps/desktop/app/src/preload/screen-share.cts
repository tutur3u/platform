import type {
  MeetState,
  ShareStart,
  ShareSwitches,
} from '../shared/share-panel.ts';

const { contextBridge, ipcRenderer } =
  require('electron') as typeof import('electron');

type Tell = {
  /** 0: the page may not ask for a capture now. */
  ask(): number;
  started(): ShareStart | null;
  failed(id: number, name: string, message: string): string;
  ended(): void;
  height(height: number): void;
  /** The others get black pictures from now on. */
  hidden(request: number): void;
  /** Whether the page has the sound that the app told it to take. */
  sound(isOn: boolean): void;
  pressSound(): void;
  meet(state: MeetState): void;
  onStop(stop: () => void): void;
  onSwitch(change: (now: ShareSwitches) => void): void;
  onPress(press: (name: 'microphone' | 'camera') => void): void;
  onAgain(again: () => void): void;
  onHide(hide: (request: number) => void): void;
  onShow(show: () => void): void;
};

/**
 * Runs in the page itself, before its own scripts, and so uses nothing from
 * outside. It tells the app of each share, and ends one when the app says so.
 * The main process decides what may be captured; this grants nothing.
 */
function watchShares(tell: Tell): void {
  const devices = globalThis.MediaDevices?.prototype;
  const native = devices?.getDisplayMedia;
  if (!devices || !native) return;
  /** Every track of the share that is on, and the copies the page made. */
  let tracks: MediaStreamTrack[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let closeWindow = () => {};

  const SIZES = ['small', 'medium', 'large'] as const;
  /** Of the small window, kept from one share to the next. */
  let size = 2;
  let start: ShareStart | undefined;
  const now: ShareSwitches = { sound: false, motion: false };
  let redraw = () => {};

  const hint = Object.getOwnPropertyDescriptor(
    MediaStreamTrack.prototype,
    'contentHint'
  );
  /** Meet asks for sharp text on every share; the person may choose otherwise. */
  const steerHint = (track: MediaStreamTrack) => {
    let own = track.contentHint;
    const apply = () => hint?.set?.call(track, now.motion ? 'motion' : own);
    Object.defineProperty(track, 'contentHint', {
      configurable: true,
      get: () => hint?.get?.call(track),
      set(value: string) {
        own = value;
        apply();
      },
    });
    apply();
    return apply;
  };
  let applyHint = () => {};

  /** Each picture that goes out, copies included, and how to turn it on or off. */
  const pictures = new Map<MediaStreamTrack, () => void>();
  let isHidden = false;
  const light = Object.getOwnPropertyDescriptor(
    MediaStreamTrack.prototype,
    'enabled'
  );
  /** Meet keeps its say about a picture, but can't show one that is hidden. */
  const steerPicture = (track: MediaStreamTrack, isOn: boolean) => {
    let own = isOn;
    const apply = () => light?.set?.call(track, own && !isHidden);
    Object.defineProperty(track, 'enabled', {
      configurable: true,
      get: () => own,
      set(value: unknown) {
        own = Boolean(value);
        apply();
      },
    });
    pictures.set(track, apply);
    apply();
  };
  const hide = (next: boolean) => {
    isHidden = next;
    for (const apply of pictures.values()) apply();
  };

  /**
   * Meet gets one sound track for the whole share, and what the Mac plays goes
   * into it only while the person wants that. Meanwhile nothing is captured,
   * and the track says that it is muted.
   */
  const makeSound = () => {
    const context = new AudioContext();
    const target = context.createMediaStreamDestination();
    const [track] = target.stream.getAudioTracks() as [MediaStreamTrack];
    let captured: MediaStreamTrack | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    Object.defineProperty(track, 'muted', { get: () => !captured });
    const drop = () => {
      source?.disconnect();
      captured?.stop();
      captured = source = undefined;
    };
    return {
      track,
      /** A capture is on its way, and there is never a second one. */
      isComing: false,
      isOn: () => Boolean(captured),
      take(next: MediaStreamTrack) {
        drop();
        captured = next;
        source = context.createMediaStreamSource(new MediaStream([next]));
        source.connect(target);
        void context.resume();
        next.addEventListener('ended', () => {
          if (captured !== next) return;
          this.drop();
          tell.sound(false);
        });
        track.dispatchEvent(new Event('unmute'));
      },
      drop() {
        if (!captured) return;
        drop();
        track.dispatchEvent(new Event('mute'));
      },
      close() {
        drop();
        track.stop();
        void context.close().catch(() => {});
      },
    };
  };
  let sound: ReturnType<typeof makeSound> | undefined;
  /** The sound comes with a picture, which is not used and ends at once. */
  const addSound = async () => {
    const into = sound;
    if (!into) return tell.sound(false);
    // It looks at what the person wants once it is there.
    if (into.isComing) return;
    into.isComing = true;
    let stream: MediaStream | undefined;
    try {
      stream = await native.call(navigator.mediaDevices, {
        video: true,
        audio: {
          autoGainControl: false,
          echoCancellation: false,
          noiseSuppression: false,
        },
      });
    } catch {
      // Refused, or there is none.
    }
    into.isComing = false;
    for (const track of stream?.getVideoTracks() ?? []) track.stop();
    const track = stream?.getAudioTracks()[0];
    if (track && sound === into && now.sound) into.take(track);
    else track?.stop();
    // Another share may be on by now, which this says nothing about.
    if (sound === into) tell.sound(into.isOn());
  };

  /** Without a live picture the share is over, whatever still sounds. */
  const check = () => {
    if (
      !timer ||
      tracks.some((one) => one.kind === 'video' && one.readyState === 'live')
    )
      return;
    clearInterval(timer);
    timer = undefined;
    const rest = tracks;
    tracks = [];
    pictures.clear();
    isHidden = false;
    for (const track of rest) track.stop();
    sound?.close();
    sound = undefined;
    closeWindow();
    tell.ended();
  };
  const watch = (track: MediaStreamTrack, isOn = true): MediaStreamTrack => {
    tracks.push(track);
    if (track.kind === 'video') steerPicture(track, isOn);
    track.addEventListener('ended', check);
    return track;
  };
  // On the prototypes, so that no way of copying a track is left out.
  const trackWays = MediaStreamTrack.prototype;
  const { clone, stop } = trackWays;
  trackWays.stop = function (this: MediaStreamTrack) {
    stop.call(this);
    if (tracks.includes(this)) check();
  };
  trackWays.clone = function (this: MediaStreamTrack) {
    const copy = clone.call(this);
    return tracks.includes(this) ? watch(copy, this.enabled) : copy;
  };
  const streamWays = MediaStream.prototype;
  const cloneStream = streamWays.clone;
  streamWays.clone = function (this: MediaStream) {
    const own = this.getTracks();
    return own.some((track) => tracks.includes(track))
      ? new MediaStream(own.map((track) => track.clone()))
      : cloneStream.call(this);
  };
  const end = () => {
    for (const track of [...tracks]) {
      if (track.readyState === 'ended') continue;
      track.stop();
      // A page hears of an end it did not ask for only through this event.
      track.dispatchEvent(new Event('ended'));
    }
  };
  tell.onStop(end);
  tell.onHide((request) => {
    if (!pictures.size) return;
    hide(true);
    const isDark = [...pictures.keys()].every(
      (track) => light?.get?.call(track) === false
    );
    if (isDark) tell.hidden(request);
  });
  tell.onShow(() => hide(false));
  tell.onSwitch((next) => {
    const adds = next.sound && !sound?.isOn();
    Object.assign(now, next);
    applyHint();
    if (!next.sound) sound?.drop();
    if (adds) void addSound();
    redraw();
  });

  const meetButton = (names: string[] = []) =>
    [...document.querySelectorAll('button')].find((button) =>
      names.includes(button.getAttribute('aria-label') ?? '')
    );
  /** Presses Meet's own button, so Meet stays right about its state. */
  tell.onPress((name) => meetButton(start?.buttons[name])?.click());
  /** Shares anew by Meet's own button: Meet then knows what it shares. */
  tell.onAgain(() => {
    const names = start?.buttons.share;
    end();
    const until = Date.now() + 8_000;
    const press = setInterval(() => {
      const button = meetButton(names);
      if (button && !button.disabled) button.click();
      else if (Date.now() < until) return;
      clearInterval(press);
    }, 100);
  });

  // Lucide's shapes, drawn here because the window can load nothing.
  const ICONS = {
    mic: 'M12 19v3M19 10v2a7 7 0 0 1-14 0v-2M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z',
    video:
      'm16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 10.5M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z',
    sound:
      'M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5ZM16 9a5 5 0 0 1 0 6M19.4 18.4a9 9 0 0 0 0-12.8',
    speaks: 'M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3',
    less: 'm4 14 6 0 0 6M20 10h-6V4M14 10l7-7M3 21l7-7',
    more: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
    slash: 'm2 2 20 20',
  };
  type Icon = keyof typeof ICONS;

  /** A tile of Meet with a camera that is on. */
  type Person = {
    key: string;
    name: string;
    stream: MediaStream;
    isSelf: boolean;
    isSpeaking: boolean;
  };
  /** Reads Meet's own tiles, which `participant-tile.test.tsx` holds still. */
  const readTiles = () => {
    const people = new Map<string, Person>();
    let speaker = '';
    for (const tile of document.querySelectorAll(
      '[data-testid^="participant-"][data-testid$="-camera"]'
    )) {
      const video = tile.querySelector('video');
      const key = tile.getAttribute('data-testid') ?? '';
      const name = tile.querySelector('span[title]')?.getAttribute('title');
      const isSpeaking = tile.classList.contains('ring-dynamic-green');
      const isSelf = Boolean(video?.classList.contains('-scale-x-100'));
      if (isSpeaking && !isSelf) speaker ||= name ?? '';
      const stream = video?.srcObject;
      if (
        !video ||
        video.classList.contains('opacity-0') ||
        !(stream instanceof MediaStream) ||
        people.has(key)
      )
        continue;
      people.set(key, { key, name: name ?? '', stream, isSelf, isSpeaking });
    }
    return { people: [...people.values()], speaker };
  };

  /** Draws the small window over the other apps. False: there is none. */
  const openWindow = (stream: MediaStream, start: ShareStart): boolean => {
    const opened = window.open('about:blank', 'tuturuuu-share');
    if (!opened) return false;
    const { buttons, words } = start;
    const page = opened.document;
    page.title = words.now;
    page.documentElement.lang = document.documentElement.lang;
    const make = <K extends keyof HTMLElementTagNameMap>(
      tag: K,
      className = ''
    ): HTMLElementTagNameMap[K] => {
      const node = page.createElement(tag);
      node.className = className;
      return node;
    };
    const setIcon = (node: Element, ...names: Icon[]) => {
      const key = names.join();
      if (node.getAttribute('data-icon') === key) return;
      node.setAttribute('data-icon', key);
      const space = 'http://www.w3.org/2000/svg';
      const svg = page.createElementNS(space, 'svg');
      for (const [name, value] of Object.entries({
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '2',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
      }))
        svg.setAttribute(name, value);
      for (const name of names) {
        const path = page.createElementNS(space, 'path');
        path.setAttribute('d', ICONS[name]);
        svg.append(path);
      }
      node.querySelector('svg')?.remove();
      node.prepend(svg);
    };
    const setLabel = (button: HTMLButtonElement, label: string) => {
      button.title = label;
      button.ariaLabel = label;
    };
    const makeButton = (icon: Icon, press: () => void) => {
      const button = make('button', 'icon');
      button.type = 'button';
      setIcon(button, icon);
      button.addEventListener('click', press);
      return button;
    };
    const makeVideo = (source: MediaStream) => {
      const video = make('video');
      Object.assign(video, { autoplay: true, muted: true, playsInline: true });
      video.srcObject = source;
      return video;
    };

    const resize = (step: number) => {
      size = Math.min(2, Math.max(0, size + step));
      draw();
    };
    const main = make('main');
    const header = make('header');
    const tag = make('p');
    const tagText = make('span');
    tag.append(tagText);
    const less = makeButton('less', () => resize(-1));
    const more = makeButton('more', () => resize(1));
    setLabel(less, words.smaller);
    setLabel(more, words.larger);
    header.append(tag, less, more);
    const preview = make('div', 'preview');
    const picture = makeVideo(new MediaStream(stream.getVideoTracks()));
    picture.ariaLabel = words.preview;
    preview.append(picture);
    const self = make('div', 'self');
    self.title = words.you;
    const list = make('div', 'people');
    const footer = make('footer');
    const controls = make('div', 'controls');

    const devicesOf = (names: string[], icon: Icon) => {
      const button = makeButton(icon, () => meetButton(names)?.click());
      return {
        button,
        draw() {
          const own = meetButton(names);
          button.hidden = !own;
          if (!own) return;
          const isOff = own.getAttribute('aria-pressed') === 'true';
          setLabel(button, own.getAttribute('aria-label') ?? '');
          button.disabled = own.disabled;
          button.classList.toggle('off', isOff);
          if (isOff) setIcon(button, icon, 'slash');
          else setIcon(button, icon);
        },
      };
    };
    const microphone = devicesOf(buttons.microphone, 'mic');
    const camera = devicesOf(buttons.camera, 'video');
    /** It is there once this share has had sound. */
    let hadSound = false;
    const mute = makeButton('sound', tell.pressSound);
    const stop = make('button', 'stop');
    stop.type = 'button';
    stop.textContent = words.stop;
    stop.addEventListener('click', end);
    controls.append(microphone.button, camera.button, mute);
    footer.append(controls, stop);
    main.append(header, preview, self, list, footer);
    page.body.append(main);

    const tiles = new Map<string, HTMLElement>();
    const show = (node: HTMLElement, source: MediaStream) => {
      const video = node.querySelector('video');
      if (!video) node.prepend(makeVideo(source));
      else if (video.srcObject !== source) video.srcObject = source;
    };
    const drawPeople = (people: Person[]) => {
      const own = people.find((person) => person.isSelf);
      self.hidden = !own;
      if (own) show(self, own.stream);
      else self.replaceChildren();
      const others = people.filter((person) => !person.isSelf);
      const keys = new Set(others.map((person) => person.key));
      for (const [key, tile] of tiles)
        if (!keys.has(key)) {
          tile.remove();
          tiles.delete(key);
        }
      for (const person of others) {
        let tile = tiles.get(person.key);
        if (!tile) {
          tile = make('div', 'person');
          tile.append(make('span'));
          tiles.set(person.key, tile);
          list.append(tile);
        }
        show(tile, person.stream);
        const name = tile.querySelector('span');
        if (name && name.textContent !== person.name)
          name.textContent = person.name;
        tile.classList.toggle('speaking', person.isSpeaking);
      }
      list.hidden = !others.length;
    };
    let told = '';
    const tellMeet = () => {
      const stateOf = (names: string[]) => {
        const button = meetButton(names);
        return (
          button && { isOff: button.getAttribute('aria-pressed') === 'true' }
        );
      };
      const state: MeetState = {
        microphone: stateOf(buttons.microphone) ?? null,
        camera: stateOf(buttons.camera) ?? null,
        canChange: Boolean(meetButton([...buttons.share, ...buttons.stop])),
      };
      const text = JSON.stringify(state);
      if (text === told) return;
      told = text;
      tell.meet(state);
    };
    let height = 0;
    const draw = () => {
      if (opened.closed) return;
      const { people, speaker } = readTiles();
      tagText.textContent = speaker || words.now;
      if (speaker) setIcon(tag, 'speaks');
      else {
        tag.querySelector('svg')?.remove();
        tag.removeAttribute('data-icon');
      }
      main.dataset.size = SIZES[size];
      less.disabled = size === 0;
      more.disabled = size === 2;
      preview.hidden = size < 2;
      // What nobody sees is not decoded either.
      drawPeople(size > 0 ? people : []);
      microphone.draw();
      camera.draw();
      const hasSound = Boolean(sound?.isOn());
      hadSound ||= hasSound;
      mute.hidden = !hadSound;
      mute.classList.toggle('off', !hasSound);
      if (hasSound) setIcon(mute, 'sound');
      else setIcon(mute, 'sound', 'slash');
      setLabel(mute, hasSound ? words.soundOff : words.soundOn);
      tellMeet();
      const needed = Math.ceil(main.getBoundingClientRect().height);
      if (needed === height) return;
      height = needed;
      tell.height(needed);
    };
    // Meet's tiles change often; the window follows a few times a second.
    let waiting: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      waiting ??= setTimeout(() => {
        waiting = undefined;
        draw();
      }, 200);
    };
    const observer = new MutationObserver(soon);
    observer.observe(document.body, {
      attributeFilter: ['class', 'aria-label', 'aria-pressed', 'disabled'],
      childList: true,
      subtree: true,
    });
    // The style arrives a moment later, and `srcObject` changes unseen.
    const every = setInterval(soon, 1_000);
    draw();
    redraw = soon;
    closeWindow = () => {
      closeWindow = redraw = () => {};
      observer.disconnect();
      clearInterval(every);
      clearTimeout(waiting);
    };
    return true;
  };

  const cancelled = () =>
    new DOMException('screen_share_cancelled', 'AbortError');
  devices.getDisplayMedia = async function getDisplayMedia(
    this: MediaDevices,
    options?: DisplayMediaStreamOptions
  ): Promise<MediaStream> {
    const id = tell.ask();
    // As the browser says it. What is shared already goes on.
    if (!id) throw new DOMException('Permission denied', 'NotAllowedError');
    let stream: MediaStream;
    try {
      stream = await native.call(this, options);
    } catch (error) {
      const { name, message } = error as DOMException;
      const next = tell.failed(id, String(name), String(message));
      throw next === 'cancelled' ? cancelled() : error;
    }
    start = tell.started() ?? undefined;
    if (!start) {
      for (const track of stream.getTracks()) track.stop();
      tell.ended();
      throw cancelled();
    }
    now.sound = start.sound;
    now.motion = start.motion;
    if (start.offersSound) {
      sound = makeSound();
      for (const track of stream.getAudioTracks()) {
        stream.removeTrack(track);
        sound.take(track);
      }
      stream.addTrack(sound.track);
    }
    for (const track of stream.getTracks()) watch(track);
    const hints = stream.getVideoTracks().map(steerHint);
    if (start.sound && !sound?.isOn()) tell.sound(false);
    applyHint = () => {
      for (const apply of hints) apply();
    };
    timer = setInterval(check, 1_000);
    if (!openWindow(stream, start)) {
      for (const track of stream.getTracks()) track.stop();
      throw new DOMException('screen_share_window', 'NotReadableError');
    }
    return stream;
  };
}

if (location.protocol === 'https:') {
  const tell: Tell = {
    ask: () => Number(ipcRenderer.sendSync('share:ask')),
    started: () => ipcRenderer.sendSync('share:started') as ShareStart | null,
    failed: (id, name, message) =>
      String(ipcRenderer.sendSync('share:failed', id, name, message)),
    ended: () => ipcRenderer.send('share:ended'),
    height: (height) => ipcRenderer.send('share:height', height),
    hidden: (request) => ipcRenderer.send('share:hidden', request),
    sound: (isOn) => ipcRenderer.send('share:sound', isOn),
    pressSound: () => ipcRenderer.send('share:press-sound'),
    meet: (state) => ipcRenderer.send('share:meet', state),
    onStop: (stop) => void ipcRenderer.on('share:stop', () => stop()),
    onSwitch: (change) =>
      void ipcRenderer.on('share:switch', (_event, now) => change(now)),
    onPress: (press) =>
      void ipcRenderer.on('share:press', (_event, name) => press(name)),
    onAgain: (again) => void ipcRenderer.on('share:again', () => again()),
    onHide: (hide) =>
      void ipcRenderer.on('share:hide', (_event, request) => hide(request)),
    onShow: (show) => void ipcRenderer.on('share:show', () => show()),
  };
  contextBridge.executeInMainWorld({ func: watchShares, args: [tell] });
}
