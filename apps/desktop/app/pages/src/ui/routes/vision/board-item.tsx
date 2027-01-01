import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { Box, Item } from '../../../../../src/shared/vision/board';
import { onBoard, pulled } from './edit';
import { ItemCard, useItemName } from './item-card';
import type { Look } from './use-view';

interface Props {
  item: Item;
  place: string;
  /** The words that explain the keys. */
  help: string;
  data: string | null | undefined;
  look: Look;
  isChosen: boolean;
  onChoose: () => void;
  /** The keyboard, or a click, came to it. */
  onSeen: (target: Element) => void;
  /** True from the first real move until it is let go. */
  onPull: (isPulling: boolean) => void;
  onOpen: () => void;
  onBox: (box: Box, how: 'moved' | 'sized') => void;
  onKey: (event: KeyboardEvent) => void;
}

const boxOf = ({ x, y, w, h }: Box): Box => ({ x, y, w, h });
/** A hand that shakes on a click moves nothing. */
const SHAKE = 3;
/** In points of the screen, however small the board is drawn. */
const HANDLE = 16;
/** The view sets its scale on the board, so that no item is drawn anew for it. */
const points = (n: number) => `calc(${n}px / var(--vision-scale, 1))`;

/** One item on the board: it is chosen, moved and pulled larger here. */
export function BoardItem({
  item,
  place,
  help,
  data,
  look,
  isChosen,
  onChoose,
  onSeen,
  onPull,
  onOpen,
  onBox,
  onKey,
}: Props) {
  const nameOf = useItemName();
  const [pull, setPull] = useState<Box>();
  const start = useRef<{
    how: 'moved' | 'sized';
    pointer: number;
    x: number;
    y: number;
    /** The same place on the board, which may be moved or zoomed meanwhile. */
    on: { x: number; y: number };
    box?: Box;
  }>(undefined);
  const box = pull ?? item;
  // Removed by a key while it is pulled.
  useEffect(
    () => () => {
      if (start.current?.box) onPull(false);
    },
    [onPull]
  );

  const begin = (how: 'moved' | 'sized') => (event: PointerEvent) => {
    if (event.button !== 0 || start.current) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = {
      how,
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      on: look.point(event),
    };
    onChoose();
  };
  const move = (event: PointerEvent) => {
    const from = start.current;
    if (!from || event.pointerId !== from.pointer) return;
    // It was let go where nobody told this item.
    if (!event.buttons) return end(event, false);
    if (!from.box) {
      const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
      if (Math.hypot(dx, dy) < SHAKE) return;
      onPull(true);
    }
    const at = look.point(event);
    const [right, down] = [at.x - from.on.x, at.y - from.on.y];
    from.box =
      from.how === 'moved'
        ? onBoard({ ...boxOf(item), x: item.x + right, y: item.y + down })
        : pulled(
            item,
            right,
            down,
            item.kind === 'photo' && !event.shiftKey
              ? item.w / item.h
              : undefined
          );
    setPull(from.box);
  };
  const end = (event: PointerEvent, isKept: boolean) => {
    const from = start.current;
    if (!from || event.pointerId !== from.pointer) return;
    start.current = undefined;
    setPull(undefined);
    onPull(false);
    if (isKept && from.box) onBox(from.box, from.how);
  };
  const follow = {
    onPointerMove: move,
    onPointerUp: (event: PointerEvent) => end(event, true),
    onPointerCancel: (event: PointerEvent) => end(event, false),
    onLostPointerCapture: (event: PointerEvent) => end(event, false),
  };
  return (
    <li
      className="absolute"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      <div
        role="button"
        tabIndex={0}
        data-choice=""
        data-vision-item={item.id}
        aria-pressed={isChosen}
        aria-label={`${nameOf(item)}. ${place}`}
        aria-describedby={help}
        className="relative size-full touch-none select-none rounded-2xl"
        onFocus={({ currentTarget }) => {
          onChoose();
          onSeen(currentTarget);
        }}
        onDoubleClick={onOpen}
        onKeyDown={onKey}
        onPointerDown={begin('moved')}
        {...follow}
      >
        <ItemCard item={item} data={data} />
      </div>
      {isChosen && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute rounded-3xl border-primary border-solid"
            style={{ inset: points(-4), borderWidth: points(2) }}
          />
          <span
            aria-hidden="true"
            data-vision-handle=""
            className="absolute touch-none rounded-full border-background border-solid bg-primary"
            style={{
              width: points(HANDLE),
              height: points(HANDLE),
              right: points(-HANDLE / 2),
              bottom: points(-HANDLE / 2),
              borderWidth: points(2),
              cursor: 'nwse-resize',
            }}
            onPointerDown={begin('sized')}
            {...follow}
          />
        </>
      )}
    </li>
  );
}
