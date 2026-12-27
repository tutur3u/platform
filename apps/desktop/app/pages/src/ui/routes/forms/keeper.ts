import type { Kept } from './calls';
import { NotDone } from './not-done';

type Fields = Pick<Kept, 'title' | 'content'>;
const clean = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .toWellFormed();
/** A form as the store writes it: without control characters, and with one kind of line end. */
export const asKept = ({ title, content }: Fields): Fields => ({
  title: clean(title),
  content: JSON.stringify(
    JSON.parse(content, (_name, value) =>
      typeof value === 'string' ? clean(value) : value
    )
  ),
});
interface Store {
  read: (id: string) => Promise<Kept | null>;
  change: (
    id: string,
    seen: number,
    fields: Fields
  ) => Promise<{ changed_at: number }>;
}

/**
 * Saves one form again and again, and never over what somebody else wrote.
 * When the answer got lost, as when the app is locked, the form may be saved
 * or not. The next save looks first, so that its own text isn't taken for
 * another's.
 */
export function keeper(id: string, seen: number, { read, change }: Store) {
  let unsure: Fields | undefined;
  return async (fields: Fields) => {
    if (unsure) {
      const there = await read(id);
      const { title, content } = asKept(unsure);
      if (there?.title === title && there.content === content)
        seen = there.changed_at;
      unsure = undefined;
    }
    try {
      seen = (await change(id, seen, fields)).changed_at;
    } catch (error) {
      if (
        error instanceof NotDone &&
        (error.why === 'unknown' || error.why === 'failed')
      )
        unsure = fields;
      throw error;
    }
  };
}
