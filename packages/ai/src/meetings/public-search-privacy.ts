/**
 * Decides whether an explicit Meet question may be sent to public web search.
 * Every comparison runs on the same form: NFKC, without zero-width or bidi
 * controls, with mixed-script confusables folded to Latin and punctuation
 * treated as a word break.
 *
 * - Participant and workspace names match word by word, so a surname or given
 *   name alone blocks the search. For a name written with diacritics, an
 *   accented question word must match those diacritics: "năm", "mình" or "ảnh"
 *   do not match "Nguyễn Văn Nam", "Lê Minh" or "Trần Anh". A word typed
 *   without diacritics matches by its folded form, and a name written without
 *   any diacritics matches every accented form of its words.
 * - Room titles block any run of two or more consecutive title words, and any
 *   single title word on the sensitive-term list. Other single title words stay
 *   searchable because titles usually name the meeting's topic.
 * - Project names block their whole name, even a one-word name, and any two
 *   consecutive name words.
 * - Room text (chat and transcript) blocks any run of five consecutive words
 *   copied from it.
 * - Ticket keys of linked projects block a ticket reference of any key length,
 *   with up to three non-alphanumeric characters before the number ("AB-12",
 *   "ABC 7", "AB12", "AB·12"); a key of four or more characters also blocks
 *   alone.
 * - Emails, phone numbers (formatted, or nine or more digits joined by up to
 *   three dashes, spaces, dots, middle dots, slashes, parentheses or number
 *   signs), UUIDs,
 *   room codes, invite links and the identifiers passed by the caller always
 *   block. Digits of every script compare as ASCII digits.
 */
export interface MeetSearchPrivacy {
  /** Participant names, every person in the room, consented or not. */
  names?: string[];
  /** Workspace names. */
  workspaces?: string[];
  /** Room titles. */
  phrases?: string[];
  /** Exact identifiers such as the meeting id, room code or invite URL. */
  identifiers?: string[];
  /** Names of projects linked to the meeting. */
  projects?: string[];
  /** Ticket keys of projects linked to the meeting, such as `AB` or `ABC`. */
  ticketKeys?: string[];
  /** Room chat or transcript text the question must not copy from. */
  quoted?: string[];
}

/** Consecutive words a question may share with room text before it counts as copied. */
const COPIED_RUN = 5;

const UNSPACED_SCRIPT =
  /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u;
/**
 * Code points hidden in text: every format control (zero-width, bidi, tags,
 * musical beam and slur controls), every nonspacing mark left after NFKC,
 * fillers and variation selectors.
 */
const HIDDEN = /^[\p{Cf}\p{Mn}]$/u;
function isInvisible(codePoint: number) {
  return (
    HIDDEN.test(String.fromCodePoint(codePoint)) ||
    (codePoint >= 0x1d173 && codePoint <= 0x1d17a) ||
    [0xad, 0x34f, 0x61c, 0x115f, 0x1160, 0x17b4, 0x17b5, 0x180e, 0x3164]
      .concat([0xfeff, 0xffa0])
      .includes(codePoint) ||
    (codePoint >= 0x180b && codePoint <= 0x180f) ||
    (codePoint >= 0x200b && codePoint <= 0x200f) ||
    (codePoint >= 0x202a && codePoint <= 0x202e) ||
    (codePoint >= 0x2060 && codePoint <= 0x206f) ||
    (codePoint >= 0xfe00 && codePoint <= 0xfe0f) ||
    (codePoint >= 0xe0000 && codePoint <= 0xe01ef)
  );
}

