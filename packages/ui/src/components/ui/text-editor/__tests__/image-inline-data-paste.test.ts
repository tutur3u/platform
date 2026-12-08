import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { MAX_TASK_DESCRIPTION_LENGTH } from '@tuturuuu/utils/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomImage } from '../image-extension';

vi.mock('../media-utils', async () => {
  const actual = await vi.importActual('../media-utils');
  return {
    ...actual,
    getImageDimensions: vi
      .fn()
      .mockResolvedValue({ width: 1170, height: 2532 }),
  };
});

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

const ONE_MEGABYTE = 1024 * 1024;
const UPLOADED = 'https://tuturuuu.com/api/storage/screenshot.png';
const dataUrl = `data:image/png;base64,${btoa('a'.repeat(ONE_MEGABYTE))}`;
const editors: Editor[] = [];

function createEditor(
  onImageUpload?: (file: File) => Promise<string>,
  content?: object
) {
  const editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: [StarterKit, CustomImage({ onImageUpload })],
    content,
  });
  editors.push(editor);
  return editor;
}

// jsdom has no ClipboardEvent, which `pasteHTML` constructs by default.
function paste(editor: Editor, html: string) {
  editor.view.pasteHTML(html, new Event('paste') as ClipboardEvent);
}

let previews = 0;
// jsdom implements no object URLs.
globalThis.URL.createObjectURL = () => `blob:preview-${++previews}`;

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.innerHTML = '';
});

describe('pasting HTML that carries an inline image', () => {
  it('uploads it, saves only the URL and shows it again after reload', async () => {
    const onImageUpload = vi.fn(async (_file: File) => UPLOADED);
    const editor = createEditor(onImageUpload);

    paste(editor, `<p>Before</p><img src="${dataUrl}">`);
    expect(JSON.stringify(editor.getJSON())).not.toContain('data:image');

    await vi.waitFor(() =>
      expect(JSON.stringify(editor.getJSON())).toContain(UPLOADED)
    );
    expect(onImageUpload).toHaveBeenCalledTimes(1);
    expect(onImageUpload.mock.calls[0]?.[0]).toMatchObject({
      size: ONE_MEGABYTE,
      type: 'image/png',
    });

    const saved = JSON.stringify(editor.getJSON());
    expect(saved).toContain('Before');
    expect(saved).not.toContain('data:image');
    expect(saved.length).toBeLessThan(MAX_TASK_DESCRIPTION_LENGTH);

    const reloaded = createEditor(onImageUpload, JSON.parse(saved));
    expect(reloaded.view.dom.querySelector('img')?.getAttribute('src')).toBe(
      UPLOADED
    );
  });

  it('keeps the inline image out of a document that cannot upload', async () => {
    const editor = createEditor();

    paste(editor, `<p>Before</p><img src="${dataUrl}">`);

    const saved = JSON.stringify(editor.getJSON());
    expect(saved).toContain('Before');
    expect(saved).not.toContain('data:image');
    await vi.waitFor(() =>
      expect(editor.view.dom.querySelector('img')).toBeNull()
    );
  });

  it('leaves an image that already has a URL alone', () => {
    const onImageUpload = vi.fn(async (_file: File) => UPLOADED);
    const editor = createEditor(onImageUpload);

    paste(editor, `<img src="${UPLOADED}">`);

    expect(JSON.stringify(editor.getJSON())).toContain(UPLOADED);
    expect(onImageUpload).not.toHaveBeenCalled();
  });

  it('keeps the pasted structure and places each image where it was', async () => {
    let uploads = 0;
    const editor = createEditor(async () => `${UPLOADED}?${++uploads}`);
    editor.commands.setContent('<p>Hello world</p>');
    editor.commands.setTextSelection(7);

    paste(
      editor,
      `<h1>Title</h1><img src="${dataUrl}"><blockquote><img src="${dataUrl}"></blockquote><p>After</p>`
    );

    await vi.waitFor(() =>
      expect(JSON.stringify(editor.getJSON())).not.toContain('blob:')
    );
    expect(() => editor.state.doc.check()).not.toThrow();
    const html = editor.getHTML();
    const order = ['Title', `${UPLOADED}?1`, `${UPLOADED}?2`, 'After', 'world'];
    const positions = order.map((part) => html.indexOf(part));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(positions).not.toContain(-1);
  });

  it('removes the preview when the upload fails', async () => {
    const editor = createEditor(async () => {
      throw new Error('offline');
    });

    paste(editor, `<p>Before</p><img src="${dataUrl}">`);

    await vi.waitFor(() =>
      expect(editor.view.dom.querySelector('img[src^="blob:"]')).toBeNull()
    );
    expect(JSON.stringify(editor.getJSON())).not.toContain('blob:');
    expect(editor.getText()).toContain('Before');
  });

  it('reads the address the browser parses, not the markup', async () => {
    const onImageUpload = vi.fn(async (_file: File) => UPLOADED);
    const editor = createEditor(onImageUpload);

    paste(
      editor,
      `<img alt="a > b" src=${dataUrl}><img alt='x src="data:image/png;base64,!"' src="${UPLOADED}">`
    );

    await vi.waitFor(() =>
      expect(JSON.stringify(editor.getJSON())).not.toContain('blob:')
    );
    expect(onImageUpload).toHaveBeenCalledTimes(1);
    expect(
      editor.view.dom.querySelectorAll(`img[src="${UPLOADED}"]`)
    ).toHaveLength(2);
    // The second image's alt text names a data URL; no address does.
    expect(JSON.stringify(editor.getJSON())).not.toContain('"src":"data:');
  });
});
