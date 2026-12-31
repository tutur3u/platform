import type { ApartApp } from '../apps/apart.ts';
import type { AppId } from '../apps/list.ts';
import { CHANNEL, type Channel, isPrivate } from '../news/entries.ts';

/**
 * `off`: a workspace opens the website, and the app has no calls at all.
 * `read`: it opens our page, and no route that writes is known in the app.
 * `save`: all of it.
 */
export type Mode = 'off' | 'read' | 'save';

/**
 * Every app that has something to show in a workspace. What isn't named is off.
 * To add one, add three lines: its adapter in src/main/places/apps/list.ts, its
 * page in pages/src/ui/places/pages.ts, and its mode here.
 *
 * Only an app whose page has a document of its own may be on. In a shared one,
 * the page of another app could read what this one shows of a workspace.
 */
const MODES = {
  tasks: 'read',
  contacts: 'read',
  cms: 'off',
  forms: 'off',
  notes: 'read',
  calendar: 'read',
} satisfies Partial<Record<ApartApp, Mode>> &
  Partial<Record<Exclude<AppId, ApartApp>, 'off'>>;

type Modes = Readonly<Record<string, Mode>>;
/**
 * Only the private versions open workspaces in the app. In every other one each
 * app is off, whatever its mode is.
 */
export const modesIn = (channel: Channel, all: Modes = MODES): Modes =>
  isPrivate(channel) ? all : {};
export const PLACE_MODES = modesIn(CHANNEL);

export const modeOf = (app: string, modes = PLACE_MODES): Mode =>
  (Object.hasOwn(modes, app) && modes[app]) || 'off';