/** Cyrillic and Greek letters that render like Latin ones. */
const CONFUSABLES: Record<string, string> = {
  а: 'a',
  в: 'b',
  е: 'e',
  ё: 'e',
  з: '3',
  і: 'i',
  ї: 'i',
  ј: 'j',
  к: 'k',
  м: 'm',
  н: 'h',
  о: 'o',
  р: 'p',
  с: 'c',
  т: 't',
  у: 'y',
  х: 'x',
  ѕ: 's',
  ԁ: 'd',
  ԛ: 'q',
  ԝ: 'w',
  ɡ: 'g',
  ı: 'i',
  α: 'a',
  β: 'b',
  ε: 'e',
  η: 'n',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  χ: 'x',
  ω: 'w',
};

/** Single title words that reveal a sensitive meeting subject. */
const SENSITIVE_TERMS = [
  'layoff',
  'layoffs',
  'salary',
  'salaries',
  'payroll',
  'compensation',
  'bonus',
  'severance',
  'redundancy',
  'lawsuit',
  'litigation',
  'diagnosis',
  'termination',
  'terminate',
  'fired',
  'firing',
  'dismissal',
  'resignation',
  'disciplinary',
  'merger',
  'acquisition',
  'bankruptcy',
  'insolvency',
  'divorce',
  'pregnancy',
  'confidential',
  'investigation',
  'harassment',
  'sa thải',
  'cắt giảm',
  'lương',
  'thưởng',
  'kiện',
  'tố tụng',
  'chẩn đoán',
  'bệnh án',
  'chấm dứt',
  'thôi việc',
  'nghỉ việc',
  'kỷ luật',
  'sáp nhập',
  'mua lại',
  'phá sản',
  'ly hôn',
  'mang thai',
  'bảo mật',
  'điều tra',
  'quấy rối',
];

