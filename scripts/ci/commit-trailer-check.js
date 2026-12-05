const fs = require('node:fs');
const { COMMIT_TYPES } = require('./commit-types');

const CONVENTIONAL_TYPES = new Set(COMMIT_TYPES);
const CONVENTIONAL_SUBJECT = /^([a-z]+)(?:\(([^()\r\n]*)\))?!?: (\S.*)$/u;
const GIT_MERGE_SUBJECT =
  /^Merge (?:(?:remote-tracking )?(?:branch(?:es)?|tags?|commits?) '\S.*'(?:(?: into | of )\S.*)?|pull request #[1-9]\d* from [^\s/]+\/\S+)$/u;
const GIT_REVERT_SUBJECT = /^(?:Revert|Reapply) "\S.*"$/u;
const TRAILER_KEY = /^([A-Za-z0-9-]+):[ \t]+\S.*$/u;

/** Trailer keys in the final trailer block, from bottom to top. */
function trailerKeys(message) {
  const lines = String(message).replace(/\r\n/gu, '\n').split('\n');
  let index = lines.length - 1;
  while (index >= 0 && lines[index].trim() === '') index -= 1;
  const keys = [];
  while (index >= 0) {
    const line = lines[index];
    if (line.trim() === '') break;
    if (/^[ \t]/u.test(line)) {
      index -= 1;
      continue;
    }
    const match = TRAILER_KEY.exec(line);
    if (!match) break;
    keys.push(match[1]);
    index -= 1;
  }
  return keys;
}

// Combining marks, format characters and default-ignorable code points (tag
// characters, variation selectors and their supplement, zero-width and bidi
// controls) render as nothing next to a key, so folding removes them.
const IGNORABLE = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Mn}]/gu;
// Unicode dashes, and Cyrillic, Greek and small-capital letters that render
// like the Latin letters of an attribution key.
const DASH_CODE_POINTS = new Set([
  0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2043, 0x2212, 0xfe58,
  0xfe63, 0xff0d,
]);
const CONFUSABLES = new Map([
  [0x0430, 'a'],
  [0x0432, 'b'],
  [0x0435, 'e'],
  [0x0451, 'e'],
  [0x043a, 'k'],
  [0x043c, 'm'],
  [0x043d, 'h'],
  [0x043e, 'o'],
  [0x0440, 'p'],
  [0x0441, 'c'],
  [0x0442, 't'],
  [0x0443, 'y'],
  [0x0445, 'x'],
  [0x0455, 's'],
  [0x0456, 'i'],
  [0x0457, 'i'],
  [0x0458, 'j'],
  [0x04bb, 'h'],
  [0x0501, 'd'],
  [0x051b, 'q'],
  [0x051d, 'w'],
  [0x04cf, 'l'],
  [0x03b1, 'a'],
  [0x03b2, 'b'],
  [0x03b5, 'e'],
  [0x03b7, 'n'],
  [0x03b9, 'i'],
  [0x03ba, 'k'],
  [0x03bd, 'v'],
  [0x03bf, 'o'],
  [0x03c1, 'p'],
  [0x03c4, 't'],
  [0x03c5, 'u'],
  [0x03c7, 'x'],
  [0x0131, 'i'],
  [0x0251, 'a'],
  [0x0261, 'g'],
  [0x028f, 'y'],
  [0x1d05, 'd'],
  [0x1d07, 'e'],
  [0x1d0f, 'o'],
  [0x1d1b, 't'],
  [0x1d1c, 'u'],
]);
// Attribution keys Git, GitHub or a reader would take as crediting a co-author
// or tool. Every key must start at column 0 and end with a colon.
const ATTRIBUTION_KEY =
  /^(co[-_ ]?authored[-_ ]?by|co[-_ ]?developed[-_ ]?by|ai[-_ ]?assisted(?:[-_ ]?by)?|assisted[-_ ]?by|generated[-_ ]?(?:by|with|using|via))[ \t]*:/u;
const AI_TOOL = String.raw`(?:claude(?:[ -]code)?|anthropic|codex(?:[ -]cli)?|openai(?:[ -]codex)?|chatgpt|gpt[-0-9a-z.]*|(?:github[ -])?copilot|gemini(?:[ -](?:cli|code[ -]assist))?|cursor(?:[ -]agent)?|grok|devin|windsurf|aider|ai)`;
// A whole-line tool credit at column 0, optionally after one pictograph:
// "Generated with/by/using/via <AI tool>", then only a link, an email address
// or closing punctuation. Prose that continues after the tool name passes.
const GENERATED_LINE = new RegExp(
  String.raw`^(?:\p{Extended_Pictographic}[ \t]*)?generated[-_ \t]+(?:with|by|using|via)[ \t]*:?[ \t]*\[?${AI_TOOL}\]?(?:\([^)]*\))?[ \t]*(?:<[^>]*>)?[ \t]*[.,;:!]?[ \t]*$`,
  'u'
);

