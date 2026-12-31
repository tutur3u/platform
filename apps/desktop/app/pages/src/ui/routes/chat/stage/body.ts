/**
 * The names that all movement is written against. No body has to have any of
 * them: what is missing is left out. A reader, such as the one for VRM, says
 * which parts a file really has.
 */
export const MOUTHS = ['aa', 'ih', 'ou', 'ee', 'oh'] as const;
export type Mouth = (typeof MOUTHS)[number];
export const MOODS = [
  'happy',
  'affectionate',
  'thinking',
  'listening',
  'speaking',
  'celebrating',
] as const;
export type Mood = (typeof MOODS)[number];

/**
 * Turns a part away from its resting pose, in radians and as the reader sees
 * it: up, to the right of the picture, and tilted to the right.
 */
export type Turn = (up: number, right: number, tilt: number) => void;
/** How far a shape of the face is on, from 0 to 1. */
export type Weight = (value: number) => void;

export interface Body {
  head?: Turn;
  neck?: Turn;
  chest?: Turn;
  /** Both eyes, from the head. */
  eyes?: (up: number, right: number) => void;
  blink?: Weight;
  mouth: Partial<Record<Mouth, Weight>>;
  moods: Partial<Record<Mood, Weight>>;
}

export interface Pose {
  head: { up: number; right: number; tilt: number };
  chest: number;
  eyes: { up: number; right: number };
  blink: number;
  moods: Partial<Record<Mood, number>>;
}

export const REST: Pose = {
  head: { up: 0, right: 0, tilt: 0 },
  chest: 0,
  eyes: { up: 0, right: 0 },
  blink: 0,
  moods: {},
};

/** The neck takes this much of a turn of the head. */
const NECK = 0.35;

export function applyPose(body: Body, { head, chest, eyes, ...face }: Pose) {
  const share = body.neck && body.head ? NECK : body.neck ? 1 : 0;
  body.neck?.(head.up * share, head.right * share, head.tilt * share);
  const rest = 1 - share;
  body.head?.(head.up * rest, head.right * rest, head.tilt * rest);
  body.chest?.(chest, 0, 0);
  body.eyes?.(eyes.up, eyes.right);
  body.blink?.(face.blink);
  for (const mood of MOODS) body.moods[mood]?.(face.moods[mood] ?? 0);
}
