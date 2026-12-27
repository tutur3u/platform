import {
  type JSONContent,
  textSchema,
  toPage,
} from '../../components/formatted-text';
import { asKept, type Opened } from '../../office/forms';

/** What is written in a document: the JSON of the web's editor. */
export interface DocText {
  /** What the editor begins with. Missing for a text that came from it. */
  readonly page?: JSONContent;
  /** The whole text as it is stored, worked out when somebody first needs it. */
  readonly json: () => string;
}

const BLANK = '{"type":"doc","content":[]}';
const schema = textSchema();

/** `read` has to give the same text whenever it is called. */
export function written(read: () => string): DocText {
  let text: string | undefined;
  return {
    json: () => {
      text ??= read();
      return text;
    },
  };
}

/** A text that the page can't show is never opened, so it is never written over. */
export function openDoc(text: string): Opened<DocText> {
  try {
    const { attrs } = JSON.parse(text) as JSONContent;
    // Locked on the web: it stands there encrypted, and only the web can open it.
    if (attrs?.tuturuuuLock) return { is: 'locked' };
  } catch {
    return { is: 'broken' };
  }
  const page = toPage(text, schema);
  return page
    ? { is: 'good', content: { page, json: () => text } }
    : { is: 'broken' };
}

export function newDoc(): DocText {
  const page = toPage(BLANK, schema);
  if (!page) throw new Error('The editor knows no empty page');
  return { page, json: () => BLANK };
}

/** With each text as the store keeps it, so that a page knows its own words again after a lost answer. */
export const docMark = (text: DocText) =>
  JSON.stringify(JSON.parse(text.json()), (_name, value: unknown) =>
    typeof value === 'string' ? asKept(value) : value
  );
export const isDocBlank = (text: DocText) => text.json() === BLANK;
