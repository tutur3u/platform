import type { BaseWindow } from 'electron';
import type { Language } from '../../page/dates.ts';
import type { OwnPages } from '../pages/own-pages.ts';
import type { SideLists } from '../side/lists.ts';
import type { PageState } from './calls.ts';
import type { FirstStart } from './first-start.ts';
import type { Notes } from './notes.ts';
import type { ThisMac } from './this-mac.ts';

export type Action = (index: number, on: readonly string[]) => unknown;
/** A page of the app itself, and what its buttons do. */
export type Shown = { body: string; actions: Record<string, Action> };

export type DeskOptions = {
  mac: ThisMac;
  notes: Notes;
  firstStart: FirstStart;
  /** The apps' own pages show this planner too. Null in an app without them. */
  pages: Pick<OwnPages, 'save' | 'renew'> | null;
  /** Where Tasks and Calendar show their lists. */
  side?: SideLists | undefined;
  language: Language;
  colour: string;
  window: BaseWindow;
  isSignedIn(): boolean;
  /** Another page shows Home, or could not. Without it, this one does. */
  home?(): Pick<PageState, 'home'>;
  /** Only ever after a click. Without an address: to the start page. */
  signIn(address?: string): void;
  /** The page of Tasks: an entry in it, its trash, or as it was left. */
  openTasks(entry?: string): void;
  /** Null when there is no Lumen page, even if its service is running. */
  openLumen: (() => void) | null;
  /** Another screen shows, so the bar marks another item. */
  changed(): void;
};
