import {
  BaseWindow,
  type DisplayMediaRequestHandlerHandlerRequest as DisplayRequest,
  type Streams,
  systemPreferences,
  type WebContents,
} from 'electron';
import type {
  MeetState,
  ShareAct,
  ShareStart,
} from '../../shared/share-panel.ts';
import { isLocked, onLockNews, whileOpen } from '../lock/state.ts';
import type { Foreground } from '../session.ts';
import type { Strings } from '../strings.ts';
import { OPEN_MS, openSharePanel } from './panel.ts';
import {
  MEET_BUTTONS,
  mayShareScreen,
  meetState,
  type ShareChoice,
} from './rules.ts';
import { openShareToolbar, type ShareToolbar } from './toolbar.ts';
import { ShareWindow } from './window.ts';

/** Longer than Chromium waits, so the page has said by then what came of it. */
const SILENCE_MS = 15_000;
/** A page that has not stopped by then is closed. */
const STOP_MS = 1_500;
/** The page goes on with a new choice, or with the sound, this soon. */
const NEXT_MS = 10_000;
/** The toolbar says that the panel is on its way, unless it is there by then. */
const OPENING_MS = 500;
/** A page that has not hidden its picture by then gets no panel. */
const HIDE_MS = 1_000;
/** The panel has left the screen, and every picture with it, this long after. */
const SHOW_MS = 300;
/**
 * The sound of the Mac without that of this app, so nobody in the call hears
 * themselves. Chromium knows it by this name; Electron's types leave it out.
 */
const SOUND = 'loopbackWithoutChrome' as 'loopback';

type Share = {
  /** What the page's preload calls this request by. Never 0. */
  readonly id: number;
  readonly contents: WebContents;
  /**
   * `asked`: the page called `getDisplayMedia`. `allowed`: Electron may go on.
   * `choosing`: it did, by the new way. `live`: the page has the stream.
   */
  step: 'asked' | 'allowed' | 'choosing' | 'live';
  choice: ShareChoice | null;
  /**
   * Electron has the source, so the page may be recording. From then on the
   * share is only forgotten once the page has said that nothing runs, or is
   * gone.
   */
  isGiven: boolean;
  /** It ended before the page had the stream, which it must stop at once. */
  isOver: boolean;
  /** The person has chosen sound in this share, in a window of the app. */
  hadSound: boolean;
  /**
   * The sound comes later in the same share, by a capture of its own that the
   * app itself has asked the page for: `wanted`, `allowed`, then `taken`.
   */
  adding: 'wanted' | 'allowed' | 'taken' | null;
  addTimer: NodeJS.Timeout | null;
  /** The page asked for sound when it began, so it can take some. */
  offersSound: boolean;
  meet: MeetState;
  timer: NodeJS.Timeout | null;
  window: ShareWindow | null;
  toolbar: ShareToolbar | null;
  /** The panel is open for something else to share. */
  isChanging: boolean;
  /** The person could choose nothing, because the panel did not open. */
  hadNoPanel: boolean;
  /** Called once the page says that the others see nothing any more. */
  hidden: ((request: unknown) => void) | null;
  /** Closes the panel, if it is open. */
  readonly panel: AbortController;
  forget(): void;
};

const streamsOf = ({ id }: ShareChoice, withSound: boolean): Streams => ({
  video: { id, name: '' },
  ...(withSound && { audio: SOUND }),
});

type Next = {
  readonly contents: WebContents;
  readonly choice: ShareChoice;
  readonly until: number;
  forget(): void;
};

/** What the page does after a capture that did not start. */
export type AfterFailure = 'cancelled' | 'failed';

/**
 * Screen sharing for the Meet page. Electron 45 reports `getDisplayMedia` and
 * the old capture of `getUserMedia` as the same permission with the same
 * details, and the old one records without a picker. Two things tell them
 * apart: the page's preload announces each `getDisplayMedia`, and Electron runs
 * the display-media handler before `callback(true)` returns, only for that way.
 *
 * What may be captured is decided here alone. That a capture has ended only the
 * page can say, and its preload does. A page that is silent loses its process.
 * Meet's own scripts run beside the preload, so this holds against other pages,
 * frames and mistakes, not against a Meet page that works around the preload.
 */
