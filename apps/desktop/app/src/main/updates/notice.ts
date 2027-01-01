import type { NoticeAct } from '../../shared/update-notice.ts';
import type { AppWindow } from '../app-window.ts';
import type { Word } from '../news/updated.ts';
import type { UpdateControl } from './control.ts';
import type { LaterFile } from './later-file.ts';
import { noticeOf, updatedNotice } from './notice-state.ts';
import type { NoticeView } from './notice-view.ts';

/** More often than this nobody can read the progress. */
const DRAW_MS = 250;

type Host = {
  control: UpdateControl;
  later: LaterFile;
  isVi(): boolean;
  /** Opens what is new in this version. */
  openNews?(): void;
  window(): AppWindow | null;
  view(
    window: AppWindow,
    does: (act: NoticeAct) => void,
    shown: () => void
  ): NoticeView;
};

export type UpdateNotice = {
  /** Anything it shows is another one, or the window is. */
  draw(): void;
  /** Only the progress moved on. */
  moved(): void;
  /** Whether there is a version to tell of, also one that was put away. */
  readonly hasNews: boolean;
  /** Brings it back, with the keyboard in it. */
  show(): void;
  /**
   * The app has just become this version. Null if there is no window, or a newer
   * version is being told of. It belongs to this one window. `moved` runs when
   * it shows, and when the person has answered it.
   */
  tellUpdated(version: string, moved: () => void): Word | null;
  /** Somebody has seen what is new, so the word about it goes. */
  toldUpdated(): void;
};

/** One notice for each new version, through all its steps, and one after it. */
export function createNotice({
  control,
  later,
  isVi,
  openNews = () => {},
  window,
  view: createView,
}: Host): UpdateNotice {
  let view: NoticeView | null = null;
  let timer: NodeJS.Timeout | null = null;
  let hasStayed = false;
  let updated: {
    version: string;
    window: AppWindow;
    isAnswered: boolean;
    moved(): void;
  } | null = null;

  const stateNow = () => {
    const { update, canAccept = false } = control.read();
    if (update?.is !== 'ready') hasStayed = false;
    const state = noticeOf(update, isVi(), { canAccept, hasStayed });
    return { state, version: update?.available ?? null };
  };
  const drop = () => {
    view?.close();
    view = null;
  };
  const draw = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const { state, version } = stateNow();
    const current = window();
    // A word whose view is gone is told again by whoever follows it.
    if (view?.isClosed) updated = null;
    if (view?.isClosed || (view && view.window !== current)) drop();
    const isNext = !!state && !!version && !later.has(version);
    // The next version counts more than the one that is here.
    if (isNext || updated?.window !== current) updated = null;
    const shown =
      updated && !isNext ? updatedNotice(updated.version, isVi()) : state;
    if (!shown || !(isNext || updated) || !current?.notices) return drop();
    view ??= createView(current, act, () => updated?.moved());
    view.show(shown);
  };
  const install = async () => {
    hasStayed = false;
    draw();
    // A restart that does not go ahead leaves everything as it is.
    const isGoing = await control.install().catch(() => false);
    hasStayed = !isGoing;
    draw();
  };
  const toldUpdated = () => {
    if (!updated) return;
    const { moved } = updated;
    updated.isAnswered = true;
    updated = null;
    moved();
    draw();
  };
  const act = (what: NoticeAct) => {
    if (updated) {
      toldUpdated();
      if (what === 'news') openNews();
      return;
    }
    const { version } = stateNow();
    if (!version) return;
    if (what === 'accept') control.accept(version);
    else if (what === 'retry') control.retry();
    else if (what === 'install') void install();
    else {
      later.put(version);
      draw();
    }
  };
  return {
    draw,
    moved() {
      timer ??= setTimeout(draw, DRAW_MS);
    },
    get hasNews() {
      return stateNow().state !== null;
    },
    show() {
      later.put(null);
      draw();
      view?.focus();
    },
    tellUpdated(next, moved) {
      const current = window();
      const { state, version } = stateNow();
      if (!current?.notices || (state && version && !later.has(version)))
        return null;
      if (view?.isClosed) drop();
      const one = { version: next, window: current, isAnswered: false, moved };
      updated = one;
      draw();
      return {
        get is() {
          if (one.isAnswered) return 'answered';
          if (updated !== one || !view || view.isClosed) return 'gone';
          return view.isShown ? 'shown' : 'coming';
        },
      };
    },
    toldUpdated,
  };
}
