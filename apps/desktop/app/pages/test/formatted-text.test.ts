import { describe, expect, test } from 'bun:test';
import { Editor } from '@tiptap/core';
import {
  colour,
  isWhole,
  mayLink,
  opens,
} from '../src/ui/components/formatted-text/clean';
import {
  extensions,
  textSchema,
} from '../src/ui/components/formatted-text/extensions';
import {
  isWritten,
  toPage,
  toStored,
} from '../src/ui/components/formatted-text/kept';

const schema = textSchema();
const p = (text: string, more: object = {}) => ({
  type: 'paragraph',
  content: [{ type: 'text', text, ...more }],
});
const doc = (...content: object[]) => ({ type: 'doc', content });
/** Opened, put into the editor's own form and stored again. */
const around = (stored: unknown) =>
  toStored(schema.nodeFromJSON(toPage(stored, schema)!).toJSON());

describe('the stored text', () => {
  test('parts this page does not know come back as they were', () => {
    for (const part of [
      {
        type: 'imageResize',
        attrs: { src: 'https://a.example/x.png', width: 480 },
      },
      {
        type: 'somethingNew',
        attrs: { deep: { er: [1, null] } },
        content: [p('x')],
      },
    ])
      expect(around(doc(part)).content![0]).toEqual(part);
    const mention = {
      type: 'mention',
      attrs: { userId: 'u', avatarUrl: 'https://a.example/f.png' },
    };
    expect(
      around(doc({ type: 'paragraph', content: [mention] })).content![0]!
        .content
    ).toEqual([mention]);
  });
  test('marks and values it does not know come back too', () => {
    const marks = [{ type: 'bold' }, { type: 'glow', attrs: { by: 3 } }];
    expect(
      around(doc(p('x', { marks }))).content![0]!.content![0]!.marks
    ).toEqual(marks);
    const task = {
      type: 'taskList',
      content: [
        {
          type: 'taskItem',
          attrs: { checked: 'indeterminate', due: 'x' },
          content: [p('x')],
        },
      ],
    };
    expect(around(doc(task)).content![0]!.content![0]!.attrs).toEqual({
      checked: 'indeterminate',
      due: 'x',
    });
  });
  test('a text cannot pass itself off as a part of ours', () => {
    const own = { type: 'keptBlock', attrs: { node: { type: 'doc' } } };
    expect(around(doc(own)).content![0]).toEqual(own);
    const more = { ...p('x'), attrs: { more: { type: 'x' } } };
    expect(around(doc(more)).content![0]!.attrs).toMatchObject({
      more: { type: 'x' },
    });
  });
  test('empty is stored as on the web', () => {
    for (const empty of [doc(), { type: 'doc' }, doc({ type: 'paragraph' })])
      expect(around(empty)).toEqual({ type: 'doc', content: [] });
  });
  test('what is not built like a text is not opened', () => {
    for (const wrong of [
      '{',
      null,
      'null',
      [],
      { type: 'paragraph' },
      doc({ type: 'heading', content: [p('x')] }),
      doc({ type: 'text', text: '' }),
    ]) {
      const page = toPage(wrong, schema);
      if (page) expect(toStored(page)).toEqual(wrong as never);
    }
    expect(toPage('{', schema)).toBeNull();
    expect(toPage({ type: 'paragraph' }, schema)).toBeNull();
  });
});

describe('what counts as written', () => {
  /** The same editor as on the page, only without a window. */
  function open(...content: object[]) {
    const heard = { updates: 0, saves: [] as object[] };
    const editor = new Editor({
      element: null,
      extensions: extensions(),
      content: toPage(doc(...content), schema)!,
      onUpdate: ({ editor: now, transaction }) => {
        heard.updates += 1;
        if (isWritten(transaction)) heard.saves.push(toStored(now.getJSON()));
      },
    });
    // It gets these only together with a window. One of them adds the last line.
    editor.view.updateState(
      editor.state.reconfigure({ plugins: editor.extensionManager.plugins })
    );
    /** What the editor sends itself when the text gets or loses the focus. */
    const send = (name: 'focus' | 'blur') =>
      editor.view.dispatch(
        editor.state.tr
          .setMeta(name, { event: {} })
          .setMeta('addToHistory', false)
      );
    return { editor, heard, send };
  }
  const heading = {
    type: 'heading',
    attrs: { level: 1 },
    content: [{ type: 'text', text: 'Trip' }],
  };
  test('the focus alone is no change, also from the title', () => {
    const { editor, heard, send } = open(heading);
    expect(heard.updates).toBe(0);
    send('focus');
    // The editor did add its last line, so this is the case that matters.
    expect(heard.updates).toBe(1);
    expect(editor.state.doc.childCount).toBe(2);
    send('blur');
    expect(heard.saves).toEqual([]);
    // Enter and the arrow in the title place the caret first.
    const title = open(heading);
    title.editor.commands.setTextSelection(0);
    title.send('focus');
    expect(title.heard.updates).toBe(1);
    expect(title.heard.saves).toEqual([]);
  });
  test('what is written right after it is saved whole', () => {
    const { editor, heard, send } = open(heading);
    send('focus');
    editor.view.dispatch(editor.state.tr.insertText('s', 5));
    editor.view.dispatch(
      editor.state.tr.insertText('Huế', editor.state.doc.content.size - 1)
    );
    expect(heard.saves.length).toBe(2);
    expect(heard.saves.at(-1)).toMatchObject(
      doc(
        { type: 'heading', content: [{ type: 'text', text: 'Trips' }] },
        p('Huế')
      )
    );
  });
});

describe('from outside', () => {
  test('a colour is only a colour', () => {
    for (const good of [
      'red',
      '#fff',
      '#A1B2C3',
      'rgb(1, 2, 3)',
      'var(--calendar-bg-red)',
    ])
      expect(colour(good)).toBe(good);
    for (const bad of [
      'url(https://a.example)',
      'red;background:url(x)',
      'var(--a, url(x))',
      'image-set("x")',
      '',
      3,
      null,
    ])
      expect(colour(bad)).toBeNull();
  });
  test('only websites and email are linked', () => {
    for (const good of [
      'https://a.example',
      'http://a.example',
      'mailto:a@b.example',
      'a.example/x',
    ])
      expect(mayLink(good)).toBe(true);
    for (const bad of [
      'javascript:alert(1)',
      'java\nscript:alert(1)',
      ' \u0001javascript:x',
      'data:text/html,x',
      'file:///etc/passwd',
      'vbscript:x',
      '//a.example',
      '#x',
      '',
      null,
    ])
      expect(mayLink(bad)).toBe(false);
  });
  test('only what the app lets out of its pages is opened', () => {
    expect(opens('https://a.example/x')).toBe(true);
    // These may stand in a text, but the app would do nothing with them.
    for (const stays of [
      'http://a.example/x',
      'mailto:a@b.example',
      'https://me:word@a.example',
    ]) {
      expect(isWhole(stays)).toBe(true);
      expect(opens(stays)).toBe(false);
    }
    for (const bad of [
      'a.example',
      'javascript:x',
      'file:///x',
      'https://',
      `https://a.example/${'x'.repeat(2_100)}`,
      null,
    ]) {
      expect(isWhole(bad)).toBe(false);
      expect(opens(bad)).toBe(false);
    }
  });
});
