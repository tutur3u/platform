import css from '../../../../../assets/this-mac/this-mac.css' with { type: 'text' };
import more from '../../../../../assets/this-mac/more.css' with { type: 'text' };
import { Calendar, type CalendarReader } from '../../../../../src/page/calendar';
import { writeTimes, type Language } from '../../../../../src/page/dates';
import { iconShapes } from '../../../../../src/page/icons';
import { textFor } from '../../../../../src/page/text';
import { Undo } from '../../../../../src/page/undo';
import { gridStyles } from '../../../../../src/shared/calendar-grid';
import type { LocalChoices } from '../../../../../src/shared/choices/calls';
import type { SideList } from '../../../../../src/shared/side/list';

/** Keep the planner's document-wide styles inside its own view. */
export function mountPlanner(
  host: HTMLElement,
  language: Language,
  choices: LocalChoices,
  reader: CalendarReader,
  side: (list: SideList) => void
) {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  const styles = css.slice(css.indexOf(':root'))
    .replaceAll(':root', ':host')
    .replaceAll('body {', '.app {')
    .replace('color-scheme: light dark;', 'color-scheme: inherit;');
  sheet.replaceSync(styles + more + gridStyles());
  root.adoptedStyleSheets = [sheet];
  const icons = new DOMParser().parseFromString(iconShapes(), 'text/html');
  const app = document.createElement('div');
  app.className = 'app';
  root.replaceChildren(...icons.body.children, app);
  const t = textFor(language);
  writeTimes(choices['calendar.hours'], language);
  const unused = () => {};
  const planner = new Calendar({
    t, language, choices: () => choices, now: () => new Date(), side,
    go: unused, open: unused, showList: unused, newEvent: unused, showTrash: unused,
  }, new Undo(t), reader);
  app.replaceChildren(...planner.parts());
  return planner;
}
