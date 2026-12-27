'use client';

import {
  ListMusic,
  Loader2,
  Music,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
} from '@ncthub/ui/icons';
import { Popover, PopoverContent, PopoverTrigger } from '@ncthub/ui/popover';
import { cn } from '@ncthub/utils/format';
import { Howl } from 'howler';
import { useTranslations } from 'next-intl';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import styles from './MusicPlayer.module.css';
import { MUSIC_TRACKS } from './music-tracks';

// Layout follows the howler.js player demo (howlerjs.com), in NCT colours.

type Status = 'paused' | 'loading' | 'playing' | 'error';
type View = 'wave' | 'playlist' | 'volume';

const WAVES = [
  { amplitude: 44, opacity: 0.9 },
  { amplitude: 30, opacity: 0.5 },
  { amplitude: 18, opacity: 0.3 },
].map((wave) => ({
  ...wave,
  // Four sine periods over 400 units: two per visible half.
  d: `M${Array.from(
    { length: 101 },
    (_, i) =>
      `${i * 4},${(50 + wave.amplitude * Math.sin((i * Math.PI * 2) / 25)).toFixed(1)}`
  ).join('L')}`,
}));

// Songs are mastered loud and autoplay, so the top of the slider is half of full
// output and the default (mid) is a quarter.
const MAX_OUTPUT = 0.5;

const iconButton =
  'rounded-full p-2 opacity-90 transition hover:opacity-100 focus-visible:outline-2 focus-visible:outline-white';

const fillStyle = (fraction: number) =>
  ({ '--fill': `${fraction * 100}%` }) as CSSProperties;

