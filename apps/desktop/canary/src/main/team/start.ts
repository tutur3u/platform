import { join } from 'node:path';
import { app } from 'electron';
import { accountPerson } from '../account-person.ts';
import { onPlaceNews } from '../app-place.ts';
import type { AppWindow } from '../app-window.ts';
import { KnownAnswer } from '../known-answer.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { OwnPages } from '../pages/own-pages.ts';
import { TEAM_HERE } from '../../shared/team/screens.ts';
import { deployments } from './deployments.ts';
import type { TeamScreen } from './screen.ts';
import { Team, teamTable } from './team.ts';

/** In the order of the menu. Each new one needs a security review. */
export const SCREENS: readonly TeamScreen[] = [deployments];

/**
 * Starts the screens for the team, for whoever is signed in on the website, and
 * gives their calls. There are none in an app without them.
 */
export function teamTables(
  env: () => {
    appWindow: AppWindow | null;
    pages: OwnPages | null | undefined;
    tellPages(): void;
  }
): OwnTable[] {
  if (!TEAM_HERE) return [];
  const apps = () => env().appWindow?.apps;
  const host = {
    isOffline: () => (apps()?.isOffline() ?? true) || apps()?.isHere() === true,
    changed: () => env().tellPages(),
    leave() {
      const { pages } = env();
      if (pages?.item === 'team') pages.go('/apps');
    },
    // The Apps page is in front, because the click came from there.
    open: (screen: string) => env().pages?.go(`/team/${screen}`),
  };
  const account = accountPerson(
    (person) => team.belongsTo(person),
    host.isOffline
  );
  const known = new KnownAnswer(
    join(app.getPath('userData'), 'team.json'),
    (saved) => (typeof saved === 'boolean' ? saved : null)
  );
  const team = new Team({ ...host, ...account, known }, SCREENS);
  onPlaceNews(() => team.placeChanged());
  return [teamTable(team)];
}
