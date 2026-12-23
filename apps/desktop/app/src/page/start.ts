import type { PageState } from '../main/this-mac/calls.ts';
import { ask, type Page, read, type Screen, type View } from './api.ts';
import { Calendar } from './calendar.ts';
import type { Language } from './dates.ts';
import { h, icon } from './dom.ts';
import { Home } from './home.ts';
import { Tasks } from './tasks.ts';
import { textFor } from './text.ts';
import { Undo } from './undo.ts';

const language: Language = document.documentElement.lang === 'vi' ? 'vi' : 'en';
const t = textFor(language);
const SCREENS = ['home', 'tasks', 'calendar'] as const;

const app = h('div', { class: 'app' });
/** Only for someone signed in; otherwise the bar of the app has these three. */
const row = h('div', { class: 'own-row', hidden: true });
const top = h('header', { class: 'top' });

const page: Page = {
  t,
  language,
  now: () => new Date(),
  go: (screen) => void go(screen),
  open: (kind, id) =>
    void go(kind === 'task' ? 'tasks' : 'calendar').then(() =>
      kind === 'task' ? tasks.open(id) : calendar.open(id)
    ),
  newEvent: () => void go('calendar').then(() => calendar.addNew()),
  showTrash: () => void go('tasks').then(() => tasks.show('trash')),
};
const undo = new Undo(t);
const home = new Home(page, undo);
const tasks = new Tasks(page, undo);
const calendar = new Calendar(page, undo, row);
const views: Record<Screen, View> = { home, tasks, calendar };

let state: PageState = { screen: 'home', signedIn: false, note: null };
let shown: Screen | null = null;

function drawRow(): void {
  row.hidden = !state.signedIn;
  row.replaceChildren(
    h('span', { class: 'place' }, icon('mac'), t.thisMac),
    h(
      'nav',
      { class: 'choice', 'aria-label': t.thisMac },
      ...SCREENS.map((screen) =>
        h(
          'button',
          {
            type: 'button',
            'aria-current': screen === state.screen && 'page',
            click: () => void go(screen),
          },
          t[screen]
        )
      )
    )
  );
}

/** Puts the screen on the page. What is open on the others stays there. */
async function draw(): Promise<void> {
  const { screen, signedIn } = state;
  drawRow();
  // The calendar has a row of its own, and the others need one only for this.
  if (screen === 'calendar') calendar.parts()[0]?.prepend(row);
  else top.replaceChildren(row);
  const parts = views[screen].parts();
  if (signedIn && screen !== 'calendar') parts.unshift(top);
  if (shown !== screen || app.firstChild !== parts[0]) {
    if (shown !== screen) undo.hide();
    app.replaceChildren(...parts);
    document.title = t[screen];
  }
  shown = screen;
  home.setState(state);
  await views[screen].refresh();
}

async function go(screen: Screen): Promise<void> {
  if (screen === state.screen) return;
  state = { ...state, screen };
  void ask('show', { screen });
  await draw();
}

async function changed(): Promise<void> {
  state = await read('state', {}, state);
  await draw();
}

document.body.append(app);
window.mac.onChange(() => void changed());
window.mac.onSave(async () => {
  const all = await Promise.all(SCREENS.map((one) => views[one].save()));
  return all.every(Boolean);
});
// The day may change, and something may become late, while nobody touches it.
setInterval(() => {
  if (document.visibilityState !== 'visible' || !shown) return;
  if (shown === 'calendar') calendar.tick();
  else void views[shown].refresh();
}, 60_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void changed();
});
void changed();
