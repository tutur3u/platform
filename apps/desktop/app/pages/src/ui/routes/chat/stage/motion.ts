import type { Pose } from './body';
import type { StageState } from './state';

/** Where something is, seen from the figure: up and to the right, in radians. */
export interface Gaze {
  up: number;
  right: number;
}

const READER: Gaze = { up: 0, right: 0 };
/** Angles and times are Design's starting values. */
const LOOKS: Record<Exclude<StageState, 'resting'>, Gaze> = {
  thinking: { up: 0.2, right: 0.3 },
  tool: { up: -0.22, right: 0 },
};
const CHANGE_MS = 300;
/** A pointer that lies still is not stared at. */
const POINTER_MS = 3_000;
const EYES_S = 0.07;
const HEAD_S = 0.35;
const MOST = { eyes: 0.4, right: 0.6, up: 0.35 };
/** How much of a look the head follows, with eyes that move and without. */
const FOLLOWS = { withEyes: 0.55, alone: 0.85 };
const SWAY = { angle: 0.035, ms: 4_500 };
const BREATH = 0.02;
const BLINK = { closes: 70, opens: 130, again: 280, twice: 0.15 };
/** After a longer gap, such as a hidden page, it goes on from where it was. */
const GAP_MS = 100;

const within = (value: number, most: number) =>
  Math.max(-most, Math.min(most, value));
const near = (from: number, to: number, seconds: number, time: number) =>
  from + (to - from) * (1 - Math.exp(-seconds / time));

/** Works out each picture from the time and from `random`, and from nothing else. */
export function createMotion({
  hasEyes,
  random = Math.random,
}: {
  hasEyes: boolean;
  random?: () => number;
}) {
  const between = (least: number, most: number) =>
    least + (most - least) * random();
  let state: StageState = 'resting';
  let pointer: { gaze: Gaze; at: number } | null = null;
  let last: number | undefined;
  /** Time that was drawn. What happens while nobody looks doesn't count. */
  let clock = 0;
  const shown = { thinking: 0, tool: 0 };
  let eyes = { ...READER };
  let head = { ...READER };
  let breath = { phase: 0, ms: 4_000, depth: 1 };
  let blinkAt = between(2_000, 7_000);
  let isSecond = false;

  function blink(): number {
    const since = clock - blinkAt;
    if (since < 0) return 0;
    if (since < BLINK.closes) return since / BLINK.closes;
    const opening = since - BLINK.closes;
    if (opening < BLINK.opens) return 1 - opening / BLINK.opens;
    if (!isSecond && random() < BLINK.twice) {
      isSecond = true;
      blinkAt += BLINK.again;
    } else {
      isSecond = false;
      blinkAt = clock + between(2_000, 7_000);
    }
    return 0;
  }

  function breathe(ms: number): number {
    breath.phase += ms / breath.ms;
    if (breath.phase >= 1)
      breath = {
        phase: breath.phase % 1,
        ms: between(3_400, 4_800),
        depth: between(0.8, 1.2),
      };
    return ((1 - Math.cos(breath.phase * 2 * Math.PI)) / 2) * breath.depth;
  }

  function target(now: number): Gaze {
    const seen =
      pointer && now - pointer.at < POINTER_MS ? pointer.gaze : READER;
    const free = 1 - shown.thinking - shown.tool;
    const part = (way: keyof Gaze) =>
      seen[way] * free +
      LOOKS.thinking[way] * shown.thinking +
      LOOKS.tool[way] * shown.tool;
    return { up: part('up'), right: part('right') };
  }

  return {
    setState(next: StageState) {
      state = next;
    },
    /** The pointer moved, or with null: it left. */
    look(gaze: Gaze | null, now: number) {
      pointer = gaze && { gaze, at: now };
    },
    frame(now: number): Pose {
      const ms = Math.max(0, Math.min(GAP_MS, now - (last ?? now)));
      last = now;
      clock += ms;
      const step = ms / CHANGE_MS;
      const wants = (one: StageState) => (one === state ? 1 : 0);
      shown.thinking += within(wants('thinking') - shown.thinking, step);
      shown.tool += within(wants('tool') - shown.tool, step);
      const to = target(now);
      const follows = hasEyes ? FOLLOWS.withEyes : FOLLOWS.alone;
      const s = ms / 1_000;
      const headTo = {
        up: within(to.up * follows, MOST.up),
        right: within(to.right * follows, MOST.right),
      };
      eyes = {
        up: near(eyes.up, to.up, s, EYES_S),
        right: near(eyes.right, to.right, s, EYES_S),
      };
      head = {
        up: near(head.up, headTo.up, s, HEAD_S),
        right: near(head.right, headTo.right, s, HEAD_S),
      };
      const sway = Math.sin((clock / SWAY.ms) * 2 * Math.PI) * SWAY.angle;
      return {
        head: { ...head, tilt: sway * shown.thinking },
        chest: breathe(ms) * BREATH,
        // The eyes are part of the head, so they come back as it follows.
        eyes: {
          up: within(eyes.up - head.up, MOST.eyes),
          right: within(eyes.right - head.right, MOST.eyes),
        },
        blink: blink(),
        moods: { thinking: shown.thinking },
      };
    },
  };
}
export type Motion = ReturnType<typeof createMotion>;
