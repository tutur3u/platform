import type { JSONContent } from '../../components/formatted-text';

/** The note that is open. `key` tells one from the next, also before the first save. */
interface Sheet {
  key: number;
  title: string;
  page: JSONContent | null;
  archived: boolean;
  locked: boolean;
  at: number;
}
export const NOTHING: Sheet = {
  key: 0,
  title: '',
  page: null,
  archived: false,
  locked: false,
  at: 0,
};

/** Locked on the web: the text stands there encrypted, and only the web can open it. */
export function isLocked(content: string): boolean {
  try {
    return Boolean((JSON.parse(content) as JSONContent).attrs?.tuturuuuLock);
  } catch {
    return false;
  }
}
