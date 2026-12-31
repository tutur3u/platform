import type { PageState } from '../main/this-mac/calls.ts';
import { USUAL_LOCAL } from '../shared/choices/calls.ts';
import { ask, type Page, read, type Screen, type View } from './api.ts';
import { Bin } from './bin.ts';
import { Calendar } from './calendar.ts';
import { type Language, writeTimes } from './dates.ts';
import { h } from './dom.ts';
import { Home } from './home.ts';
import { PageSide } from './side.ts';
import { Tasks } from './tasks.ts';
import { textFor } from './text.ts';
import { Undo } from './undo.ts';

const language: Language = document.documentElement.lang === 'vi' ? 'vi' : 'en';
const t = textFor(language);
const SCREENS = ['home', 'tasks', 'calendar'] as const;

const app = h('div', { class: 'app' });

const page: Page = {
  t,
  language,
  now: () => new Date(),
  choices: () => state.choices,
  go: (screen) => void go(screen),
  open: (kind, id) =>
    void (kind === 'task'
      ? toTasks(id)
      : go('calendar', () => calendar.open(id))),
  showList: (id) => void toTasks(id),
  newEvent: () => void go('calendar', () => calendar.addNew()),
  showTrash: () => void toBin(),
  side: (list) => {
    // Another screen may still get an answer after this one came.
    if (list.app === state.screen) side.show(list);
  },
};
const undo = new Undo(t);
const home = new Home(page, undo);
const tasks = new Tasks(page, undo);
const calendar = new Calendar(page, undo);
const views: Record<Screen, View> = { home, tasks, calendar };
/** Only the Calendar leads to it: what it deletes is in no other trash. */
const bin = new Bin(page, undo, 'calendar', () => void calendar.refresh());
let isBin = false;

let state: PageState = {
  ...{ screen: 'home', signedIn: false, note: null },
  choices: USUAL_LOCAL,
};
let shown: Screen | null = null;

/** Puts the screen on the page. What is open on the others stays there. */
async function draw(): Promise<void> {
  const { screen } = state;
  if (screen !== 'calendar') isBin = false;
  const view = isBin ? bin : views[screen];
  const parts = view.parts();
  if (shown !== screen || app.firstChild !== parts[0]) {
    undo.hide();
    app.replaceChildren(...parts);
    document.title = isBin ? t.trash : t[screen];
  }
  shown = screen;
  home.setState(state);
  await view.refresh();
}

/** The trash, in front of the Calendar, which stays as it is behind it. */
async function toBin(): Promise<void> {
  isBin = true;
  await draw();
}

/** Something of the Calendar itself is wanted now. */
async function leaveBin(): Promise<void> {
  if (!isBin) return;
  isBin = false;
  await draw();
}

/** Tasks has a page of its own. What is typed on Home is kept first. */
async function toTasks(entry?: string): Promise<void> {
  if (state.screen === 'home' && !(await home.settled())) return;
  void ask('show', { screen: 'tasks', ...(entry && { entry }) });
}

async function go(screen: Screen, after?: () => unknown): Promise<void> {
  if (screen === 'tasks') return toTasks();
  if (screen === state.screen) {
    await leaveBin();
    await after?.();
    return;
  }
  if (state.screen === 'home' && !(await home.settled())) return;
  state = { ...state, screen };
  void ask('show', { screen });
  await draw();
  await after?.();
}

async function changed(): Promise<void> {
  // The sidebar can request a screen while this document is saving.
  if (state.screen === 'home' && !(await home.settled())) return;
  const { hit, ...now } = await read<PageState>('state', {}, state);
  state = now;
  if (hit) isBin = false;
  writeTimes(now.choices['calendar.hours'], language);
  await draw();
  if (hit?.kind === 'list') await tasks.show(hit.id);
  else if (hit?.kind === 'task') await tasks.open(hit.id);
  else if (hit) await calendar.open(hit.id);
}

const side = new PageSide(
  window.mac.side,
  () => void views[state.screen].refresh(),
  (event) => void leaveBin().then(() => views[state.screen].done?.(event))
);

document.body.append(app);
window.mac.onChange(() => void changed());
window.mac.onSave(async (updating) => {
  // Inactive screens keep their drafts outside the document.
  if (updating) return SCREENS.every((one) => views[one].canUpdate());
  const all = await Promise.all(SCREENS.map((one) => views[one].save()));
  return all.every(Boolean);
});
// The day may change, and something may become late, while nobody touches it.
setInterval(() => {
  if (document.visibilityState !== 'visible' || !shown) return;
  if (isBin) void bin.refresh();
  if (shown === 'calendar') calendar.tick();
  else void views[shown].refresh();
}, 60_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void changed();
});
void changed();