function formatTime(seconds: number) {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function MusicPlayer() {
  const t = useTranslations('music-player');
  const howlRef = useRef<Howl | null>(null);
  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState<Status>('paused');
  const [view, setView] = useState<View>('wave');
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.5);

  useEffect(() => {
    if (status !== 'playing') return;
    const timer = setInterval(
      () => setPosition(howlRef.current?.seek() ?? 0),
      250
    );
    return () => clearInterval(timer);
  }, [status]);

  const playTrack = (nextIndex: number, output = volume * MAX_OUTPUT) => {
    const count = MUSIC_TRACKS.length;
    const wrapped = (nextIndex + count) % count;
    const nextTrack = MUSIC_TRACKS[wrapped];
    if (!nextTrack) return;

    howlRef.current?.unload();
    setIndex(wrapped);
    setPosition(0);
    setDuration(0);
    setStatus('loading');

    const howl = new Howl({
      src: [nextTrack.src],
      html5: true, // Stream instead of downloading the whole song first.
      volume: output,
      onload: () => setDuration(howl.duration()),
      onplay: () => setStatus('playing'),
      onpause: () => setStatus('paused'),
      // Read the volume off the howl: it may have changed since this closure.
      onend: () => playTrack(wrapped + 1, howl.volume()),
      onloaderror: () => setStatus('error'),
      // Browsers block sound before the first interaction, so autoplay waits
      // for it. The visitor may have pressed play themselves by then.
      onplayerror: () => {
        setStatus('paused');
        howl.once('unlock', () => {
          if (!howl.playing()) howl.play();
        });
      },
    });
    howlRef.current = howl;
    howl.play();
  };

  // Autoplay once, on mount.
  // biome-ignore lint/correctness/useExhaustiveDependencies: playTrack changes every render
  useEffect(() => {
    playTrack(0);
    return () => void howlRef.current?.unload();
  }, []);

  const track = MUSIC_TRACKS[index];
  if (!track) return null;

  const togglePlay = () => {
    if (status === 'playing') howlRef.current?.pause();
    else if (howlRef.current && status === 'paused') howlRef.current.play();
    else playTrack(index);
  };

  const toggleView = (next: View) => setView(view === next ? 'wave' : next);

  const playing = status === 'playing';

  return (
    <Popover>
      <PopoverTrigger
        aria-label={t('open')}
        // Selected page text would otherwise drag a copy of the button along.
        onDragStart={(e) => e.preventDefault()}
        className="fixed bottom-16 left-4 z-40 flex size-12 select-none items-center justify-center rounded-full bg-linear-to-br from-nct-steel-dark to-nct-navy text-white shadow-lg transition hover:scale-105 focus-visible:outline-2 focus-visible:outline-nct-amber focus-visible:outline-offset-2"
      >
        <Music className={cn('size-5', playing && 'text-nct-amber')} />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={12}
        collisionPadding={16}
        aria-label={t('title')}
        className="flex h-72 w-96 max-w-[calc(100vw-2rem)] flex-col overflow-hidden border-white/10 bg-linear-to-br from-nct-steel-dark to-nct-navy p-4 text-white"
      >
        <div className="flex items-start justify-between gap-3 tabular-nums">
          <span className="text-sm">{formatTime(position)}</span>
          <div className="min-w-0 text-center" aria-live="polite">
            <p className="truncate font-medium">
              {index + 1}. {track.title}
            </p>
            <p className="truncate text-white/75 text-xs">
              {status === 'error' ? t('error') : track.artist}
            </p>
          </div>
          <span className="text-sm text-white/75">{formatTime(duration)}</span>
        </div>

        <div className="relative -mx-4 my-2 min-h-0 flex-1">
          {view === 'wave' && (
            <>
              <div className="absolute inset-0 overflow-hidden">
                <svg
                  aria-hidden="true"
                  viewBox="0 0 400 100"
                  preserveAspectRatio="none"
                  className={cn(styles.wave, playing && styles.playing)}
                >
                  {WAVES.map((wave) => (
                    <path
                      key={wave.amplitude}
                      d={wave.d}
                      fill="none"
                      stroke="white"
                      strokeWidth="1.5"
                      strokeOpacity={wave.opacity}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </svg>
              </div>
              <input
                type="range"
                aria-label={t('seek')}
                aria-valuetext={formatTime(position)}
                min={0}
                max={duration || 1}
                step={0.1}
                value={position}
                disabled={!duration}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  howlRef.current?.seek(next);
                  setPosition(next);
                }}
                style={fillStyle(duration ? position / duration : 0)}
                className={cn(styles.range, 'absolute inset-x-4 inset-y-0')}
              />
            </>
          )}

          {view === 'playlist' && (
            <ul className="h-full overflow-y-auto px-4">
              {MUSIC_TRACKS.map((item, i) => (
                <li key={item.src}>
                  <button
                    type="button"
                    aria-current={i === index}
                    onClick={() => playTrack(i)}
                    className={cn(
                      'w-full truncate rounded-md px-3 py-2 text-center text-sm hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white',
                      i === index && 'font-semibold text-nct-amber'
                    )}
                  >
                    {item.title}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {view === 'volume' && (
            <div className="flex h-full items-center px-8">
              <input
                type="range"
                aria-label={t('volume')}
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  howlRef.current?.volume(next * MAX_OUTPUT);
                  setVolume(next);
                }}
                style={fillStyle(volume)}
                className={cn(styles.range, 'h-8 w-full')}
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-between">
          <button
            type="button"
            aria-label={t('playlist')}
            aria-pressed={view === 'playlist'}
            onClick={() => toggleView('playlist')}
            className={cn(iconButton, view === 'playlist' && 'text-nct-amber')}
          >
            <ListMusic className="size-5" />
          </button>
          <div className="flex items-center gap-4">
            <button
              type="button"
              aria-label={t('previous')}
              onClick={() => playTrack(index - 1)}
              className={iconButton}
            >
              <SkipBack className="size-6 fill-current" />
            </button>
            <button
              type="button"
              aria-label={playing ? t('pause') : t('play')}
              disabled={status === 'loading'}
              onClick={togglePlay}
              className={iconButton}
            >
              {status === 'loading' ? (
                <Loader2 className="size-10 animate-spin" />
              ) : playing ? (
                <Pause className="size-10 fill-current" />
              ) : (
                <Play className="size-10 fill-current" />
              )}
            </button>
            <button
              type="button"
              aria-label={t('next')}
              onClick={() => playTrack(index + 1)}
              className={iconButton}
            >
              <SkipForward className="size-6 fill-current" />
            </button>
          </div>
          <button
            type="button"
            aria-label={t('volume')}
            aria-pressed={view === 'volume'}
            onClick={() => toggleView('volume')}
            className={cn(iconButton, view === 'volume' && 'text-nct-amber')}
          >
            <Volume2 className="size-5" />
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
