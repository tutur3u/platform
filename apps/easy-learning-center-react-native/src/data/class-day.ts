import {
  type Answers,
  fileKinds,
  type HandedFile,
  type HandIn,
  type Marks,
  parseHandIn,
  parseMarks,
  parseReturnedAt,
} from './hand-in';
import {
  blocksOf,
  fileLinks,
  isFileLink,
  type MessageBlock,
  plainBlocks,
} from './message';
import {
  FormatError,
  isRecord,
  type Json,
  optionalDate,
  optionalString,
  requireList,
  requireString,
} from './models';

export type Question = {
  id: string;
  title: string;
  blocks: MessageBlock[];
  /** Null when nothing is handed in for it. */
  handIn: HandIn | null;
};

/** One class day with its formatting, and the child's work for it. */
export type ClassDay = {
  id: string;
  /** Null when the lesson's summary has no formatting. */
  content: MessageBlock[] | null;
  note: MessageBlock[];
  deadline: Date | null;
  homework: Question[];
  /** Counts the saves, so two phones never overwrite each other. */
  version: number;
  draft: Answers | null;
  answers: Answers | null;
  submittedAt: Date | null;
  /** From the last time it was returned. */
  marks: Marks;
  returnedAt: Date | null;
  files: HandedFile[];
};

function parseAnswers(json: Json, key: string): Answers | null {
  const value = json[key];
  if (value === null) return null;
  if (!isRecord(value)) throw new FormatError(key);
  return Object.fromEntries(
    Object.entries(value).map(([id, answer]) => {
      if (
        !isRecord(answer) ||
        typeof answer.text !== 'string' ||
        !Array.isArray(answer.files)
      ) {
        throw new FormatError(key);
      }
      return [id, { text: answer.text, files: answer.files.map(String) }];
    })
  );
}

const parseFile = (json: Json): HandedFile[] => {
  const kind = fileKinds.find((known) => known === json.kind);
  if (!kind) return [];
  return [
    {
      id: requireString(json, 'id'),
      itemId: requireString(json, 'itemId'),
      kind,
      seconds: typeof json.seconds === 'number' ? json.seconds : null,
      url: isFileLink(json.url) ? json.url : null,
    },
  ];
};

export function parseVersion(json: Json): number {
  const { version } = json;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new FormatError('version');
  }
  return version;
}

export function parseClassDay(json: Json): ClassDay {
  if (!isRecord(json.day)) throw new FormatError('day');
  const { day } = json;
  const links = fileLinks(day);
  const written = (content: unknown, text: string | null) => {
    const blocks = isRecord(content) ? blocksOf(content.content, links) : [];
    return blocks.length > 0 ? blocks : text ? plainBlocks(text) : [];
  };
  const content = written(day.content, null);
  const note = isRecord(day.note) ? day.note : {};
  return {
    id: requireString(day, 'id'),
    content: content.length > 0 ? content : null,
    note: written(note.content, optionalString(note, 'text')),
    deadline: optionalDate(day, 'deadline'),
    homework: requireList(day, 'homework').map((item) => ({
      id: requireString(item, 'id'),
      title: requireString(item, 'title'),
      blocks: written(item.content, optionalString(item, 'description')),
      handIn: parseHandIn(item.handIn),
    })),
    version: parseVersion(day),
    draft: parseAnswers(day, 'draft'),
    answers: parseAnswers(day, 'answers'),
    submittedAt: optionalDate(day, 'submittedAt'),
    marks: parseMarks(day.review),
    returnedAt: parseReturnedAt(day),
    files: requireList(day, 'files').flatMap(parseFile),
  };
}

/** A question that passed is closed: its answer stays as it is. */
export const isClosed = ({ marks }: ClassDay, questionId: string) =>
  marks[questionId]?.passed === true;

/** Some of the work still has to pass. */
export const needsRedo = (day: ClassDay) =>
  day.homework.some(({ handIn, id }) => handIn && !isClosed(day, id));

export type SavedHomework = { version: number; submittedAt: Date | null };
export const parseSaved = (json: Json): SavedHomework => ({
  version: parseVersion(json),
  submittedAt: optionalDate(json, 'submittedAt'),
});