const STRUCTURED_PRIVATE = [
  /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/u,
  /\b[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\b/iu,
  // Phone numbers: international (+…) or trunk-prefixed (0…), or grouped NANP.
  /(?:^|[^\p{L}\p{N}+])(?:\+|0)\d(?:[\s().-]*\d){7,}(?![\p{L}\p{N}])/u,
  /(?:\(\d{3}\)\s*|\b\d{3}[.-])\d{3}[.-]\d{4}\b/u,
  /\/r\/[\p{L}\p{N}_-]{4,}/u,
];

/** A dotted host name; each match is the longest run of host characters. */
const HOST = /[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const MEET_PATH = /^\/(?:meet|r)(?![a-z0-9_])/u;

/**
 * True when the comparison form names a Tuturuuu Meet host: meet.tuturuuu.com or
 * one of its subdomains, or tuturuuu.com or one of its subdomains followed by a
 * /meet or /r path. Hosts compare exactly or by a leading-dot suffix, so
 * evil-tuturuuu.com and tuturuuu.com.evil.net are other hosts. A Tuturuuu link
 * inside another URL's path or query still counts, because the search request
 * would carry it.
 */
function namesTuturuuuMeet(form: string) {
  for (const match of form.matchAll(HOST)) {
    const host = match[0];
    if (host === 'meet.tuturuuu.com' || host.endsWith('.meet.tuturuuu.com'))
      return true;
    if (
      (host === 'tuturuuu.com' || host.endsWith('.tuturuuu.com')) &&
      MEET_PATH.test(form.slice(match.index + host.length))
    )
      return true;
  }
  return false;
}

const DECIMAL_DIGIT = /^\p{Nd}$/u;

/**
 * The ASCII digit for a decimal digit of any script. Unicode lays out each
 * script's digits as consecutive runs of ten starting at zero, so a digit's
 * value is its distance from the start of its run, modulo ten.
 */
function asciiDigit(char: string) {
  if (char >= '0' && char <= '9') return char;
  const code = char.codePointAt(0) ?? 0;
  let start = code;
  while (start > 0 && DECIMAL_DIGIT.test(String.fromCodePoint(start - 1)))
    start--;
  return String((code - start) % 10);
}

/** Control characters that break a line or a word, such as tab and NEL. */
const BREAKING_CONTROL = /^[\t\n\v\f\r\u001c-\u001f\u0085]$/u;
const CONTROL = /^\p{Cc}$/u;

/**
 * The shared comparison form: NFKC, invisible characters and other controls
 * removed, line and word breaking controls as spaces, confusables folded,
 * decimal digits of every script as ASCII digits, lowercase.
 */
export function comparisonForm(value: string) {
  return [...value.normalize('NFKC').toLowerCase()]
    .map((char) => (BREAKING_CONTROL.test(char) ? ' ' : char))
    .filter(
      (char) => !isInvisible(char.codePointAt(0) ?? 0) && !CONTROL.test(char)
    )
    .map((char) =>
      DECIMAL_DIGIT.test(char) ? asciiDigit(char) : (CONFUSABLES[char] ?? char)
    )
    .join('')
    .normalize('NFC');
}

/**
 * What may stand between the digits of one number: up to three dashes of any
 * kind, spaces of any kind, dots, middle dots, slashes, parentheses or number
 * signs.
 */
const NUMBER_SEPARATOR = '[\\p{Pd}\\p{Z}\\s./()#\\u00b7]{1,3}';

/** What may stand between a ticket key and its number: up to three of anything but a letter or a digit. */
const TICKET_SEPARATOR = '[^\\p{L}\\p{N}]{1,3}';

/** Without diacritics; Vietnamese đ, a letter of its own, folds to d. */
const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gu, 'd')
    .normalize('NFC');

/** Words in comparison form; each Han, kana or Hangul character is its own word. */
function words(value: string) {
  return comparisonForm(value)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .flatMap((token) =>
      UNSPACED_SCRIPT.test(token)
        ? (token.match(
            /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu
          ) ?? [])
        : [token]
    )
    .filter(Boolean);
}

function isNameWord(word: string) {
  return (
    UNSPACED_SCRIPT.test(word) || (word.length >= 2 && !/^\p{N}+$/u.test(word))
  );
}

/**
 * A name written without any diacritics may stand for an accented spelling
 * ("Nguyen Phuc" for "Nguyễn Phúc"), so its words match every accented form.
 */
function sameWord(questionWord: string, nameWord: string, plainName: boolean) {
  if (questionWord === nameWord) return true;
  if (fold(questionWord) !== fold(nameWord)) return false;
  return plainName || fold(questionWord) === questionWord;
}

function containsSequence(haystack: string[], needle: string[]) {
  if (!needle.length || needle.length > haystack.length) return false;
  for (let start = 0; start + needle.length <= haystack.length; start++)
    if (needle.every((word, offset) => haystack[start + offset] === word))
      return true;
  return false;
}

function namesAppear(questionWords: string[], names: string[]) {
  return names.some((name) => {
    const nameWords = words(name);
    const plainName = nameWords.every((word) => fold(word) === word);
    const unspaced = nameWords.filter((word) => UNSPACED_SCRIPT.test(word));
    if (unspaced.length && containsSequence(questionWords, unspaced))
      return true;
    return nameWords
      .filter((word) => !UNSPACED_SCRIPT.test(word) && isNameWord(word))
      .some((nameWord) =>
        questionWords.some((word) => sameWord(word, nameWord, plainName))
      );
  });
}

const SENSITIVE = SENSITIVE_TERMS.map((term) => words(term).map(fold));

function titleAppears(questionWords: string[], titles: string[]) {
  const question = questionWords.map(fold);
  return titles.some((title) => {
    const titleWords = words(title).map(fold);
    for (let start = 0; start + 1 < titleWords.length; start++)
      if (containsSequence(question, titleWords.slice(start, start + 2)))
        return true;
    return SENSITIVE.some(
      (term) =>
        containsSequence(titleWords, term) && containsSequence(question, term)
    );
  });
}

function projectAppears(questionWords: string[], projects: string[]) {
  const question = questionWords.map(fold);
  return projects.some((project) => {
    const nameWords = words(project).map(fold);
    if (containsSequence(question, nameWords)) return true;
    for (let start = 0; start + 1 < nameWords.length; start++)
      if (containsSequence(question, nameWords.slice(start, start + 2)))
        return true;
    return false;
  });
}

function copiedFrom(questionWords: string[], texts: string[]) {
  const question = questionWords.map(fold);
  if (question.length < COPIED_RUN) return false;
  const runs = new Set<string>();
  for (let start = 0; start + COPIED_RUN <= question.length; start++)
    runs.add(question.slice(start, start + COPIED_RUN).join(' '));
  return texts.some((text) => {
    const textWords = words(text).map(fold);
    for (let start = 0; start + COPIED_RUN <= textWords.length; start++)
      if (runs.has(textWords.slice(start, start + COPIED_RUN).join(' ')))
        return true;
    return false;
  });
}

/**
 * A ticket of a linked project: its key, whatever its length, followed by a
 * number, with or without separators between them ("AB-12", "ABC 7", "ab12",
 * "AB – 12"). A key of four or more characters also blocks on its own.
 */
function ticketAppears(form: string, keys: string[]) {
  return keys.some((key) => {
    const value = comparisonForm(key).replace(/[^\p{L}\p{N}]+/gu, '');
    if (!value) return false;
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const number = `(?:${TICKET_SEPARATOR})?\\d`;
    return new RegExp(
      value.length >= 4
        ? `(?<![\\p{L}\\p{N}])${escaped}(?:${number}|(?![\\p{L}\\p{N}]))`
        : `(?<![\\p{L}\\p{N}])${escaped}${number}`,
      'u'
    ).test(form);
  });
}

const DIGIT_RUN = new RegExp(`\\d+(?:${NUMBER_SEPARATOR}\\d+)*`, 'gu');

/**
 * Nine or more digits joined by number separators, however long: a phone
 * number, an account or an ID, or several of them written side by side.
 */
function hasBarePhone(form: string) {
  for (const match of form.matchAll(DIGIT_RUN))
    if (match[0].replace(/\D+/gu, '').length >= 9) return true;
  return false;
}

/** True when the question carries a room, participant or workspace detail. */
export function mentionsPrivateMeetDetail(
  question: string,
  privacy: MeetSearchPrivacy
) {
  const form = comparisonForm(question);
  if (STRUCTURED_PRIVATE.some((pattern) => pattern.test(form))) return true;
  if (namesTuturuuuMeet(form)) return true;
  if (hasBarePhone(form)) return true;
  const compact = form.replace(/[^\p{L}\p{N}]+/gu, '');
  if (
    (privacy.identifiers ?? []).some((identifier) => {
      const value = comparisonForm(identifier).replace(/[^\p{L}\p{N}]+/gu, '');
      return value.length >= 4 && compact.includes(value);
    })
  )
    return true;
  const questionWords = words(question);
  return (
    namesAppear(questionWords, privacy.names ?? []) ||
    namesAppear(questionWords, privacy.workspaces ?? []) ||
    titleAppears(questionWords, privacy.phrases ?? []) ||
    projectAppears(questionWords, privacy.projects ?? []) ||
    copiedFrom(questionWords, privacy.quoted ?? []) ||
    ticketAppears(form, privacy.ticketKeys ?? [])
  );
}

/** Standalone assistant handles, with one trailing separator; "@mira.example" is not a handle. */
const ASSISTANT_HANDLE =
  /(^|[\s([{"'“‘,:;!?])@(?:tuturuuu|ttr|mira)(?![\p{L}\p{N}_-]|[.@][\p{L}\p{N}])[,:;]?/giu;

/** The public search query: the explicit question without assistant handles. */
export function publicSearchQuery(question: string) {
  return question
    .replace(ASSISTANT_HANDLE, '$1')
    .replace(/[([{]\s*[)\]}]/gu, '')
    .replace(/\s+/gu, ' ')
    .replace(/^[\s,:;]+/u, '')
    .trim()
    .slice(0, 2000);
}
