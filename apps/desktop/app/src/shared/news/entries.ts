import type { AppId } from '../apps/list.ts';
import { BUILT } from './built.ts';
import { CHANGES } from './changes.ts';

/** Which of our apps this is. `scripts/desktop-canary/make.mjs` changes it. */
export type Channel = 'stable' | 'nightly' | 'canary' | 'dev';
export const CHANNEL: Channel = 'nightly';
/**
 * Tuturuuu (Canary) and Tuturuuu (Dev) go to people whom we know. They have
 * some things that Nightly and the public version wait for, and each of those
 * moves on by a change of its own.
 */
export const isPrivate = (channel: Channel): boolean =>
  channel === 'canary' || channel === 'dev';

export type Text = { en: string; vi: string };
/** What the change is about. The second one is the app as a whole. */
export type About = AppId | 'tuturuuu';
export const KINDS = ['new', 'better', 'fixed'] as const;
export type Kind = (typeof KINDS)[number];

/** A screenshot with made-up content. */
export interface Picture {
  /** Its name in the folder `/news` of the pages. */
  file: string;
  dark: boolean;
  language: keyof Text;
  width: number;
  height: number;
}

/** One thing that a person can see is different. */
export interface Change {
  /** Never another one later: a build is remembered by it. */
  id: string;
  about: About;
  kind: Kind;
  /** The apps that have it. Without this line all of them do. */
  channels?: readonly Channel[];
  /**
   * Markdown: headings, bold, lists, code and links. A link leads to `https://`,
   * `/settings/PAGE` or `/apps`. One or two sentences need no signs at all.
   */
  text: Text;
  /** Where "Open" leads: to the app, or to a place in the app's own pages. */
  open?: 'app' | `/${string}`;
  /** For a large card. Without a file of its picture it stays a line. */
  headline?: Text;
  /**
   * The name of its picture: `calendar-repeat` has up to four files. Without a
   * headline, the text shows it: `![What it shows](/news/calendar-repeat.webp)`.
   */
  picture?: string;
  /** What the picture of a card shows, for somebody who can't see it. */
  shows?: Text;
  /** The files that this build has. `news.mjs` finds them by that name. */
  pictures?: readonly Picture[];
}

export interface Build {
  /** Only on a build of another channel, which this app was built on top of. */
  channel?: Channel;
  version: string;
  /** What people read instead, such as `1.1.1.261231.0000`: `version.ts`. */
  shown?: string;
  /** Rises with every build of a channel. An early build has none. */
  number: number | null;
  /** When it was made, such as `2026-12-25T06:41:55Z`. */
  at: string;
  /** The most important one first. */
  changes: readonly Change[];
}

export const isIn = (channel: Channel, { channels }: Change) =>
  channels?.includes(channel) ?? true;

/** The builds up to this one, the newest first. Source has only changes. */
export function buildsHere(): readonly Build[] {
  if (BUILT.length > 0) return BUILT;
  const changes = CHANGES.filter((change) => isIn(CHANNEL, change));
  return [{ version: '', number: null, at: '', changes }];
}

export type Card = Change & { headline: Text; pictures: readonly Picture[] };
export const isCard = (change: Change): change is Card =>
  change.headline !== undefined && (change.pictures?.length ?? 0) > 0;

/** The most important change is the headline of its build. The others are lines. */
export function partsOf({ changes }: Build): {
  cards: Card[];
  lines: Change[];
} {
  const cards = changes.filter(isCard).slice(0, 1);
  const lines = changes.filter((change) => !cards.some((it) => it === change));
  return { cards, lines };
}

/** The picture itself, or the nearest: light or dark counts before language. */
export function pictureOf(
  { pictures }: Pick<Card, 'pictures'>,
  dark: boolean,
  language: keyof Text
): Picture | undefined {
  const far = (it: Picture) =>
    (it.dark === dark ? 0 : 2) + (it.language === language ? 0 : 1);
  return [...pictures].sort((one, other) => far(one) - far(other))[0];
}
