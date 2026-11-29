import { describe, expect, it } from 'vitest';
import { getYouTubeEmbedUrl } from './message-youtube';

const videoId = 'dQw4w9WgXcQ';
const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}`;

describe('YouTube chat link previews', () => {
  it.each([
    ['youtube.com', 'YOUTUBE.COM', '/watch?v='],
    ['www.youtube.com', 'www.YouTube.com', '/watch?v='],
    ['m.youtube.com', 'M.YouTube.COM', '/shorts/'],
    ['music.youtube.com', 'Music.YouTube.COM', '/embed/'],
    ['youtu.be', 'YouTu.Be', '/'],
  ])(
    'embeds videos from %s regardless of case or a trailing dot',
    (host, variant, path) => {
      expect(getYouTubeEmbedUrl(`https://${host}${path}${videoId}`)).toBe(
        embedUrl
      );
      expect(getYouTubeEmbedUrl(`https://${variant}${path}${videoId}`)).toBe(
        embedUrl
      );
      expect(getYouTubeEmbedUrl(`https://${variant}.${path}${videoId}`)).toBe(
        embedUrl
      );
    }
  );

  it.each(['youtube.com.evil.test', 'www.YouTube.com.evil.test.'])(
    'does not embed videos from %s',
    (host) => {
      expect(
        getYouTubeEmbedUrl(`https://${host}/watch?v=${videoId}`)
      ).toBeNull();
    }
  );
});
