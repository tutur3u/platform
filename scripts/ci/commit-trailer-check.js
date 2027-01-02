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
  [0x0433, 'r'],
  [0x0493, 'f'],
  [0x0131, 'i'],
  [0x0251, 'a'],
  [0x0261, 'g'],
  [0x0262, 'g'],
  [0x026a, 'i'],
  [0x0274, 'n'],
  [0x0280, 'r'],
  [0x028f, 'y'],
  [0x0299, 'b'],
  [0x029c, 'h'],
  [0x029f, 'l'],
  [0x1d00, 'a'],
  [0x1d04, 'c'],
  [0x1d05, 'd'],
  [0x1d07, 'e'],
  [0x1d0a, 'j'],
  [0x1d0b, 'k'],
  [0x1d0d, 'm'],
  [0x1d0f, 'o'],
  [0x1d18, 'p'],
  [0x1d1b, 't'],
  [0x1d1c, 'u'],
  [0x1d20, 'v'],
  [0x1d21, 'w'],
  [0x1d22, 'z'],
  [0xa731, 's'],
  [0xa730, 'f'],
  [0xa7af, 'q'],
]);
// Attribution keys Git, GitHub or a reader would take as crediting a co-author
// or tool. Every key must start at column 0 and end with a colon.
const ATTRIBUTION_KEY =
  /^(co[-_ ]?authored[-_ ]?by|co[-_ ]?developed[-_ ]?by|ai[-_ ]?assisted(?:[-_ ]?by)?|assisted[-_ ]?by|generated[-_ ]?(?:by|with|using|via))[ \t]*:/u;
// Whole-line tool credits. Each piece below matches a whole token that starts
// and ends at a separator, so no two alternatives can split the same text, and
// whitespace runs are collapsed before matching. Matching stays linear on
// long hostile lines.
const AI_TOOLS = [
  'claude',
  'anthropic',
  'codex',
  'openai',
  'chatgpt',
  'copilot',
  'gemini',
  'cursor',
  'grok',
  'devin',
  'windsurf',
  'aider',
  'ai',
];
const AI_VENDORS = ['github', 'google', 'microsoft', 'xai'];
// Words that name a model, tier, version or product of an AI tool, as in
// "Claude Opus 5.5", "Gemini 2.5 Pro", "Grok Code Fast 1" or "Claude Code v2".
const AI_WORDS = [
  ...AI_TOOLS,
  ...AI_VENDORS,
  'opus',
  'sonnet',
  'haiku',
  'fable',
  'instant',
  'mini',
  'nano',
  'pro',
  'flash',
  'lite',
  'ultra',
  'max',
  'turbo',
  'fast',
  'preview',
  'latest',
  'experimental',
  'exp',
  'beta',
  'alpha',
  'rc',
  'deep',
  'think',
  'thinking',
  'reasoning',
  'xhigh',
  'high',
  'medium',
  'low',
  'code',
  'coding',
  'cli',
  'agent',
  'mode',
  'composer',
  'cascade',
  'workspace',
  'assist',
  'assistant',
  'desktop',
  'app',
  'web',
  'chat',
  'model',
  'version',
  'and',
  'via',
  'with',
  'using',
];
const alternatives = (words) =>
  [...new Set(words)].sort((a, b) => b.length - a.length).join('|');
