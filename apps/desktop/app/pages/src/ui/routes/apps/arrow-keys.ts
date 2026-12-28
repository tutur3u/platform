export interface Box { left: number; top: number; width: number }

/**
 * Where an arrow key leads in tiles that fill rows from the left: beside in reading order, or the nearest tile in the row
 * above or below. Null when there is none.
 */
export function tileFor(key: string, boxes: readonly Box[], from: number): number | null {
  const here = boxes[from];
  if (!here) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return boxes.length - 1;
  if (key === 'ArrowRight') return from + 1 < boxes.length ? from + 1 : null;
  if (key === 'ArrowLeft') return from > 0 ? from - 1 : null;
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return null;
  const down = key === 'ArrowDown';
  const beyond = boxes.map((box, index) => ({ box, index })).filter(({ box }) => down ? box.top > here.top + 1 : box.top < here.top - 1);
  if (!beyond.length) return null;
  const tops = beyond.map(({ box }) => box.top);
  const row = down ? Math.min(...tops) : Math.max(...tops);
  const middle = here.left + here.width / 2;
  const away = (box: Box) => Math.abs(box.left + box.width / 2 - middle);
  return beyond.filter(({ box }) => Math.abs(box.top - row) <= 1).reduce((best, next) => away(next.box) < away(best.box) ? next : best).index;
}
