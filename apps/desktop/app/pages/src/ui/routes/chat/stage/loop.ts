/** Why nothing is drawn. `still` alone lets a single picture through. */
export type Reason = 'hidden' | 'unseen' | 'still' | 'lost' | 'ended';

export interface Frames {
  ask(run: (now: number) => void): number;
  drop(id: number): void;
}

/** About 30 pictures a second. A little less than a full step, because screens don't keep exact time. */
const EVERY_MS = 1_000 / 30 - 3;

/** Asks for pictures only while no reason stands against it. Otherwise nothing runs, not even a timer. */
export function createLoop(draw: (now: number) => void, frames: Frames) {
  const reasons = new Set<Reason>(['unseen']);
  let asked: number | undefined;
  let last = Number.NEGATIVE_INFINITY;
  const drop = () => {
    if (asked !== undefined) frames.drop(asked);
    asked = undefined;
  };
  const mayOnce = () => [...reasons].every((reason) => reason === 'still');
  const run = (now: number) => {
    asked = undefined;
    if (!mayOnce()) return;
    if (reasons.size) return draw(now);
    asked = frames.ask(run);
    if (now - last < EVERY_MS) return;
    last = now;
    draw(now);
  };
  const again = () => {
    if (!mayOnce()) return drop();
    asked ??= frames.ask(run);
  };
  return {
    set(reason: Reason, stands: boolean) {
      if (reasons.has(reason) === stands || reasons.has('ended')) return;
      if (stands) reasons.add(reason);
      else reasons.delete(reason);
      again();
    },
    /** One new picture, also while everything is still. */
    once: again,
    get isStill() {
      return reasons.has('still');
    },
  };
}
