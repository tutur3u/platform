// What the rows of Settings > Projects say. A project that is not deleted has
// its “Actions for <name>” button, and every one but the project in use has an
// “Open <name>” button.
import { RED, Stop } from '../desktop-canary/signed-use/words.mjs';
import { isGone } from '../desktop-canary-update/look.mjs';
import { MADE_UP, only } from './screen.mjs';

const must = (isDone, what) => {
  if (!isDone) throw new Stop(RED, what);
};
/** The list was read as a whole, as the button of the list is on it. */
const newProject = () =>
  only('newProject', { workspace: MADE_UP.workspace });

/** `name` is a project of the list, and not one that was deleted. */
export function assertThere(app, name) {
  must(
    app.shows(only('actionsFor', { name }), 10),
    `“${name}” has no row of its own`
  );
  must(
    isGone(app, newProject(), only('restoreOne', { name }), 3),
    `“${name}” is still under “Deleted projects”`
  );
}

/** `name` is in use and `other`, if there is one, is not. */
export function assertInUse(app, name, other) {
  assertThere(app, name);
  must(
    isGone(app, newProject(), only('openOne', { name }), 3),
    `“${name}” is not in use`
  );
  if (other)
    must(
      app.shows(only('openOne', { name: other }), 10),
      `“${other}” has no “Open” button, so it is in use too`
    );
}
