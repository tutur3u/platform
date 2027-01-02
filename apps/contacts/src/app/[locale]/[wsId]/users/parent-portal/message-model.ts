import {
  MESSAGE_LIMITS,
  type MessageContent,
} from '@tuturuuu/users-core/lib/message-content';
import { NO_CLASS } from './class-api';
import { plain } from './class-model';
import type { MessagePeople, MessagePerson, SentMessage } from './message-api';

/** Whom a message is for. Classes are looked up again when it is sent. */
export type Audience = {
  everyone: boolean;
  classIds: string[];
  parentIds: string[];
};

export const NOBODY: Audience = {
  everyone: false,
  classIds: [],
  parentIds: [],
};

export type OpenMessage = {
  /** A draft's own ID, kept for its message, or the ID of a sent message. */
  id: string;
  /** 0 until the draft is saved. */
  revision: number;
  title: string;
  /** The plain text of the message. */
  body: string;
  /** Its formatted text and files; null when the plain text says it all. */
  content?: MessageContent | null;
  /** The editor holds something a message cannot have, such as too many files. */
  unsupported?: boolean;
  audience: Audience;
  /** Has changes that are not saved. */
  dirty: boolean;
  /** Set once sent: its words are fixed and it can go to more parents. */
  sent?: SentMessage;
};

/** Words that would be lost by leaving. */
export const isUnsaved = ({ body, dirty, title, unsupported }: OpenMessage) =>
  dirty && (unsupported === true || title.trim() !== '' || body.trim() !== '');

/** Why the words cannot be saved as they are. */
export const problemOf = ({
  body,
  unsupported,
}: OpenMessage): 'unsupported' | 'too_long' | null =>
  unsupported
    ? 'unsupported'
    : body.trim().length > MESSAGE_LIMITS.text
      ? 'too_long'
      : null;

export type Target = 'everyone' | { classId: string } | { parentId: string };

const inClass = (person: MessagePerson, classId: string) =>
  classId === NO_CLASS
    ? person.classIds.length === 0
    : person.classIds.includes(classId);

/** The verified parents a line of the list stands for. */
export function parentsOf({ people }: MessagePeople, target: Target) {
  return new Set(
    people
      .filter(
        (person) =>
          person.ready &&
          (target === 'everyone' ||
            ('classId' in target
              ? inClass(person, target.classId)
              : person.parentId === target.parentId))
      )
      .map((person) => person.parentId)
  );
}

/** Every verified parent the choice covers now. */
export function covered(audience: Audience, directory: MessagePeople) {
  if (audience.everyone) return parentsOf(directory, 'everyone');
  const chosen = new Set(audience.parentIds);
  return new Set(
    directory.people
      .filter(
        (person) =>
          person.ready &&
          (chosen.has(person.parentId) ||
            audience.classIds.some((id) => person.classIds.includes(id)))
      )
      .map((person) => person.parentId)
  );
}

/** Who would get the message now and does not have it yet. */
export function reached(audience: Audience, directory: MessagePeople) {
  const parents = covered(audience, directory);
  for (const { parentId } of directory.received) parents.delete(parentId);
  return parents;
}

/**
 * Ticks or clears one line. A class stays chosen as a class while all of its
 * parents are; clearing one of them leaves the others chosen one by one.
 */
export function choose(
  audience: Audience,
  directory: MessagePeople,
  target: Target,
  on: boolean
): Audience {
  if (target === 'everyone') return on ? { ...NOBODY, everyone: true } : NOBODY;
  if (on && audience.everyone) return audience;
  const parents = covered(audience, directory);
  for (const id of parentsOf(directory, target)) {
    if (on) parents.add(id);
    else parents.delete(id);
  }
  const classes = new Set(
    audience.everyone
      ? directory.classes.map(({ id }) => id)
      : audience.classIds
  );
  if ('classId' in target && target.classId !== NO_CLASS) {
    if (on) classes.add(target.classId);
    else classes.delete(target.classId);
  }
  const classIds = [...classes].filter((classId) => {
    const members = parentsOf(directory, { classId });
    return members.size > 0 && [...members].every((id) => parents.has(id));
  });
  const byClass = covered({ ...NOBODY, classIds }, directory);
  return {
    everyone: false,
    classIds,
    parentIds: [...parents].filter((id) => !byClass.has(id)),
  };
}

export type PeopleGroup = {
  id: string;
  name: string | null;
  /** Its own name matches the search, so all of its parents are listed. */
  whole: boolean;
  people: MessagePerson[];
};

/** Classes with their parents, narrowed by a parent, student or class name. */
export function groupPeople(
  { classes, people }: MessagePeople,
  search: string
): PeopleGroup[] {
  const needle = plain(search.trim());
  return [...classes, { id: NO_CLASS, name: null }]
    .map(({ id, name }) => {
      const members = people.filter((person) => inClass(person, id));
      const whole = plain(name).includes(needle);
      return {
        id,
        name,
        whole,
        people: whole
          ? members
          : members.filter(
              (person) =>
                plain(person.parentName).includes(needle) ||
                plain(person.childName).includes(needle)
            ),
      };
    })
    .filter((group) => group.people.length > 0);
}