// gpt-5, gpt4o, gpt-oss, gpts or a bare gpt. A bare gpt never stands before
// -<digit> or -oss, so "gpt-5" has exactly one parse; repeated "gpt-5" runs
// would otherwise split two ways each and backtrack exponentially.
const GPT = String.raw`gpt(?:-?\d[0-9a-z.]*(?![0-9a-z.])|-oss(?![0-9a-z])|s?(?![0-9a-z]|-(?:\d|oss(?![0-9a-z]))))`;
const TOOL_TOKEN = String.raw`(?:${GPT}|(?:${alternatives(AI_TOOLS)})(?![0-9a-z]))`;
// A version (5.5, v2, 4o, 20250929, o3), a bracketed tag ([1m]) or a word.
const CREDIT_TOKEN = String.raw`(?:${GPT}|v?\d[0-9a-z.]*(?![0-9a-z.])|o\d[0-9a-z.]*(?![0-9a-z.])|\[[0-9a-z.]+\]|(?:${alternatives(AI_WORDS)})(?![0-9a-z]))`;
const CREDIT_SEPARATOR = String.raw`(?: ?[+&] ?|[ _/@-]|(?=\[))`;
const CREDIT_HEAD = String.raw`\[?(?:(?:${alternatives(AI_VENDORS)})[ _-])?${TOOL_TOKEN}`;
// After the credit, only a closing link bracket, a parenthesised note, an
// email address, a URL, closing punctuation and Markdown emphasis may follow.
const CREDIT_TAIL = String.raw`\]?(?: ?\([^)]*\))?(?: ?<[^>]*>)?(?: ?[-:]? ?https?:\/\/\S+)?(?: ?[.,;:!])?(?: ?(?:\*\*|__|\*|_))? ?$`;
const GENERATED_PREFIX = String.raw`^(?:\*\*|__|\*|_)?generated[ _-]+(?:with|by|using|via)(?: ?:)?[ _-]?`;
// "Generated with <tool>" plus any model, version or product words.
const GENERATED_LINE = new RegExp(
  `${GENERATED_PREFIX}${CREDIT_HEAD}(?:${CREDIT_SEPARATOR}${CREDIT_TOKEN})*${CREDIT_TAIL}`,
  'u'
);
// A lowercase "generated" line is usually wrapped prose ("Summaries are now /
// generated with Gemini 2.5 Flash."), so only a tool name counts there: a
// bare one, or one of the tools' own product names such as Claude Code.
const TOOL_PRODUCT = String.raw`(?:(?<=claude)[ -]code|(?<=codex)[ -]cli|(?<=openai)[ -]codex|(?<=copilot)[ -]cli|(?<=gemini)[ -](?:cli|code[ -]assist)|(?<=cursor)[ -]agent)?`;
const GENERATED_TOOL_LINE = new RegExp(
  `${GENERATED_PREFIX}${CREDIT_HEAD}${TOOL_PRODUCT}${CREDIT_TAIL}`,
  'u'
);
// A trailer value that is only an AI credit, as in "Signed-off-by: Claude".
const CREDIT_VALUE = new RegExp(
  `^${CREDIT_HEAD}(?:${CREDIT_SEPARATOR}${CREDIT_TOKEN})*${CREDIT_TAIL}`,
  'u'
);
const TRAILER = /^([a-z0-9]+(?:-[a-z0-9]+)*) ?: ?(.*)$/u;
const CREDIT_KEY = /-(?:by|with|using|via)$/u;
const AI_KEY_SEGMENTS = new Set(AI_TOOLS.filter((tool) => tool !== 'ai'));
// A tool-named trailer key is a tool followed only by these words, as in
// Claude-Session or Codex-Task-Id; Cursor-based or Gemini-flash stay prose.
const AI_KEY_WORDS = new Set([
  'session',
  'task',
  'thread',
  'conversation',
  'chat',
  'run',
  'job',
  'request',
  'prompt',
  'model',
  'agent',
  'id',
  'link',
  'url',
  'trace',
  'log',
]);
// Git's own trailers: a final paragraph that holds one counts as a trailer
// block when at least a quarter of its lines are trailers.
const GIT_TRAILER = /^(?:signed-off-by ?:|\(cherry picked from commit )/u;
const AI_EMAIL_DOMAINS = [
  'anthropic.com',
  'openai.com',
  'cursor.com',
  'cursor.sh',
  'x.ai',
  'cognition.ai',
  'windsurf.com',
  'codeium.com',
];
const AI_EMAIL_NAMES = new Set([...AI_KEY_SEGMENTS, 'copilot-swe-agent']);
const PICTOGRAPH_OR_MARK =
  /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\p{Default_Ignorable_Code_Point}]$/u;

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

/** Drops pictographs (and spaces between them) from both ends of a raw line. */
function trimPictographs(line) {
  const characters = [...line];
  let start = 0;
  let end = characters.length;
  const skippable = (character) =>
    PICTOGRAPH_OR_MARK.test(character) ||
    character === ' ' ||
    character === '\t';
  if (start < end && PICTOGRAPH_OR_MARK.test(characters[start])) {
    while (start < end && skippable(characters[start])) start += 1;
  }
  const leading = start > 0;
  let tail = end;
  while (tail > start && skippable(characters[tail - 1])) tail -= 1;
  if (characters.slice(tail, end).some((c) => PICTOGRAPH_OR_MARK.test(c)))
    end = tail;
  return { leading, text: characters.slice(start, end).join('') };
}

/** Whether a mail domain is the named domain or one of its subdomains. */
function onDomain(domain, name) {
  return domain === name || domain.endsWith(`.${name}`);
}

/**
 * A GitHub no-reply handle (after the optional numeric id) that is an AI tool
 * itself, or a [bot] handle that names one. A person whose handle only
 * contains a tool name, such as devin-smith, is not matched.
 */
function isAiHandle(local) {
  const handle = local.replace(/^\d+\+/u, '');
  if (AI_EMAIL_NAMES.has(handle)) return true;
  if (!handle.endsWith('[bot]')) return false;
  return handle
    .slice(0, -'[bot]'.length)
    .split(/[._-]/u)
    .some((segment) => AI_KEY_SEGMENTS.has(segment));
}

// Punctuation that can close an address in a trailer value. It is trimmed
// with a loop, because an unanchored `[...]+$` replace is quadratic.
const DOMAIN_END = new Set(['>', ')', '.', ',', ';', ':']);

/**
 * An AI vendor address, or a GitHub no-reply address for an AI tool or bot,
 * anywhere in a trailer value.
 */
