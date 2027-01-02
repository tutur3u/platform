import { describe, expect, it } from 'vitest';
import {
  contentOfText,
  isPlainMessage,
  type MessageBlock,
  messageLink,
  messageText,
  parseMessageContent,
  youTubeVideoId,
} from './message-content';

const id = '7a000000-0000-4000-8000-000000000003';
const doc = (...content: unknown[]) => ({ type: 'doc', content });
const text = (value: string, ...marks: unknown[]) => ({
  type: 'text',
  text: value,
  ...(marks.length > 0 && { marks }),
});
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const media = (kind = 'image', mediaId = id) => ({
  type: 'media',
  attrs: { mediaId, kind, width: 800, height: 600 },
});
const youtube = { type: 'youtube', attrs: { videoId: 'dQw4w9WgXcQ' } };
const nested = (depth: number): unknown =>
  depth === 0
    ? p(text('deep'))
    : {
        type: 'bulletList',
        content: [{ type: 'listItem', content: [nested(depth - 1)] }],
      };

describe('message content', () => {
  const full = doc(
    { type: 'heading', attrs: { level: 2 }, content: [text('Trip')] },
    p(
      text('Bring '),
      text('water', { type: 'bold' }, { type: 'underline' }),
      { type: 'hardBreak' },
      text('map', { type: 'link', attrs: { href: 'https://example.test/' } })
    ),
    media(),
    {
      type: 'orderedList',
      attrs: { start: 2 },
      content: [
        { type: 'listItem', content: [p(text('Hat')), nested(1)] },
        { type: 'listItem', content: [p(text('Shoes'))] },
      ],
    },
    media('video'),
    youtube
  );

  it('keeps what a message may have and reads it as plain text', () => {
    const content = parseMessageContent(full);
    expect(content).toEqual(full);
    expect(content && isPlainMessage(content)).toBe(false);
    expect(content && messageText(content)).toBe(
      [
        'Trip',
        'Bring water',
        'map',
        '[Hình ảnh]',
        '2. Hat',
        '  • deep',
        '3. Shoes',
        '[Video]',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      ].join('\n')
    );
  });

  it('drops editor attributes and empty lines around the message', () => {
    const content = parseMessageContent(
      doc(
        p(),
        {
          ...p(
            text('a', {
              type: 'link',
              attrs: { href: 'https://example.test', target: '_blank' },
            })
          ),
          attrs: { onclick: 'x' },
        },
        p(text('  '))
      )
    );
    expect(content).toEqual(
      doc(
        p(text('a', { type: 'link', attrs: { href: 'https://example.test/' } }))
      )
    );
  });

  it.each([
    ['another document', { type: 'page', content: [] }],
    ['an unknown node', doc({ type: 'iframe', attrs: { src: 'x' } })],
    ['an unknown mark', doc(p(text('a', { type: 'code' })))],
    [
      'a script link',
      doc(
        p(text('a', { type: 'link', attrs: { href: 'javascript:alert(1)' } }))
      ),
    ],
    ['a file without an ID', doc(media('image', 'x'))],
    ['another kind of file', doc(media('audio'))],
    ['a made-up YouTube ID', doc({ type: 'youtube', attrs: { videoId: '"' } })],
    ['an eleventh image', doc(...Array(11).fill(media()))],
    ['a second video', doc(media('video'), media('video'))],
    ['a list that is too deep', doc(nested(8))],
    [
      'a file in a list',
      doc({
        type: 'bulletList',
        content: [{ type: 'listItem', content: [media()] }],
      }),
    ],
    ['nothing at all', null],
  ])('refuses %s', (_, value) => {
    expect(parseMessageContent(value)).toBeNull();
  });

  it('opens plain text and gives the same text back', () => {
    const content = contentOfText('Hello\n\nClosed on Friday.');
    expect(content.content).toHaveLength(3);
    expect(isPlainMessage(content)).toBe(true);
    expect(messageText(content)).toBe('Hello\n\nClosed on Friday.');
    expect(parseMessageContent(content)).toEqual(content);
    expect(content.content[1]).toEqual({
      type: 'paragraph',
    } satisfies MessageBlock);
  });

  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', 'dQw4w9WgXcQ'],
    ['youtu.be/dQw4w9WgXcQ?si=abc', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtube.com/live/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtube.com.example.test/watch?v=dQw4w9WgXcQ', null],
    ['https://www.youtube.com/@channel', null],
    ['not a link', null],
  ])('reads the YouTube video of %s', (value, videoId) => {
    expect(youTubeVideoId(value)).toBe(videoId);
  });

  it('takes web, mail and phone links only', () => {
    expect(messageLink('tel:+84900000000')).toBe('tel:+84900000000');
    expect(messageLink('file:///etc/hosts')).toBeNull();
    expect(messageLink('example')).toBeNull();
  });
});
