import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import type { Box, Item } from '../../../../../src/shared/vision/board';
import { onBoard, pulled } from './edit';
import { ItemCard, useItemName } from './item-card';

interface Props {
  item: Item;
  place: string;
  /** The words that explain the keys. */
  help: string;
  data: string | null | undefined;
  scale: number;
  isChosen: boolean;
  onChoose: () => void;
  onOpen: () => void;
  onBox: (box: Box, how: 'moved' | 'sized') => void;
  onKey: (event: KeyboardEvent) => void;
}

const boxOf = ({ x, y, w, h }: Box): Box => ({ x, y, w, h });
/** A hand that shakes on a click moves nothing. */
const SHAKE = 3;
/** In points of the screen, however small the board is drawn. */
const HANDLE = 16;

/** One item on the board: it is chosen, moved and pulled larger here. */
export function BoardItem({
  item,
  place,
  help,
  data,
  scale,
  isChosen,
  onChoose,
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
    box?: Box;
  }>(undefined);
  const box = pull ?? item;

  const begin = (how: 'moved' | 'sized') => (event: PointerEvent) => {
    if (event.button !== 0 || start.current) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = {
      how,
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    onChoose();
  };
  const move = (event: PointerEvent) => {
    const from = start.current;
    if (!from || event.pointerId !== from.pointer) return;
    const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
    if (!from.box && Math.hypot(dx, dy) < SHAKE) return;
    const [right, down] = [dx / scale, dy / scale];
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
    if (isKept && from.box) onBox(from.box, from.how);
  };
  const follow = {
    onPointerMove: move,
    onPointerUp: (event: PointerEvent) => end(event, true),
    onPointerCancel: (event: PointerEvent) => end(event, false),
  };
  const size = HANDLE / scale;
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
        onFocus={onChoose}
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
            style={{ inset: -4 / scale, borderWidth: 2 / scale }}
          />
          <span
            aria-hidden="true"
            className="absolute touch-none rounded-full border-background border-solid bg-primary"
            style={{
              width: size,
              height: size,
              right: -size / 2,
              bottom: -size / 2,
              borderWidth: 2 / scale,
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
