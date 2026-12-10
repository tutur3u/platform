const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DAY_MS = 24 * 60 * 60 * 1000;
const SHA256 = /^[a-f0-9]{64}$/;
const REVIEW_DATE = /^\d{4}-\d{2}-\d{2}$/;

const REVIEWED_SIGNED_IN_ROUTES = {
  ...require('./security-route-reviewed-signed-in-ai'),
  ...require('./security-route-reviewed-signed-in-office-wiki-meet'),
  ...require('./security-route-reviewed-signed-in-web-access'),
  ...require('./security-route-reviewed-signed-in-web-workspaces'),
  ...require('./security-route-reviewed-signed-in-cli-start'),
  ...require('./security-route-reviewed-signed-in-satellites'),
};

function digest(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

function reviewDateIsCurrent(reviewBy, now) {
  if (typeof reviewBy !== 'string' || !REVIEW_DATE.test(reviewBy)) return false;
  const deadline = Date.parse(reviewBy);
  if (
    !Number.isFinite(deadline) ||
    new Date(deadline).toISOString().slice(0, 10) !== reviewBy
  ) {
    return false;
  }
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  return deadline >= today && deadline <= today + 30 * DAY_MS;
}

function matchesReviewedImport(root, route, file, expectedDigest) {
  if (
    file === route ||
    !file.split('/').every((part) => part && part !== '.' && part !== '..') ||
    /[\\:]/.test(file) ||
    typeof expectedDigest !== 'string' ||
    !SHA256.test(expectedDigest)
  ) {
    return false;
  }
  try {
    const contents = readRegularFile(path.join(root, file));
    return contents !== null && digest(contents) === expectedDigest;
  } catch {
    return false;
  }
}

// Opens the path once without following a final symlink, then checks and reads
// that same handle, so the file that is checked is the file that is hashed.
// O_NONBLOCK lets a FIFO open without waiting for a writer; fstat then rejects it.
function readRegularFile(absolute) {
  const fd = fs.openSync(
    absolute,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK
  );
  try {
    if (!fs.fstatSync(fd).isFile()) return null;
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function matchesReviewedSignedIn(root, route, contents, entry, now) {
  return (
    typeof entry?.scope === 'string' &&
    Boolean(entry.scope.trim()) &&
    typeof entry.reviewer === 'string' &&
    Boolean(entry.reviewer.trim()) &&
    reviewDateIsCurrent(entry.review_by, now) &&
    entry.digest === digest(contents) &&
    entry.imports !== null &&
    typeof entry.imports === 'object' &&
    Object.getPrototypeOf(entry.imports) === Object.prototype &&
    Object.keys(entry.imports).length > 0 &&
    Object.entries(entry.imports).every(([file, expectedDigest]) =>
      matchesReviewedImport(root, route, file, expectedDigest)
    )
  );
}

module.exports = { digest, matchesReviewedSignedIn, REVIEWED_SIGNED_IN_ROUTES };
