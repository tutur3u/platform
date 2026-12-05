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

function hasCoauthoredBy(message) {
  return trailerKeys(message).some(
    (key) => key.toLowerCase() === 'co-authored-by'
  );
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

function checkMessages(messages, { local = false } = {}) {
  const label = local ? 'Commit message' : 'PR commit';
  if (messages.length === 0) {
    return {
      status: 1,
      error: local
        ? 'No commit message was provided.'
        : 'No PR commit messages were provided.',
    };
  }
  const commits = [];
  messages.forEach((message, index) => {
    if (hasCoauthoredBy(message)) commits.push(index + 1);
  });
  if (commits.length) {
    return {
      status: 1,
      error: `Co-authored-by trailer is not allowed on ${label} ${commits.join(', ')}.`,
    };
  }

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

function main(args = process.argv.slice(2)) {
  if (args.length && (args.length !== 1 || args[0] !== '--local')) {
    console.error('Usage: node scripts/ci/commit-trailer-check.js [--local]');
    return 1;
  }
  const raw = fs.readFileSync(0, 'utf8');
  const result = checkMessages(commitMessagesFrom(raw), {
    local: args.length === 1,
  });
  if (result.error) console.error(result.error);
  return result.status;
}

module.exports = {
  checkMessages,
  commitMessagesFrom,
  hasCoauthoredBy,
  trailerKeys,
};

if (require.main === module) process.exit(main());