/** Folds a line to the Latin form a reader sees. */
function foldLine(line) {
  let folded = '';
  for (const character of String(line)
    .normalize('NFKC')
    .normalize('NFD')
    .replace(IGNORABLE, '')
    .toLowerCase()) {
    const codePoint = character.codePointAt(0);
    folded += DASH_CODE_POINTS.has(codePoint)
      ? '-'
      : (CONFUSABLES.get(codePoint) ?? character);
  }
  return folded;
}

/**
 * The attribution found on any message line: `co-author` for a co-author key,
 * `attribution` for another key or a whole-line tool credit, else null. Both
 * patterns are anchored at column 0, so indented or prefixed lines (verbose
 * diff and comment lines) never match.
 */
function attributionIn(message) {
  let found = null;
  for (const line of String(message).split(/\r\n|\r|\n/u)) {
    const folded = foldLine(line);
    const key = ATTRIBUTION_KEY.exec(folded);
    if (key && /^co[-_ ]?authored/u.test(key[1])) return 'co-author';
    if (key || GENERATED_LINE.test(folded)) found = 'attribution';
  }
  return found;
}

function hasCoauthoredBy(message) {
  return attributionIn(message) === 'co-author';
}

function commitMessagesFrom(raw) {
  const messages = String(raw).split('\0');
  if (messages.at(-1)?.trim() === '') messages.pop();
  return messages;
}

function isValidSubject(subject) {
  if (GIT_MERGE_SUBJECT.test(subject) || GIT_REVERT_SUBJECT.test(subject))
    return true;
  const match = CONVENTIONAL_SUBJECT.exec(subject);
  return Boolean(
    match &&
    CONVENTIONAL_TYPES.has(match[1]) &&
    (match[2] === undefined || Boolean(match[2].trim()))
  );
}

function checkMessages(
  messages,
  { local = false, attributionOnly = false } = {}
) {
  const label = local ? 'Commit message' : 'PR commit';
  // The stripped view reports an empty message; the raw view only adds attribution.
  if (messages.length === 0 && attributionOnly) return { status: 0, error: '' };
  if (messages.length === 0) {
    return {
      status: 1,
      error: local
        ? 'No commit message was provided.'
        : 'No PR commit messages were provided.',
    };
  }
  const coauthored = [];
  const attributed = [];
  messages.forEach((message, index) => {
    const kind = attributionIn(message);
    if (kind === 'co-author') coauthored.push(index + 1);
    else if (kind) attributed.push(index + 1);
  });
  if (coauthored.length) {
    return {
      status: 1,
      error: `Co-authored-by trailer is not allowed on ${label} ${coauthored.join(', ')}.`,
    };
  }
  if (attributed.length) {
    return {
      status: 1,
      error: `AI or co-author attribution is not allowed on ${label} ${attributed.join(', ')}.`,
    };
  }
  if (attributionOnly) return { status: 0, error: '' };

  const invalidSubjects = messages.flatMap((message, index) => {
    const subject = message.trimStart().split(/\r?\n/, 1)[0];
    const text = local
      ? subject.replace(/^(?:(?:amend|fixup|squash)! )+/, '')
      : subject;
    return isValidSubject(text) ? [] : [index + 1];
  });
  if (!invalidSubjects.length) return { status: 0, error: '' };
  return {
    status: 1,
    error: `${label} ${invalidSubjects.join(', ')} requires a Conventional Commit subject. Use type(scope): summary.`,
  };
}

const FLAGS = new Set(['--local', '--attribution-only']);

function main(args = process.argv.slice(2)) {
  if (
    args.some((arg) => !FLAGS.has(arg)) ||
    new Set(args).size !== args.length
  ) {
    console.error(
      'Usage: node scripts/ci/commit-trailer-check.js [--local] [--attribution-only]'
    );
    return 1;
  }
  const local = args.includes('--local');
  const raw = fs.readFileSync(0, 'utf8');
  const result = checkMessages(commitMessagesFrom(raw), {
    local,
    attributionOnly: args.includes('--attribution-only'),
  });
  if (result.error) console.error(result.error);
  return result.status;
}

module.exports = {
  attributionIn,
  checkMessages,
  foldLine,
  commitMessagesFrom,
  hasCoauthoredBy,
  trailerKeys,
};

if (require.main === module) process.exit(main());
