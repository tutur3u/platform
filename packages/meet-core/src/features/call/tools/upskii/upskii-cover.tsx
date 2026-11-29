'use client';

import { Lock } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { type ComponentType, useState } from 'react';
import { upskiiMonogram } from './upskii-item-details';

/**
 * The picture on a class, lesson or assessment card: Upskii's own image when
 * it sends one on its origin, otherwise a monogram or icon tile. Decorative,
 * because the card's title names the item.
 */
export function UpskiiCover({
  title,
  imageUrl,
  personal = false,
  icon: Icon,
  className,
}: {
  title: string;
  imageUrl: string | null;
  personal?: boolean;
  /** Replaces the monogram, for lessons and assessments. */
  icon?: ComponentType<{ className?: string }>;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = !!imageUrl && failed !== imageUrl;
  return (
    <div
      aria-hidden="true"
      className={cn(
        'relative grid shrink-0 place-items-center overflow-hidden font-semibold',
        personal
          ? 'bg-accent text-accent-foreground'
          : 'bg-muted text-muted-foreground',
        className
      )}
    >
      {showImage ? (
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 size-full object-cover"
          onError={() => setFailed(imageUrl)}
        />
      ) : personal ? (
        <Lock className="size-5" />
      ) : Icon ? (
        <Icon className="size-5" />
      ) : (
        <span className="select-none text-lg tracking-tight @lg:text-xl">
          {upskiiMonogram(title)}
        </span>
      )}
    </div>
  );
}
