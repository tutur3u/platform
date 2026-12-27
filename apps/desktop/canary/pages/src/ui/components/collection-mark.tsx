import { cn } from '@tuturuuu/utils/format';
import { collectionMark, LINK_LOOKS, linkTone, shapePoints, SUGGESTED_DASH } from '../lib/graph-marks';
import type { Collection } from '../types';
import { CollectionIcon } from './collection-icon';

/** The colour and shape a collection has on the graph. */
export function CollectionMark({ order, id, className }: { order: string[]; id: string; className?: string }) {
  const { color, shape } = collectionMark(order, id);
  const points = shapePoints(shape, 8, 5.2);
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={cn('size-4 shrink-0', className)}>
      {points ? <polygon points={points} fill={color} /> : <circle cx={8} cy={8} r={5.6} fill={color} />}
    </svg>
  );
}

/** The mark as it looks on the graph close up, with the icon of the collection in it. */
export function CollectionBadge({ order, collection }: { order: string[]; collection: Collection }) {
  return (
    <span className="relative grid size-6 shrink-0 place-items-center">
      <CollectionMark order={order} id={collection.id} className="absolute inset-0 size-6" />
      <CollectionIcon collection={collection} className="relative size-3 stroke-[2.5] text-card" />
    </span>
  );
}

/** A short piece of a link as the graph draws it. */
export function LinkMark({ look }: { look: number | 'suggested' }) {
  const suggested = look === 'suggested';
  const tone = suggested ? undefined : linkTone(look);
  return (
    <svg viewBox="0 0 30 10" aria-hidden="true" className="h-2.5 w-7.5 shrink-0">
      <line x1={1} y1={5} x2={29} y2={5} stroke={tone ? `var(--graph-${tone})` : 'currentColor'} strokeWidth={suggested ? 2.2 : 1.7} strokeLinecap="round"
        strokeDasharray={(suggested ? SUGGESTED_DASH : LINK_LOOKS[look]!).join(' ') || undefined} />
    </svg>
  );
}