export class ScreenShare {
  readonly #text: Strings;
  readonly #foreground: Foreground;
  readonly #offersSound: boolean;
  #share: Share | null = null;
  /** What a page that shares already shall share next. */
  #next: Next | null = null;
  #lastId = 0;

  constructor(text: Strings, foreground: Foreground, offersSound: boolean) {
    this.#text = text;
    this.#offersSound = offersSound;
    this.#foreground = foreground;
    onLockNews(() => {
      if (!isLocked()) return;
      // It must not stay over a locked app while the page stops.
      this.#setNext(null);
      this.#share?.window?.close();
      this.#share?.toolbar?.close();
      this.stop();
    });
  }

  #may(
    contents: WebContents,
    requestingUrl: string,
    isMainFrame: boolean,
    /** Chosen over another app, so the page need not be in front. */
    isChosen = false
  ) {
    return (
      !contents.isDestroyed() &&
      mayShareScreen({
        pageUrl: contents.getURL(),
        requestingUrl,
        isMainFrame,
        isLocked: isLocked(),
        isInFront: isChosen || this.#foreground.isWanted(contents),
      })
    );
  }

  /**
   * The page is about to call `getDisplayMedia`. 0: it must not, and what is
   * shared or chosen already goes on.
   */
  ask(contents: WebContents): number {
    const choice = this.#takeNext(contents);
    const before = this.#share;
    if (before && (before.step !== 'asked' || before.contents === contents))
      return 0;
    if (!this.#may(contents, contents.getURL(), true, choice !== null))
      return 0;
    this.#drop();
    const gone = () => {
      if (this.#share === share) this.#drop();
    };
    // A download begins like a navigation, and the page stays as it is.
    const left = (event: { isMainFrame: boolean; isSameDocument: boolean }) => {
      if (event.isMainFrame && !event.isSameDocument && !share.isGiven) gone();
    };
    contents.on('did-start-navigation', left);
    contents.on('did-navigate', gone);
    contents.on('render-process-gone', gone);
    contents.on('destroyed', gone);
    this.#lastId += 1;
    const share: Share = {
      id: this.#lastId,
      contents,
      step: 'asked',
      choice,
      isGiven: false,
      isOver: false,
      hadSound: false,
      adding: null,
      addTimer: null,
      offersSound: false,
      meet: meetState(null),
      timer: null,
      window: null,
      toolbar: null,
      isChanging: false,
      hadNoPanel: false,
      hidden: null,
      panel: new AbortController(),
      forget() {
        contents.removeListener('did-start-navigation', left);
        contents.removeListener('did-navigate', gone);
        contents.removeListener('render-process-gone', gone);
        contents.removeListener('destroyed', gone);
      },
    };
    this.#share = share;
    return share.id;
  }

  /** It is for the document that is there now, and for no later one. */
  #setNext(next: Omit<Next, 'forget'> | null): void {
    this.#next?.forget();
    this.#next = null;
    if (!next) return;
    const { contents } = next;
    const clear = () => this.#setNext(null);
    contents.on('did-navigate', clear);
    contents.on('render-process-gone', clear);
    this.#next = {
      ...next,
      forget() {
        contents.removeListener('did-navigate', clear);
        contents.removeListener('render-process-gone', clear);
      },
    };
  }

  #takeNext(contents: WebContents): ShareChoice | null {
    const next = this.#next;
    if (next?.contents !== contents) return null;
    this.#setNext(null);
    return Date.now() < next.until ? next.choice : null;
  }

  /** Answers the permission `display-capture`, which either way asks for. */
  permit(
    contents: WebContents,
    details: { requestingUrl: string; isMainFrame: boolean },
    callback: (allowed: boolean) => void
  ): void {
    const share = this.#share;
    const adds =
      share?.step === 'live' &&
      share.adding === 'wanted' &&
      share.choice?.sound === true;
    if (
      share?.contents !== contents ||
      (share.step !== 'asked' && !adds) ||
      !this.#may(
        contents,
        details.requestingUrl,
        details.isMainFrame,
        share.choice !== null
      )
    )
      return callback(false);
    if (adds) share.adding = 'allowed';
    else share.step = 'allowed';
    callback(true);
    if (!this.#is(share, 'allowed') && share.adding !== 'allowed') return;
    // The old way is on. Nothing has been recorded yet, and nothing will be.
    console.error('[screen] A page asked for a capture without a picker');
    this.#drop();
    contents.forcefullyCrashRenderer();
  }

  #is(share: Share, step: Share['step']): boolean {
    return this.#share === share && share.step === step;
  }

  /** Runs only for `getDisplayMedia`, before `callback(true)` has returned. */
  async choose(
    request: Pick<DisplayRequest, 'frame' | 'userGesture' | 'audioRequested'>,
    callback: (streams: Streams | null) => void
  ): Promise<void> {
    const share = this.#share;
    const answer = (streams: Streams | null) => {
      try {
        callback(streams);
      } catch {
        // The frame has gone, and its request with it.
      }
    };
    if (share?.step === 'live' && share.adding === 'allowed') {
      share.adding = 'taken';
      const isPage = request.frame === share.contents.mainFrame;
      return answer(
        isPage && share.choice ? streamsOf(share.choice, true) : null
      );
    }
    if (share?.step !== 'allowed') return answer(null);
    share.step = 'choosing';
    const { contents } = share;
    if (
      !request.frame ||
      request.frame !== contents.mainFrame ||
      (!share.choice && !request.userGesture)
    ) {
      share.choice = null;
      return answer(null);
    }
    share.offersSound = request.audioRequested && this.#offersSound;
    if (!share.choice) {
      const parent = BaseWindow.getFocusedWindow();
      const choice = parent && (await this.#askForChoice(parent, share));
      share.hadNoPanel = choice === 'failed';
      if (
        !choice ||
        choice === 'failed' ||
        !this.#is(share, 'choosing') ||
        !this.#may(contents, contents.getURL(), true)
      )
        return answer(null);
      share.choice = choice;
    }
    share.timer = setTimeout(() => {
      if (this.#is(share, 'choosing')) this.#close(share);
    }, SILENCE_MS);
    share.isGiven = true;
    // Never the sound with it: macOS may ask the person about that first, and a
    // page that waits for the answer would look like one that is silent.
    answer(streamsOf(share.choice, false));
  }

  /** Null: the person does not want to share after all. */
  #askForChoice(
    parent: BaseWindow | null,
    { offersSound, choice, panel }: Share,
    mayShow?: () => Promise<boolean>
  ): Promise<ShareChoice | null | 'failed'> {
    return whileOpen<ShareChoice | null | 'failed'>(
      (locked) =>
        openSharePanel(
          parent,
          this.#text,
          offersSound,
          { sound: choice?.sound === true, motion: choice?.motion === true },
          AbortSignal.any([locked, panel.signal]),
          mayShow
        ),
      null
    );
  }

  /** The page has the stream. Null: it must stop it at once. */
  started(contents: WebContents): ShareStart | null {
    const share = this.#share;
    if (
      share?.contents !== contents ||
      share.step !== 'choosing' ||
      !share.isGiven ||
      !share.choice
    )
      return null;
    if (share.timer) clearTimeout(share.timer);
    share.timer = null;
    if (share.isOver || isLocked()) {
      share.isOver = true;
      share.timer = setTimeout(() => this.#close(share), STOP_MS);
      return null;
    }
    share.step = 'live';
    // Meet stops the videos of the others in a page that is out of sight, and
    // while sharing the person mostly looks at another app.
    contents.setBackgroundThrottling(false);
    const text = this.#text;
    const { offersSound } = share;
    if (!offersSound) share.choice.sound = false;
    share.hadSound = share.choice.sound;
    if (share.choice.sound) this.#awaitSound(share);
    share.window = new ShareWindow(contents, text, () => this.stop());
    share.toolbar = openShareToolbar(text, this.#stateOf(share), (act) => {
      if (this.#is(share, 'live')) this.#press(share, act);
    });
    return {
      offersSound,
      sound: share.choice.sound,
      motion: share.choice.motion,
      words: {
        now: text.shareNow,
        stop: text.shareStop,
        you: text.shareYou,
        preview: text.sharePreview,
        larger: text.shareLarger,
        smaller: text.shareSmaller,
        soundOn: text.shareSoundOn,
        soundOff: text.shareSoundOff,
      },
      buttons: MEET_BUTTONS,
    };
  }

  /** A request came to nothing. Another one, or a share, is not its matter. */
  failed(
    contents: WebContents,
    id: unknown,
    name: string,
    message: string
  ): AfterFailure {
    const share = this.#share;
    if (share?.contents !== contents || share.id !== id) return 'failed';
    if (share.step === 'live') return 'failed';
    const { choice, hadNoPanel, step } = share;
    this.#drop();
    // The panel has said already what was missing, if anything was.
    if (step === 'choosing' && !choice && !hadNoPanel) return 'cancelled';
    const access = systemPreferences.getMediaAccessStatus('screen');
    console.info('[screen] The capture did not start:', name, message, access);
    return 'failed';
  }

  /** The page says how much room its floating window needs. */
  fit(contents: WebContents, height: unknown): void {
    if (this.#share?.contents === contents) this.#share.window?.fit(height);
  }

  #stateOf(share: Share) {
    const { choice, meet, offersSound } = share;
    return {
      ...meet,
      offersSound,
      sound: choice?.sound === true,
      motion: choice?.motion === true,
    };
  }

  /** The person pressed a button of the toolbar, which no page can do. */
  #press(share: Share, act: ShareAct): void {
    const { choice, contents } = share;
    if (!choice || isLocked()) return;
    if (act === 'stop') return this.stop();
    if (act === 'microphone' || act === 'camera')
      return contents.send('share:press', act);
    if (act === 'change') return void this.#change(share);
    if (act === 'sound') {
      share.hadSound = true;
      return this.#switchSound(share);
    }
    choice.motion = !choice.motion;
    this.#tell(share);
  }

  /** The page and the toolbar follow what is on. */
  #tell(share: Share): void {
    const { sound, motion } = this.#stateOf(share);
    share.contents.send('share:switch', { sound, motion });
    share.toolbar?.draw(this.#stateOf(share));
  }

  #switchSound(share: Share): void {
    if (!share.choice || !share.offersSound) return;
    // What the person wants counts at once. Off also holds for a capture that
    // is still on its way: it is refused, or the page stops it as it comes.
    share.choice.sound = !share.choice.sound;
    if (share.choice.sound && !share.adding) this.#awaitSound(share);
    this.#tell(share);
  }

  /** The page may take the sound now. Without it the picture goes on. */
  #awaitSound(share: Share): void {
    share.adding = 'wanted';
    share.addTimer = setTimeout(() => this.#added(share, false), NEXT_MS);
  }

  #added(share: Share, isOn: boolean): void {
    if (share.addTimer) clearTimeout(share.addTimer);
    share.addTimer = null;
    const isTaken = share.adding === 'taken';
    share.adding = null;
    if (!share.choice || !this.#is(share, 'live')) return;
    share.choice.sound &&= isOn && isTaken;
    this.#tell(share);
  }

  /** Whether the page has the sound that the app told it to take. */
  sound(contents: WebContents, isOn: unknown): void {
    const share = this.#share;
    if (share?.contents !== contents || share.step !== 'live') return;
    if (share.adding) return this.#added(share, isOn === true);
    // It ended by itself. The page can't say that more has begun.
    if (isOn === true || !share.choice?.sound) return;
    share.choice.sound = false;
    this.#tell(share);
  }

  /** The sound button of the small window, which the page draws. */
  pressSound(contents: WebContents): void {
    const share = this.#share;
    if (share?.contents !== contents || share.step !== 'live') return;
    // The page can turn it off by itself. On again it goes only after a real
    // press, and where the person has chosen sound in the app's own windows.
    if (share.choice?.sound || (share.hadSound && share.window?.wasPressed()))
      this.#switchSound(share);
  }

  /** What Meet's own buttons say, for those of the toolbar. */
  meet(contents: WebContents, value: unknown): void {
    const share = this.#share;
    if (share?.contents !== contents || share.step !== 'live') return;
    share.meet = meetState(value);
    share.toolbar?.draw(this.#stateOf(share));
  }

  /** It is on, and nobody has asked it to stop. */
  #goesOn(share: Share): boolean {
    return this.#is(share, 'live') && !share.timer;
  }

  /**
   * Asks the page to send black pictures. False: it has not said that it does.
   * macOS may show the app's own windows in a capture of a whole screen, and
   * the panel has pictures of windows that nobody has chosen.
   */
  #hide(share: Share): Promise<boolean> {
    this.#lastId += 1;
    const request = this.#lastId;
    return new Promise((resolve) => {
      const answer = (isHidden: boolean) => {
        clearTimeout(timer);
        share.hidden = null;
        resolve(isHidden);
      };
      const timer = setTimeout(() => answer(false), HIDE_MS);
      share.hidden = (given) => {
        if (given === request) answer(true);
      };
      share.contents.send('share:hide', request);
    });
  }

  /** The page sends black pictures now. */
  hidden(contents: WebContents, request: unknown): void {
    if (this.#share?.contents === contents) this.#share.hidden?.(request);
  }

  /**
   * The others see what is shared until something else is chosen. Of a shared
   * screen they see nothing while the panel is on it, and no sooner: its page can
   * take long to start.
   */
  async #change(share: Share): Promise<void> {
    if (share.isChanging || !this.#goesOn(share)) return;
    share.isChanging = true;
    const isScreen = share.choice?.id.startsWith('screen:') === true;
    let hides = false;
    const opening = setTimeout(
      () => share.toolbar?.say(this.#text.shareOpening, OPEN_MS),
      OPENING_MS
    );
    const answer = await this.#askForChoice(null, share, async () => {
      if (!this.#goesOn(share)) return false;
      hides = isScreen;
      if (hides && !(await this.#hide(share))) return false;
      clearTimeout(opening);
      share.toolbar?.say('');
      return this.#goesOn(share);
    });
    clearTimeout(opening);
    const choice = answer === 'failed' ? null : answer;
    if (!choice && hides) {
      await new Promise((resolve) => setTimeout(resolve, SHOW_MS));
      if (this.#goesOn(share)) share.contents.send('share:show');
    }
    share.isChanging = false;
    if (!this.#goesOn(share)) return;
    if (answer === 'failed') share.toolbar?.say(this.#text.shareNotChanged);
    if (!choice) return;
    const { contents } = share;
    this.#setNext({ contents, choice, until: Date.now() + NEXT_MS });
    contents.send('share:again');
  }

  /** The page has stopped every track. */
  ended(contents: WebContents): void {
    const share = this.#share;
    if (share?.contents !== contents) return;
    if (share.step === 'live' || share.isOver) this.#drop();
  }

  stop(): void {
    const share = this.#share;
    this.#setNext(null);
    if (!share) return;
    if (!share.isGiven) return this.#drop();
    // The page hears of it when it reports what the panel gave, and if it does
    // not report, the timer of that is running.
    if (share.step !== 'live') {
      share.isOver = true;
      return;
    }
    if (share.timer) return;
    share.contents.send('share:stop');
    share.timer = setTimeout(() => this.#close(share), STOP_MS);
  }

  /** A page that does not answer loses its process, and the capture with it. */
  #close(share: Share): void {
    if (this.#share !== share) return;
    this.#drop();
    if (!share.contents.isDestroyed()) share.contents.forcefullyCrashRenderer();
  }

  #drop(): void {
    const share = this.#share;
    if (!share) return;
    this.#share = null;
    if (share.timer) clearTimeout(share.timer);
    if (share.addTimer) clearTimeout(share.addTimer);
    share.forget();
    share.panel.abort();
    share.window?.close();
    share.toolbar?.close();
    if (share.step === 'live' && !share.contents.isDestroyed())
      share.contents.setBackgroundThrottling(true);
  }
}
