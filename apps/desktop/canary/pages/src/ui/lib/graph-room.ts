import { type Camera, frameFocus, project, type Size } from './graph-camera';
import type { GraphLayout } from './graph-layout';

/** A part of the map, in pixels from its top left corner. */
export interface Room extends Size { left: number; top: number }
interface Area { left: number; top: number; right: number; bottom: number }

const GAP = 12;
/** Less than this is no room to see records and their names in. */
const LEAST = { width: 260, height: 300 };

/** What a chat window leaves of the map: beside it and above it. Nothing when it covers the map. */
export function clearRooms(map: Area, chat?: Area): Room[] {
  const [width, height] = [map.right - map.left, map.bottom - map.top];
  const whole = { left: 0, top: 0, width, height };
  if (!chat || chat.left >= map.right || chat.right <= map.left || chat.top >= map.bottom || chat.bottom <= map.top) return [whole];
  return [
    { ...whole, width: chat.left - map.left - GAP },
    { ...whole, height: chat.top - map.top - GAP },
    { ...whole, left: chat.right - map.left + GAP, width: map.right - chat.right - GAP },
  ].filter((room) => room.width >= LEAST.width && room.height >= LEAST.height);
}

/** How far a point has to move to lie in one of these rooms, away from its edges. Where the chat leaves none, the map is the room. */
export function intoRooms({ x, y }: { x: number; y: number }, rooms: Room[], size: Size, edge: number, head: number) {
  const ways = (rooms.length ? rooms : [{ left: 0, top: 0, ...size }]).map((room) => ({
    dx: Math.max(room.left + edge, Math.min(room.left + room.width - edge, x)) - x,
    dy: Math.max(Math.max(room.top, head) + edge, Math.min(room.top + room.height - edge, y)) - y,
  }));
  return ways.reduce((best, way) => Math.hypot(way.dx, way.dy) < Math.hypot(best.dx, best.dy) ? way : best);
}

/** The middle of the largest room, seen from the middle of the map. */
export function middleOf(rooms: Room[], size: Size) {
  const room = rooms.reduce<Room | undefined>((best, item) => best && best.width * best.height >= item.width * item.height ? best : item, undefined);
  return room ? { x: room.left + room.width / 2 - size.width / 2, y: room.top + room.height / 2 - size.height / 2 } : { x: 0, y: 0 };
}

/** What stands in the lower corners: the zoom buttons, the small map over them, and on a phone the round chat button. */
const FOOT = 64;
function inCorner({ x, y }: { x: number; y: number }, { width, height }: Size) {
  const narrow = width < 600;
  const map = narrow ? { width: 116, height: FOOT + 92 } : { width: 190, height: FOOT + 124 };
  return (y > height - FOOT && (x < 250 || (narrow && x > width - FOOT))) || (y > height - map.height && x < map.width);
}

/** The closest view that shows everything in focus inside one of these rooms, with no record of it under the corners. */
export function frameInRooms(layout: GraphLayout, focus: Set<string>, size: Size, fit: Camera, head: number, rooms: Room[]) {
  const nodes = layout.nodes.filter((node) => focus.has(node.id));
  let best: NonNullable<ReturnType<typeof frameFocus>> | undefined;
  let clear = false;
  const ways = rooms.flatMap((room) => {
    const [side, foot] = [size.width < 600 ? 116 : 190, FOOT + 12];
    return [room, { ...room, height: room.height - foot }, { ...room, left: room.left + side, width: room.width - side },
      { ...room, left: room.left + side, width: room.width - side, height: room.height - foot }];
  });
  for (const [index, room] of ways.entries()) {
    if (index % 4 && (room.width < LEAST.width || room.height < LEAST.height)) continue;
    const found = frameFocus(layout, focus, room, fit, head);
    if (!found) continue;
    const { view } = found;
    const moved = {
      ...view,
      x: view.x + (size.width / 2 - room.left - room.width / 2) / view.scale,
      y: view.y + (size.height / 2 - room.top - room.height / 2) / view.scale,
    };
    const free = !nodes.some((node) => inCorner(project(moved, size, node), size));
    if (best && (clear !== free ? clear : best.view.scale >= view.scale)) continue;
    best = { ...found, view: moved };
    clear = free;
  }
  return best;
}
