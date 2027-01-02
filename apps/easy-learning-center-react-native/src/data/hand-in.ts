import { isRecord, type Json, optionalDate } from './models';

/** What a homework question asks families to hand in, and their answers. */
export const fileKinds = ['image', 'video', 'audio', 'pdf'] as const;
export type FileKind = (typeof fileKinds)[number];

const MB = 1024 * 1024;
/** The server takes no other files. */
export const fileRules: Record<FileKind, { types: string[]; bytes: number }> = {
  image: { types: ['image/jpeg', 'image/png'], bytes: 10 * MB },
  video: { types: ['video/mp4', 'video/quicktime'], bytes: 100 * MB },
  audio: { types: ['audio/mp4'], bytes: 20 * MB },
  pdf: { types: ['application/pdf'], bytes: 20 * MB },
};
export const TEXT_LIMIT = 2000;
const AUDIO_MINUTES = 10;

export type FileAsk = {
  min: number;
  max: number;
  types: string[];
  /** The length of one video or recording. */
  minutes: number | null;
};
export type HandIn = {
  files: Partial<Record<FileKind, FileAsk>>;
  text: { required: boolean } | null;
};

export type Answer = { files: string[]; text: string };
/** By question. */
export type Answers = Record<string, Answer>;
export const noAnswer: Answer = { files: [], text: '' };

export type HandedFile = {
  id: string;
  itemId: string;
  kind: FileKind;
  seconds: number | null;
  /** Null when the center's storage cannot give the file now. */
  url: string | null;
};

/** A file chosen on this phone. */
export type PickedFile = {
  uri: string;
  type: string;
  size: number;
  seconds: number | null;
};

const whole = (value: unknown, otherwise: number) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : otherwise;

function parseAsk(kind: FileKind, json: Json): FileAsk {
  const { types } = fileRules[kind];
  const listed = json.types;
  const max = Math.max(1, whole(json.max, 1));
  return {
    min: Math.min(whole(json.min, 1), max),
    max,
    types: Array.isArray(listed)
      ? types.filter((type) => listed.includes(type))
      : types,
    minutes:
      kind === 'audio'
        ? AUDIO_MINUTES
        : kind === 'video'
          ? Math.max(1, whole(json.minutes, 3))
          : null,
  };
}

/** Null when this version of the app can hand in nothing for the question. */
export function parseHandIn(value: unknown): HandIn | null {
  if (!isRecord(value)) return null;
  const files: HandIn['files'] = {};
  for (const kind of fileKinds) {
    const ask = value[kind];
    if (isRecord(ask)) files[kind] = parseAsk(kind, ask);
  }
  const text = isRecord(value.text)
    ? { required: value.text.required === true }
    : null;
  return text || Object.keys(files).length > 0 ? { files, text } : null;
}

/** Why a chosen file cannot be handed in, or null when it can. */
export function refusalOf(
  kind: FileKind,
  ask: FileAsk,
  { seconds, size, type }: PickedFile
): 'type' | 'size' | 'length' | null {
  if (!ask.types.includes(type)) return 'type';
  // A phone rounds the length of a recording it stopped at the limit.
  if (ask.minutes && seconds && seconds > ask.minutes * 60 + 2) return 'length';
  return size > fileRules[kind].bytes ? 'size' : null;
}

export type Missing = {
  number: number;
  part: FileKind | 'text';
  count: number;
};

/** The required parts an answer still lacks, by the question's number. */
export function missingParts(
  questions: readonly { id: string; handIn: HandIn | null }[],
  answers: Answers,
  kindOf: (fileId: string) => FileKind | undefined
): Missing[] {
  return questions.flatMap(({ handIn, id }, index): Missing[] => {
    if (!handIn) return [];
    const number = index + 1;
    const { files, text } = answers[id] ?? noAnswer;
    const missing = fileKinds.flatMap((part): Missing[] => {
      const need = handIn.files[part]?.min ?? 0;
      const count = need - files.filter((file) => kindOf(file) === part).length;
      return count > 0 ? [{ number, part, count }] : [];
    });
    return handIn.text?.required && text.trim() === ''
      ? [...missing, { number, part: 'text', count: 1 }]
      : missing;
  });
}

export const isEmpty = (answers: Answers) =>
  Object.values(answers).every(
    ({ files, text }) => files.length === 0 && text.trim() === ''
  );

/** As the server compares them: no blank answers, no spaces around words. */
export function tidy(answers: Answers): Answers {
  return Object.fromEntries(
    Object.entries(answers).flatMap(([id, { files, text }]) => {
      const answer = { files, text: text.trim() };
      return isEmpty({ id: answer }) ? [] : [[id, answer]];
    })
  );
}

/** What the teacher said of one answer. */
export type Mark = {
  /** False asks for the question to be done again. */
  passed: boolean;
  score: number | null;
  comment: string | null;
};
/** By question. */
export type Marks = Record<string, Mark>;

export function parseMarks(value: unknown): Marks {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([id, mark]) =>
      isRecord(mark) && typeof mark.passed === 'boolean'
        ? [
            [
              id,
              {
                passed: mark.passed,
                score: typeof mark.score === 'number' ? mark.score : null,
                comment: typeof mark.comment === 'string' ? mark.comment : null,
              },
            ],
          ]
        : []
    )
  );
}

/** Null too where the server does not return homework. */
export const parseReturnedAt = (json: Json): Date | null =>
  json.returnedAt === undefined ? null : optionalDate(json, 'returnedAt');

export type HandInStatus =
  | 'notHandedIn'
  | 'handedIn'
  | 'handedInLate'
  | 'passed'
  | 'redo';

export type HandInStanding = {
  deadline: Date | null;
  submittedAt: Date | null;
  /** When the teacher last returned it. */
  returnedAt: Date | null;
  /** A question did not pass yet. */
  redo: boolean;
};

/** Whether the teacher returned the work that was handed in last. */
export const isReturned = ({
  returnedAt,
  submittedAt,
}: Pick<HandInStanding, 'returnedAt' | 'submittedAt'>) =>
  returnedAt !== null && submittedAt !== null && returnedAt >= submittedAt;

export function handInStatus(work: HandInStanding): HandInStatus {
  const { deadline, redo, returnedAt, submittedAt } = work;
  if (!submittedAt) return 'notHandedIn';
  if (isReturned(work)) return redo ? 'redo' : 'passed';
  // Work that is done again is not late.
  return !returnedAt && deadline && submittedAt > deadline
    ? 'handedInLate'
    : 'handedIn';
}
