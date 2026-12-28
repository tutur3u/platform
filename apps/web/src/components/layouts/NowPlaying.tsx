'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useAtomValue } from 'jotai';
import { useTranslations } from 'next-intl';
import { MUSIC_TRACKS, nowPlayingAtom } from './music-tracks';
import Vinyl from './Vinyl';

/** Names the song in the hero while it plays, and leaves when it stops. */
export default function NowPlaying() {
  const t = useTranslations('music-player');
  const reduceMotion = useReducedMotion();
  const index = useAtomValue(nowPlayingAtom);
  const track = index === null ? undefined : MUSIC_TRACKS[index];

  return (
    <AnimatePresence>
      {index !== null && track && (
        <motion.div
          initial={{ opacity: 0, x: reduceMotion ? 0 : 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: reduceMotion ? 0 : 24 }}
          transition={{ duration: 0.4 }}
          className="absolute top-3 right-4 flex max-w-[calc(100%-2rem)] items-center gap-3 text-sm sm:right-10 md:right-16 lg:top-6 lg:text-base"
        >
          <p className="min-w-0 truncate text-muted-foreground">
            {t('now-playing')}{' '}
            <span className="font-semibold text-foreground">{track.title}</span>
          </p>
          <Vinyl
            playing
            index={index}
            className="size-8 shrink-0 ring-2 ring-nct-500 lg:size-12"
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
