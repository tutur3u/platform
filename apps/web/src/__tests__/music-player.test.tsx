import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import MusicPlayer from '@/components/layouts/MusicPlayer';
import NowPlaying from '@/components/layouts/NowPlaying';

const { howls } = vi.hoisted(() => ({ howls: [] as any[] }));

vi.mock('howler', () => ({
  Howl: class {
    unload = vi.fn();
    play = vi.fn(() => this.options.onplay());
    pause = vi.fn(() => this.options.onpause());
    seek = vi.fn(() => 0);
    once = vi.fn();
    playing = vi.fn(() => false);
    duration = () => 65;
    volume = () => 0.25;
    constructor(public options: any) {
      howls.push(this);
    }
  },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/components/layouts/music-tracks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  MUSIC_TRACKS: [
    { title: 'One', artist: 'A', src: '/1.mp3' },
    { title: 'Two', artist: 'B', src: '/2.mp3' },
  ],
}));

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

const currentSong = () =>
  document.querySelector('[aria-current="true"]')?.textContent;

afterEach(cleanup);

beforeEach(() => {
  howls.length = 0;
  render(<MusicPlayer />);
  click('open');
});

it('should autoplay at a quarter of full output, then pause and resume one song', () => {
  expect(howls).toHaveLength(1);
  expect(howls[0].options.volume).toBe(0.25);
  expect(howls[0].play).toHaveBeenCalledTimes(1);
  act(() => howls[0].options.onload());
  expect(screen.getByText('1:05')).toBeTruthy();
  click('pause');
  click('play');
  expect(howls).toHaveLength(1);
  expect(howls[0].play).toHaveBeenCalledTimes(2);
});

it('should start on the first interaction when autoplay is blocked', () => {
  act(() => howls[0].options.onplayerror());
  expect(screen.getByRole('button', { name: 'play' })).toBeTruthy();
  const [event, unlock] = howls[0].once.mock.calls[0];
  expect(event).toBe('unlock');
  act(() => unlock());
  expect(howls[0].play).toHaveBeenCalledTimes(2);
  // Already started by the play button: do not start a second copy.
  howls[0].playing.mockReturnValue(true);
  act(() => unlock());
  expect(howls[0].play).toHaveBeenCalledTimes(2);
});

it('should advance at the end of a song and wrap to the first', () => {
  act(() => howls[0].options.onend());
  expect(currentSong()).toBe('Two');
  expect(howls[0].unload).toHaveBeenCalled();
  expect(howls[1].options.volume).toBe(0.25);
  act(() => howls[1].options.onend());
  expect(currentSong()).toBe('One');
});

it('should wrap backwards and recover after a load error', () => {
  click('previous');
  expect(currentSong()).toBe('Two');
  act(() => howls[1].options.onloaderror());
  expect(screen.getByText('error')).toBeTruthy();
  click('play');
  expect(howls).toHaveLength(3);
});

it('should expand and shrink without interrupting the song', () => {
  click('expand');
  click('collapse');
  expect(screen.getByRole('button', { name: 'expand' })).toBeTruthy();
  expect(howls).toHaveLength(1);
  expect(howls[0].unload).not.toHaveBeenCalled();
});

it('should name the song in the hero only while it plays', async () => {
  render(<NowPlaying />);
  expect(screen.getByText('now-playing')).toBeTruthy();
  click('pause');
  await waitFor(() => expect(screen.queryByText('now-playing')).toBeNull());
  click('play');
  expect(screen.getByText('now-playing')).toBeTruthy();
});
