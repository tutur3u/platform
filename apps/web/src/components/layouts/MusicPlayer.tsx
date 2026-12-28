'use client';

import {
  ListMusic,
  Loader2,
  Maximize2,
  Minimize2,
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
import { useSetAtom } from 'jotai';
import { useTranslations } from 'next-intl';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import styles from './MusicPlayer.module.css';
import { MUSIC_TRACKS, nowPlayingAtom } from './music-tracks';
import Vinyl from './Vinyl';

type Status = 'paused' | 'loading' | 'playing' | 'error';

// Tone arm angles in degrees: parked beside the record, then from the first
// groove to the last as the song plays.
const ARM_REST = 8;
const ARM_START = 24;
const ARM_END = 42;

// Songs are mastered loud and autoplay, so the top of the slider is half of full
// output and the default (mid) is a quarter.
const MAX_OUTPUT = 0.5;

const iconButton =
  'rounded-full p-3 transition hover:bg-white/10 active:scale-95 focus-visible:outline-2 focus-visible:outline-white';

const fillStyle = (fraction: number) =>
  ({ '--fill': `${fraction * 100}%` }) as CSSProperties;

function formatTime(seconds: number) {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function MusicPlayer() {
  const t = useTranslations('music-player');
  const howlRef = useRef<Howl | null>(null);
  const setNowPlaying = useSetAtom(nowPlayingAtom);
  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState<Status>('paused');
  const [showPlaylist, setShowPlaylist] = useState(false);
  const [showVolume, setShowVolume] = useState(false);
  const [expanded, setExpanded] = useState(false);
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

  useEffect(() => {
    // Loading keeps the last song, so skipping does not blink the line.
    if (status === 'playing') setNowPlaying(index);
    else if (status !== 'loading') setNowPlaying(null);
  }, [status, index, setNowPlaying]);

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
    return () => {
      howlRef.current?.unload();
      setNowPlaying(null);
    };
  }, []);

  const track = MUSIC_TRACKS[index];
  if (!track) return null;

  const togglePlay = () => {
    if (status === 'playing') howlRef.current?.pause();
    else if (howlRef.current && status === 'paused') howlRef.current.play();
    else playTrack(index);
  };

  const playing = status === 'playing';
  const progress = duration ? position / duration : 0;
  const armAngle = playing
    ? ARM_START + progress * (ARM_END - ARM_START)
    : ARM_REST;

  return (
    <Popover>
      <PopoverTrigger
        aria-label={t('open')}
        // Selected page text would otherwise drag a copy of the button along.
        onDragStart={(e) => e.preventDefault()}
        className="fixed bottom-16 left-4 z-40 size-14 select-none rounded-full text-nct-navy shadow-lg ring-2 ring-nct-500 transition hover:scale-105 focus-visible:outline-2 focus-visible:outline-nct-amber focus-visible:outline-offset-2"
      >
        <Vinyl playing={playing} index={index} />
        <Music className="absolute inset-0 m-auto size-3.5" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={12}
        collisionPadding={16}
        aria-label={t('title')}
        className={cn(
          'flex max-h-(--radix-popover-content-available-height) w-88 max-w-[calc(100vw-2rem)] flex-col gap-3 overflow-y-auto rounded-2xl border-0 bg-nct-navy p-4 text-white',
          expanded &&
            'md:grid md:w-240 md:grid-cols-[1.6fr_1fr] md:grid-rows-[auto_1fr_auto_auto] md:gap-x-8 md:p-6'
        )}
      >
        <div
          className={cn(
            'relative aspect-5/4 w-full shrink-0 self-center',
            showPlaylist && 'hidden',
            expanded &&
              'motion-safe:md:zoom-in-75 origin-bottom-left md:row-span-4 md:block motion-safe:md:animate-in motion-safe:md:duration-500'
          )}
        >
          {/* Pointer shortcut only: the play button below is the real control. */}
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            disabled={status === 'loading'}
            onClick={togglePlay}
            className="absolute top-[1%] left-0 w-[78.4%] cursor-pointer rounded-full bg-nct-500 p-[1.5%]"
          >
            <Vinyl playing={playing} index={index} track={track} />
          </button>
          <svg
            aria-hidden="true"
            viewBox="0 0 250 200"
            className="pointer-events-none absolute inset-0 size-full"
          >
            <g transform="translate(224 34)">
              <circle r="17" fill="var(--color-nct-500)" />
              <g
                className={styles.arm}
                style={{ transform: `rotate(${armAngle}deg)` }}
              >
                <rect
                  x="-6"
                  y="-27"
                  width="12"
                  height="17"
                  rx="2"
                  fill="var(--color-nct-muted)"
                />
                <path
                  d="M0 -12V72C0 92 7 98 4 114"
                  fill="none"
                  stroke="var(--color-nct-ink)"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />
                <path
                  d="M0 112L9 114L5 133L-4 131Z"
                  fill="var(--color-nct-amber)"
                />
              </g>
              <circle r="8" fill="var(--color-nct-muted)" />
              <circle r="3" fill="var(--color-nct-navy)" />
            </g>
          </svg>
        </div>

        <div
          className={cn(
            'flex items-center gap-2',
            expanded && 'md:col-start-2 md:row-start-1 md:items-start'
          )}
        >
          <div className="min-w-0 flex-1" aria-live="polite">
            <p
              className={cn(
                'truncate font-semibold text-lg leading-snug',
                expanded && 'md:whitespace-normal md:text-3xl md:leading-tight'
              )}
            >
              {track.title}
            </p>
            <p className="truncate text-nct-muted text-sm">
              {status === 'error' ? t('error') : track.artist}
            </p>
          </div>
          <button
            type="button"
            aria-label={expanded ? t('collapse') : t('expand')}
            onClick={() => setExpanded(!expanded)}
            className={cn(iconButton, '-mr-2 hidden md:block')}
          >
            {expanded ? (
              <Minimize2 className="size-5" />
            ) : (
              <Maximize2 className="size-5" />
            )}
          </button>
        </div>

        <ul
          className={cn(
            '-mx-2 aspect-5/4 overflow-y-auto',
            !showPlaylist && 'hidden',
            expanded &&
              'md:col-start-2 md:row-start-2 md:block md:aspect-auto md:min-h-0'
          )}
        >
          {MUSIC_TRACKS.map((item, i) => (
            <li key={item.src}>
              <button
                type="button"
                aria-current={i === index}
                onClick={() => playTrack(i)}
                className={cn(
                  'w-full rounded-lg px-2 py-2.5 text-left text-sm transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white focus-visible:-outline-offset-2',
                  expanded && 'md:text-base',
                  i === index && 'font-semibold text-nct-amber'
                )}
              >
                {item.title}
              </button>
            </li>
          ))}
        </ul>

        <div
          className={cn(
            'flex items-center gap-3 text-sm tabular-nums',
            expanded && 'md:col-start-2 md:row-start-3'
          )}
        >
          <span>{formatTime(position)}</span>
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
            style={fillStyle(progress)}
            className={cn(styles.range, 'h-8 min-w-0 flex-1')}
          />
          <span>{formatTime(duration)}</span>
        </div>

        <div className={cn(expanded && 'md:col-start-2 md:row-start-4')}>
          <div
            className={cn(
              'flex items-center justify-between',
              expanded && 'md:justify-center'
            )}
          >
            <button
              type="button"
              aria-label={t('playlist')}
              aria-pressed={showPlaylist}
              onClick={() => setShowPlaylist(!showPlaylist)}
              className={cn(
                iconButton,
                showPlaylist && 'text-nct-amber',
                expanded && 'md:hidden'
              )}
            >
              <ListMusic className="size-5" />
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={t('previous')}
                onClick={() => playTrack(index - 1)}
                className={iconButton}
              >
                <SkipBack className="size-5 fill-current" />
              </button>
              <button
                type="button"
                aria-label={playing ? t('pause') : t('play')}
                disabled={status === 'loading'}
                onClick={togglePlay}
                className="rounded-full bg-nct-amber p-4 text-nct-navy transition hover:bg-nct-amber-light focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2 active:scale-95"
              >
                {status === 'loading' ? (
                  <Loader2 className="size-6 animate-spin" />
                ) : playing ? (
                  <Pause className="size-6 fill-current" />
                ) : (
                  <Play className="size-6 fill-current" />
                )}
              </button>
              <button
                type="button"
                aria-label={t('next')}
                onClick={() => playTrack(index + 1)}
                className={iconButton}
              >
                <SkipForward className="size-5 fill-current" />
              </button>
            </div>
            <button
              type="button"
              aria-label={t('volume')}
              aria-pressed={showVolume}
              onClick={() => setShowVolume(!showVolume)}
              className={cn(
                iconButton,
                showVolume && 'text-nct-amber',
                expanded && 'md:hidden'
              )}
            >
              <Volume2 className="size-5" />
            </button>
          </div>
          <div
            className={cn(
              'mt-3 flex items-center gap-3',
              !showVolume && 'hidden',
              expanded && 'md:flex'
            )}
          >
            <Volume2 className="size-5 shrink-0" />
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
              className={cn(styles.range, 'h-8 min-w-0 flex-1')}
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
