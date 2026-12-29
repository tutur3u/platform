import type { NoticeAct } from '../../shared/update-notice.ts';
import type { AppWindow } from '../app-window.ts';
import type { UpdateControl } from './control.ts';
import type { LaterFile } from './later-file.ts';
import { noticeOf } from './notice-state.ts';
import type { NoticeView } from './notice-view.ts';

/** More often than this nobody can read the progress. */
const DRAW_MS = 250;

type Host = {
  control: UpdateControl;
  later: LaterFile;
  isVi(): boolean;
  window(): AppWindow | null;
  view(window: AppWindow, does: (act: NoticeAct) => void): NoticeView;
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
};

/** One notice for each new version, through all its steps. */
export function createNotice({
  control,
  later,
  isVi,
  window,
  view: createView,
}: Host): UpdateNotice {
  let view: NoticeView | null = null;
  let timer: NodeJS.Timeout | null = null;
  let hasStayed = false;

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
    if (view?.isClosed || (view && view.window !== current)) drop();
    if (!state || !version || !current?.notices || later.has(version))
      return drop();
    view ??= createView(current, act);
    view.show(state);
  };
  const install = async () => {
    hasStayed = false;
    draw();
    // A restart that does not go ahead leaves everything as it is.
    const isGoing = await control.install().catch(() => false);
    hasStayed = !isGoing;
    draw();
  };
  const act = (what: NoticeAct) => {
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
  };
}
