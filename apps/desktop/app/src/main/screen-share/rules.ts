import { CHANNEL, type Channel } from '../../shared/news/entries.ts';
import type { MeetState } from '../../shared/share-panel.ts';
import { isMeetPage } from '../permissions.ts';

/** `major.minor`, compared as numbers. */
const isFrom = (version: string, major: number, minor: number): boolean => {
  const [a = 0, b = 0] = version.split('.').map((part) => Number(part) || 0);
  return a > major || (a === major && b >= minor);
};

/**
 * Older systems have no capture that leaves the app's own window out. Stable
 * leaves it to the browser until it is proven in real calls.
 */
export const canShareScreen = (
  platform: string,
  version: string,
  channel: Channel = CHANNEL
): boolean =>
  channel !== 'stable' && platform === 'darwin' && isFrom(version, 13, 0);

/** The system lets an app hear the others, without itself, since 14.2. */
export const canShareSound = (version: string): boolean =>
  isFrom(version, 14, 2);

export type ShareQuery = {
  /** Address of the top-level page. */
  pageUrl: string;
  /** Address of the frame that asks. */
  requestingUrl: string;
  isMainFrame: boolean;
  isLocked: boolean;
  /** The person has this page in front of them. */
  isInFront: boolean;
};

/** Only the Meet page itself, while the person looks at it. */
export function mayShareScreen(query: ShareQuery): boolean {
  if (query.isLocked || !query.isInFront || !query.isMainFrame) return false;
  if (!isMeetPage(query.pageUrl) || !isMeetPage(query.requestingUrl))
    return false;
  return new URL(query.pageUrl).origin === new URL(query.requestingUrl).origin;
}

/** What the person chose in the panel. */
export type ShareChoice = {
  id: string;
  /** With the sound of the Mac. */
  sound: boolean;
  /** Smooth movement matters more than sharp text. */
  motion: boolean;
};

/** Null unless it is one of those that the panel showed. */
export function shareChoice(
  value: unknown,
  shown: ReadonlySet<string>
): ShareChoice | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, sound, motion } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !shown.has(id)) return null;
  return { id, sound: sound === true, motion: motion === true };
}

const LEAST_HEIGHT = 72;
const MOST_HEIGHT = 640;

/** The page says how tall its floating window is; it can’t hide or fill all. */
export const windowHeight = (value: unknown, room: number): number =>
  Math.round(
    Math.min(
      Math.max(Number(value) || LEAST_HEIGHT, LEAST_HEIGHT),
      MOST_HEIGHT,
      room
    )
  );

/** The names of Meet's own buttons, by which the floating window finds them. */
export const MEET_BUTTONS = {
  microphone: [
    'Mute microphone',
    'Unmute microphone',
    'Tắt micro',
    'Bật micro',
  ],
  camera: ['Turn camera off', 'Turn camera on', 'Tắt camera', 'Bật camera'],
  share: ['Share screen', 'Chia sẻ màn hình'],
  stop: ['Stop sharing', 'Dừng chia sẻ'],
};

/** What the page says of Meet's buttons, and nothing more than that. */
export function meetState(value: unknown): MeetState {
  const given = (value ?? {}) as Record<string, { isOff?: unknown } | null>;
  const device = (name: 'microphone' | 'camera') =>
    given[name] ? { isOff: given[name].isOff === true } : null;
  return {
    microphone: device('microphone'),
    camera: device('camera'),
    canChange: Boolean(given.canChange),
  };
}

type Box = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

/** How close to the upper edge the pointer asks for the toolbar. */
const EDGE = 4;
/** The way from the edge to the toolbar, and a little around it. */
const AROUND = 24;

/** The toolbar comes at the upper edge, and stays while the pointer is near. */
export const wantsToolbar = (at: Point, display: Box, bar: Box | null) =>
  at.y <= display.y + EDGE ||
  (bar !== null &&
    at.x >= bar.x - AROUND &&
    at.x <= bar.x + bar.width + AROUND &&
    at.y <= bar.y + bar.height + AROUND);
