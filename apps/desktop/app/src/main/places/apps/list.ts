import { modeOf, PLACE_MODES } from '../../../shared/places/modes.ts';
import type { PlaceApp } from '../app.ts';
import { forms } from './forms.ts';
import { cms } from './cms.ts';
import { contacts } from './contacts.ts';
import { tasks } from './tasks.ts';
import { workspaceNotes } from './notes.ts';
import { workspaceCalendar } from './calendar.ts';

/** Every adapter, one line for each. Whether it is used says its mode. */
export const PLACE_APPS: readonly PlaceApp[] = [
  tasks,
  contacts,
  cms,
  forms,
  workspaceNotes,
  workspaceCalendar,
];

/** What of it is there. What is left out can't be asked for by anybody. */
export const inMode = (all: typeof PLACE_APPS, modes = PLACE_MODES) =>
  all
    .filter(({ app }) => modeOf(app, modes) !== 'off')
    .map((app) => (modeOf(app.app, modes) === 'save' ? app : onlyReads(app)));

function onlyReads(app: PlaceApp): PlaceApp {
  const routes = Object.entries(app.routes).filter(
    ([, { method }]) => method === 'GET'
  );
  const kinds = Object.entries(app.kinds).map(([name, { load, notices }]) => [
    name,
    { load, notices },
  ]);
  return {
    ...app,
    routes: Object.fromEntries(routes),
    kinds: Object.fromEntries(kinds),
  };
}
