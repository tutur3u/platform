'use client';

import { cn } from '@ncthub/utils/format';
import { useEffect, useId, useRef } from 'react';
import type { MusicTrack } from './music-tracks';
import styles from './Vinyl.module.css';

// Each song gets its own pressing: the label colour follows its position.
const LABELS = [
  'var(--color-nct-amber)',
  'var(--color-nct-danger)',
  'var(--color-nct-steel-light)',
];

// Wider gaps read as the silent bands between songs on a real record.
const GROOVES = [91, 88, 85, 82, 76, 73, 70, 67, 64, 58, 55, 52, 49, 46];

// The outlined N from the club logo, traced: its PNG is 480 KB.
const LOGO =
  'M723 543L415 1077L629 1196L782 930M726 546L891 500L996 561L1114 1335L1054 1444L841 1321ZM1056 953L1151 790L1316 745L1420 804L1054 1444M891 500L974 477L1079 537L1124 833M1316 745L1397 722L1504 783L1138 1420L1054 1444M629 1196L711 1174L795 1030';

interface VinylProps {
  playing: boolean;
  index: number;
  /** Prints the song on the label. Leave out when the disc is tiny. */
  track?: MusicTrack;
  className?: string;
}

/** A record that spins up and coasts to a stop. Decorative. */
export default function Vinyl({
  playing,
  index,
  track,
  className,
}: VinylProps) {
  const id = useId();
  const discRef = useRef<SVGSVGElement>(null);
  const mounted = useRef(false);

  useEffect(() => {
    // No animation under reduced motion (or in jsdom): the disc stays still.
    const spin = discRef.current?.getAnimations?.()[0];
    if (!spin) return;
    const target = playing ? 1 : 0;
    if (!mounted.current) {
      mounted.current = true;
      spin.playbackRate = target;
      return;
    }
    let frame = 0;
    const ramp = () => {
      const gap = target - spin.playbackRate;
      if (Math.abs(gap) < 0.01) {
        spin.playbackRate = target;
        return;
      }
      spin.playbackRate += gap * 0.06;
      frame = requestAnimationFrame(ramp);
    };
    ramp();
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative block aspect-square overflow-hidden rounded-full',
        className
      )}
    >
      <svg
        ref={discRef}
        aria-hidden="true"
        viewBox="0 0 200 200"
        className={cn(styles.disc, 'block size-full')}
      >
        <circle cx="100" cy="100" r="99" fill="#0d0e12" />
        <circle
          cx="100"
          cy="100"
          r="97.5"
          fill="none"
          stroke="#3a3d47"
          strokeWidth="1"
        />
        {GROOVES.map((r) => (
          <circle
            key={r}
            cx="100"
            cy="100"
            r={r}
            fill="none"
            stroke="#262932"
            strokeWidth="1"
          />
        ))}
        <circle cx="100" cy="100" r="37" fill={LABELS[index % LABELS.length]} />
        {track && (
          <g fill="var(--color-nct-navy)" textAnchor="middle">
            <path id={`${id}t`} d="M72 100a28 28 0 0 1 56 0" fill="none" />
            <path id={`${id}b`} d="M68 100a32 32 0 0 0 64 0" fill="none" />
            <text fontSize="5.2" fontWeight="700">
              <textPath href={`#${id}t`} startOffset="50%">
                {track.title}
              </textPath>
            </text>
            <text fontSize="5.2" fontWeight="500">
              <textPath href={`#${id}b`} startOffset="50%">
                {track.artist}
              </textPath>
            </text>
            <path
              d={LOGO}
              transform="translate(80.8 97.6) scale(0.02)"
              fill="none"
              stroke="var(--color-nct-navy)"
              strokeWidth="26"
              strokeLinejoin="round"
            />
            <circle cx="100" cy="100" r="2.5" />
          </g>
        )}
      </svg>
      {/* The light stays put while the grooves turn under it. */}
      <span className={cn(styles.sheen, 'absolute inset-0 rounded-full')} />
    </span>
  );
}
