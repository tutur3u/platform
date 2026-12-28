import { atom } from 'jotai';

export interface MusicTrack {
  title: string;
  artist: string;
  src: string;
}

/** Index of the song that is sounding, or null when nothing is. */
export const nowPlayingAtom = atom<number | null>(null);

// Add a song: put the MP3 in public/media/music and list it here.
// These are commercial recordings: get a licence before deploying them.
export const MUSIC_TRACKS: MusicTrack[] = [
  {
    title: 'Last Christmas',
    artist: 'Wham!',
    src: '/media/music/Wham_-Last-Christmas-_Official-Video_.mp3',
  },
  {
    title: 'All I Want for Christmas Is You',
    artist: 'Mariah Carey',
    src: '/media/music/All-I-Want-for-Christmas-Is-You.mp3',
  },
  {
    title: 'Snowman',
    artist: 'Sia',
    src: '/media/music/Sia-Snowman-_Official-Video_.mp3',
  },
];
