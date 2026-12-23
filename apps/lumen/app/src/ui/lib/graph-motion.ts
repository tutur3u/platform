import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Camera } from './graph-camera';
import type { GraphLayout } from './graph-layout';

const LONG = 460;

/** Whether the system or Lumen's own setting asks for no movement. */
export const isStill = () => document.documentElement.classList.contains('reduce-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const ease = (at: number) => at < 0.5 ? 4 * at ** 3 : 1 - (2 - 2 * at) ** 3 / 2;
const same = (a: Camera, b: Camera) => Math.abs(a.x - b.x) * a.scale < 0.01 && Math.abs(a.y - b.y) * a.scale < 0.01 && Math.abs(a.scale / b.scale - 1) < 1e-4;

/** A view on the way from one to another. A zoom keeps one point of the screen in place, so nothing swings around. */
export function between(from: Camera, to: Camera, at: number): Camera {
  if (at >= 1) return to;
  const scale = from.scale * (to.scale / from.scale) ** at;
  const turn = 1 / from.scale - 1 / to.scale;
  const part = Math.abs(Math.log(to.scale / from.scale)) < 0.02 ? at : (1 / from.scale - 1 / scale) / turn;
  return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part, scale };
}

/** From 0 to 1 over some time, again for each new `key`. Without a key it stays at 1. */
function useProgress(key: unknown, duration: number) {
  const [state, setState] = useState({ key: undefined as unknown, at: 1 });
  let { at } = state;
  if (state.key !== key) {
    at = key ? 0 : 1;
    setState({ key, at });
  }
  useEffect(() => {
    if (!key) return;
    let frame = 0;
    let start: number | undefined;
    const tick = (now: number) => {
      start ??= now;
      const next = Math.min(1, (now - start) / duration);
      // Drawn in this frame, not the one after.
      flushSync(() => setState((before) => before.key === key ? { key, at: next } : before));
      if (next < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [key, duration]);
  return at;
}

/** The view to draw. It glides to each new target, except for a drag, a new size of the window (`room`) or reduced motion. */
export function useGlide(target: Camera | undefined, room: string): Camera | undefined {
  const [state, setState] = useState<{ target?: Camera; room: string; trip?: { from: Camera } }>({ target, room });
  const at = ease(useProgress(state.trip, state.target?.ms || LONG));
  const shown = state.trip && state.target ? between(state.trip.from, state.target, at) : state.target;
  const drawn = useMemo(() => shown, [shown?.x, shown?.y, shown?.scale]); // eslint-disable-line react-hooks/exhaustive-deps
  if (state.target === target && state.room === room) return drawn;
  const settled = state.target && target && state.room === room && same(state.target, target);
  const travels = target && shown && state.room === room && target.ms !== 0 && !same(shown, target) && !isStill();
  setState({ target, room, trip: settled && target.ms !== 0 ? state.trip : travels ? { from: shown } : undefined });
  return travels || settled ? drawn : target;
}

/** The same records on their way from one layout to another. */
export function blendLayouts(from: GraphLayout, to: GraphLayout): (at: number) => GraphLayout {
  const start = new Map(from.nodes.map(({ id, x, y }) => [id, { x, y }]));
  const nodes = to.nodes.map((node) => ({ ...node }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = to.edges.map((edge) => ({ ...edge, source: byId.get(edge.source.id)!, target: byId.get(edge.target.id)! }));
  return (at) => {
    to.nodes.forEach((end, index) => {
      const { x, y } = start.get(end.id) ?? end;
      nodes[index]!.x = x + (end.x - x) * at;
      nodes[index]!.y = y + (end.y - y) * at;
    });
    return { ...to, nodes, edges, arriving: at };
  };
}

/** The layout to draw. Records move to their new places when the arrangement changes, and only then. */
export function useMorph(layout: GraphLayout | undefined, arrangement: string): GraphLayout | undefined {
  const [state, setState] = useState<{ layout?: GraphLayout; arrangement: string; blend?: (at: number) => GraphLayout }>({ layout, arrangement });
  const at = useProgress(state.blend, LONG);
  if (state.layout !== layout || state.arrangement !== arrangement) {
    const blend = layout && state.layout && state.arrangement !== arrangement && !isStill() ? blendLayouts(state.layout, layout) : undefined;
    setState({ layout, arrangement, blend });
  }
  return useMemo(() => state.blend && at < 1 ? state.blend(ease(at)) : layout, [state.blend, at, layout]);
}

/** The records in focus and how far the rest has faded. The last focus stays while everything comes back. */
export function useFade(focus: Set<string> | null) {
  const [state, setState] = useState<{ focus: Set<string> | null; last: Set<string> | null; trip?: { back: boolean } }>({ focus, last: focus });
  const at = useProgress(state.trip, 240);
  if (state.focus !== focus) {
    const turns = Boolean(state.focus) !== Boolean(focus) && !isStill();
    setState({ focus, last: focus ?? state.last, trip: turns ? { back: !focus } : undefined });
  }
  const back = !focus && state.trip?.back && at < 1;
  return { faded: focus ?? (back ? state.last : null), fade: back ? 1 - at : focus ? at : 0 };
}
