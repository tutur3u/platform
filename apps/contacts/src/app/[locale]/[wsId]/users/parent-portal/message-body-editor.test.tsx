import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { MessageContent } from '@tuturuuu/users-core/lib/message-content';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageBodyEditor } from './message-body-editor';
import { MessageFileError } from './message-file';
import { MessageFilesProvider } from './message-files';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: toastError } }));

const id = (n: number) => `8d000000-0000-4000-8000-00000000000${n}`;
const changed = vi.fn();
const upload = vi.fn();
const words = () => changed.mock.lastCall?.[0];

function Editor({
  body,
  content,
}: {
  body: string;
  content: MessageContent | null;
}) {
  const [now, setNow] = useState({ body, content });
  return (
    <MessageFilesProvider files={{ shown: {}, pending: false }}>
      <span id="label">Message</span>
      <MessageBodyEditor
        body={now.body}
        content={now.content}
        disabled={false}
        labelledBy="label"
        onChange={(next) => {
          changed(next);
          setNow((all) => ({ ...all, ...next }));
        }}
        upload={upload}
      />
    </MessageFilesProvider>
  );
}
async function start(body = '', content: MessageContent | null = null) {
  render(<Editor body={body} content={content} />);
  return screen.findByRole('textbox', { name: 'Message' });
}
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const pick = (...files: File[]) =>
  act(async () => {
    fireEvent.change(screen.getByTestId('message-file'), { target: { files } });
  });
const image = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
const video = new File(['x'], 'a.mp4', { type: 'video/mp4' });

describe('the editor of a message', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    // jsdom has no layout, which ProseMirror asks for when it scrolls.
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect = () => new DOMRect();
  });

  it('opens plain text without changing it, and formats it', async () => {
    const box = await start('Hello\nBye');
    expect(box.textContent).toBe('HelloBye');
    expect(changed).not.toHaveBeenCalled();
    press('messages.format.heading');
    await waitFor(() =>
      expect(words()).toMatchObject({
        body: 'Hello\nBye',
        content: { content: [{ type: 'heading' }, { type: 'paragraph' }] },
      })
    );
    press('messages.format.heading');
    // Without formatting there is only plain text to store again.
    await waitFor(() => expect(words().content).toBeNull());
  });

  it('puts images where the cursor is, in the order they were chosen', async () => {
    let n = 0;
    upload.mockImplementation(async (_, place) => {
      place(id(++n), { width: 8, height: 6 });
    });
    await start('Before');
    await pick(image, image);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    expect(words().body).toBe('Before\n[Hình ảnh]\n[Hình ảnh]');
    expect(
      words().content.content.flatMap(
        (node: { attrs?: { mediaId: string } }) =>
          node.attrs ? [node.attrs.mediaId] : []
      )
    ).toEqual([id(1), id(2)]);
    fireEvent.click(
      screen.getAllByRole('button', { name: 'messages.media.remove' })[0]!
    );
    await waitFor(() => expect(words().body).toBe('Before\n[Hình ảnh]'));
  });

  it('takes a file out again when its upload fails', async () => {
    upload.mockImplementation(async (_, place) => {
      const undo = place(id(1), { width: 8, height: 6 });
      await Promise.resolve();
      undo();
      throw new MessageFileError('storage_full');
    });
    await start('Before');
    await pick(image);
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('messages.media.storage_full')
    );
    expect(words()).toMatchObject({ body: 'Before', content: null });
  });

  it('takes one video and says so', async () => {
    upload.mockImplementation(async (_, place) => {
      place(id(1), { width: 8, height: 6 });
    });
    await start();
    await pick(video);
    await waitFor(() => expect(words()?.body).toBe('[Video]'));
    await pick(video);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith('messages.media.video_limit');
  });

  it('adds a YouTube video by its link, and nothing for another link', async () => {
    await start();
    press('messages.media.video');
    const field = await screen.findByLabelText('messages.media.youtube');
    fireEvent.change(field, { target: { value: 'https://example.test/v' } });
    press('messages.format.insert');
    expect(screen.getByRole('alert').textContent).toBe(
      'messages.media.bad_youtube'
    );
    expect(changed).not.toHaveBeenCalled();
    fireEvent.change(field, {
      target: { value: 'https://youtu.be/dQw4w9WgXcQ' },
    });
    press('messages.format.insert');
    await waitFor(() =>
      expect(words()?.body).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    );
  });

  it('opens a saved message with its files', async () => {
    const box = await start('Hi', {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Hi', marks: [{ type: 'bold' }] }],
        },
        { type: 'youtube', attrs: { videoId: 'dQw4w9WgXcQ' } },
      ],
    });
    expect(box.querySelector('strong')?.textContent).toBe('Hi');
    await screen.findByRole('link', { name: 'messages.media.youtube_open' });
    expect(changed).not.toHaveBeenCalled();
  });
});
