const fs = require('node:fs');
const path = require('node:path');
const {
  digest,
  readRegularFile,
  reviewDateIsCurrent,
} = require('./security-route-reviewed-signed-in');

// The one place where a file that several routes rely on is pinned. Routes name
// the file and never carry its digest, so a change to it is one finding.
const REVIEWS_PATH = path.join(__dirname, 'security-route-shared-reviews.json');
// One line per file, in the format `sha256sum` prints.
const PINNED_FILE = /^([a-f0-9]{64}) {2}(\S.*)$/;

function isRepositoryPath(file) {
  return (
    !/[\\:]/.test(file) &&
    file.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

function parseSharedReviews(groups) {
  const reviews = new Map();
  for (const { files, reviewer, review_by } of groups) {
    for (const line of files) {
      const [, pinned, file] = PINNED_FILE.exec(line) ?? [];
      if (!file || !isRepositoryPath(file))
        throw new Error(`Invalid shared review: ${line}`);
      if (reviews.has(file))
        throw new Error(`Shared file is listed twice: ${file}`);
      reviews.set(file, { digest: pinned, reviewer, review_by });
    }
  }
  return reviews;
}

const SHARED_REVIEWS = parseSharedReviews(
  JSON.parse(fs.readFileSync(REVIEWS_PATH, 'utf8'))
);

function contentProblem(root, file, review) {
  if (!review) return 'not in the shared review list';
  try {
    const contents = readRegularFile(path.join(root, file));
    if (contents === null) return 'not a regular file';
    return digest(contents) === review.digest
      ? null
      : 'changed since its review';
  } catch (error) {
    return error.code === 'ENOENT' ? 'missing' : 'not readable';
  }
}

function hasCurrentReviewer(review, now) {
  return (
    typeof review.reviewer === 'string' &&
    Boolean(review.reviewer.trim()) &&
    reviewDateIsCurrent(review.review_by, now)
  );
}

// Checks each shared file once per scan and remembers which routes wait for it.
function createSharedReviews(root, now, reviews = SHARED_REVIEWS) {
  const contentProblems = new Map();
  const findings = new Map();

  // `dated` also requires a named reviewer and a review date that still holds.
  function problem(file, { dated }) {
    if (!contentProblems.has(file))
      contentProblems.set(file, contentProblem(root, file, reviews.get(file)));
    const found = contentProblems.get(file);
    if (found || !dated) return found;
    return hasCurrentReviewer(reviews.get(file), now)
      ? null
      : 'without a current review';
  }

  // Returns whether every file the route relies on is reviewed.
  function check(route, files, options) {
    let reviewed = true;
    for (const file of new Set(files)) {
      const found = problem(file, options);
      if (!found) continue;
      reviewed = false;
      const finding = findings.get(file) ?? {
        kind: 'shared-file',
        file,
        problem: found,
        routes: [],
      };
      finding.routes.push(route);
      findings.set(file, finding);
    }
    return reviewed;
  }

  return {
    check,
    findings: () =>
      [...findings.values()].sort((a, b) => (a.file < b.file ? -1 : 1)),
  };
}

module.exports = { createSharedReviews, parseSharedReviews, SHARED_REVIEWS };
