import type { Answer, PageState } from '../main/this-mac/calls.ts';
import type { Event, Kind, List, Task } from '../main/this-mac/store.ts';
import type { LocalChoices } from '../shared/choices/calls.ts';
import type { OwnSidebar, SideEvent, SideList } from '../shared/side/list.ts';
import type { Language } from './dates.ts';
import type { Text } from './text.ts';

/** What the preload puts into this page, and nothing else. */
declare global {
  interface Window {
    readonly mac: {
      call(name: string, value: object): Promise<Answer>;
      onChange(run: () => void): void;
      onSave(run: (updating: boolean) => Promise<boolean>): void;
      readonly side: Pick<OwnSidebar, 'show' | 'onAsk' | 'onEvent'>;
    };
  }
}

type Row<T> = Omit<T, 'state'>;
/** Only of a planner with subtasks. */
type Family = {
  parent?: string | null;
  parentName?: string | null;
  /** Those right below it. */
  subtasks?: number;
  subtasksDone?: number;
};
export type TaskRow = Row<Task> & Family;
export type EventRow = Row<Event>;
/** As in a list: the long text is read only when the entry is opened. */
export type ListedTask = Omit<TaskRow, 'description'>;
export type ListedEvent = Omit<EventRow, 'description'> & {
  /** Only in a workspace: a word for the calendar outside that it came from. */
  origin?: string;
};
export type ListRow = Pick<List, 'id' | 'name' | 'status' | 'colour'> & {
  open: number;
};
export type TrashRow = {
  kind: Kind;
  id: string;
  name: string;
  deleted_at: number;
};
export type Screen = PageState['screen'];

export async function ask(name: string, value: object = {}): Promise<Answer> {
  try {
    return await window.mac.call(name, value);
  } catch {
    return { ok: false, why: 'failed' };
  }
}

/** For reading: what is there, or nothing. The app shows its own page then. */
export async function read<T>(
  name: string,
  value: object,
  otherwise: T
): Promise<T> {
  const answer = await ask(name, value);
  return answer.ok ? ((answer.value as T | null) ?? otherwise) : otherwise;
}

/** What every screen gets from the page around it. */
export type Page = {
  t: Text;
  language: Language;
  now(): Date;
  go(screen: Screen): void;
  /** Opens an entry on its own screen. */
  open(kind: 'task' | 'event', id: string): void;
  showList(id: string): void;
  newEvent(): void;
  showTrash(): void;
  /** As in Settings now. */
  choices(): LocalChoices;
  /** The list of the screen in front, for the sidebar of the window. */
  side(list: SideList): void;
};

/** One of Home, Tasks and Calendar. */
export type View = {
  /** The elements below the top row; the calendar brings a top row along. */
  parts(): HTMLElement[];
  /** Asks the store again and draws what it says. */
  refresh(): Promise<void>;
  /** False if something could not be saved, or is not added yet. */
  save(): Promise<boolean>;
  /** An unattended restart must never submit an unfinished form. */
  canUpdate(): boolean;
  /** Something was done in its list in the sidebar. */
  done?(event: SideEvent): void;
};