function hasAiEmail(value) {
  for (const word of value.split(' ')) {
    const at = word.lastIndexOf('@');
    if (at < 1) continue;
    const local = word.slice(0, at).replace(/^[<(]/u, '');
    let end = word.length;
    while (end > at + 1 && DOMAIN_END.has(word[end - 1])) end -= 1;
    const domain = word.slice(at + 1, end);
    if (
      AI_EMAIL_DOMAINS.some((name) => onDomain(domain, name)) ||
      (onDomain(domain, 'noreply.github.com') && isAiHandle(local))
    )
      return true;
  }
  return false;
}

/** The folded, whitespace-collapsed view of a line that the rules match. */
function creditView(line) {
  const { leading, text } = trimPictographs(line);
  return { leading, text, folded: foldLine(text).replace(/[ \t]+/gu, ' ') };
}

/**
 * Indexes of the trailer lines in the message's trailer block, as Git finds
 * it: the final paragraph (never the subject's), when every line in it is a
 * trailer, or when it holds a Git trailer such as Signed-off-by and at least
 * a quarter of its lines are trailers. Indented lines continue a trailer.
 */
function trailerBlock(lines, views) {
  let end = lines.length;
  while (end > 0 && lines[end - 1].trim() === '') end -= 1;
  let start = end;
  while (start > 0 && lines[start - 1].trim() !== '') start -= 1;
  const block = new Set();
  if (start === 0) return block;
  let others = 0;
  let gitTrailer = false;
  for (let index = start; index < end; index += 1) {
    if (/^[ \t#]/u.test(lines[index])) continue;
    const { folded } = views[index];
    if (GIT_TRAILER.test(folded)) gitTrailer = true;
    if (TRAILER.test(folded)) block.add(index);
    else others += 1;
  }
  if (others === 0 || (gitTrailer && block.size * 3 >= others)) return block;
  return new Set();
}

/**
 * The folded text of each trailer in the block with its continuation lines
 * joined on, as Git unfolds a trailer value. Comment lines are skipped.
 */
function unfoldTrailers(lines, views, block) {
  const unfolded = new Map();
  for (const index of [...block].sort((a, b) => a - b)) {
    let text = views[index].folded;
    for (let next = index + 1; next < lines.length; next += 1) {
      const line = lines[next];
      if (line.startsWith('#')) continue;
      if (!/^[ \t]/u.test(line) || line.trim() === '') break;
      text += ` ${foldLine(line.trim()).replace(/[ \t]+/gu, ' ')}`;
    }
    unfolded.set(index, text);
  }
  return unfolded;
}

/**
 * Whether one column-0 line is a whole-line tool credit, or, in the trailer
 * block, an AI trailer (`trailerText` is its unfolded text there).
 */
function isCredit(line, view, trailerText) {
  if (/^[ \t]/u.test(line)) return false;
  const { leading, text, folded } = view;
  const plain = text.replace(/^(?:\*\*|__|\*|_)/u, '');
  if (GENERATED_TOOL_LINE.test(folded)) return true;
  const credit =
    leading || /^\p{Lu}/u.test(plain) || folded.startsWith('generated_');
  if (credit && GENERATED_LINE.test(folded)) return true;
  const trailer = trailerText !== undefined && TRAILER.exec(trailerText);
  if (!trailer) return false;
  const [, key, value] = trailer;
  const [first, ...rest] = key.split('-');
  return (
    (AI_KEY_SEGMENTS.has(first) &&
      rest.length > 0 &&
      rest.every((segment) => AI_KEY_WORDS.has(segment))) ||
    (CREDIT_KEY.test(key) && (hasAiEmail(value) || CREDIT_VALUE.test(value)))
  );
}

/**
 * The attribution found on any message line: `co-author` for a co-author key,
 * `attribution` for another key, a whole-line tool credit or an AI trailer,
 * else null. Every pattern is anchored at column 0, so indented or prefixed
 * lines (verbose diff and comment lines) never match.
 */
function attributionIn(message) {
  let found = null;
  const lines = String(message).split(/\r\n|\r|\n/u);
  const views = lines.map(creditView);
  const trailers = unfoldTrailers(lines, views, trailerBlock(lines, views));
  for (const [index, line] of lines.entries()) {
    const folded = foldLine(line);
    const key = ATTRIBUTION_KEY.exec(folded);
    if (key && /^co[-_ ]?authored/u.test(key[1])) return 'co-author';
    if (key || isCredit(line, views[index], trailers.get(index)))
      found = 'attribution';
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
  // No subject pattern can match a line break, and skipping them keeps the
  // merge pattern linear on a long tail after one.
  if (/[\r\n\u2028\u2029]/u.test(subject)) return false;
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
  { local = false, attributionOnly = false, title = false } = {}
) {
  const label = title ? 'PR title' : local ? 'Commit message' : 'PR commit';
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

const FLAGS = new Set(['--local', '--attribution-only', '--title']);

function main(args = process.argv.slice(2)) {
  if (
    args.some((arg) => !FLAGS.has(arg)) ||
    new Set(args).size !== args.length
  ) {
    console.error(
      'Usage: node scripts/ci/commit-trailer-check.js [--local] [--attribution-only] [--title]'
    );
    return 1;
  }
  const local = args.includes('--local');
  const raw = fs.readFileSync(0, 'utf8');
  const result = checkMessages(commitMessagesFrom(raw), {
    local,
    attributionOnly: args.includes('--attribution-only'),
    title: args.includes('--title'),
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
