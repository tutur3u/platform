// The signed form of unit test results. Only the signing job on main writes
// it. Readers check the signature before they use any other field.
const { sign, verify } = require('node:crypto');
const path = require('node:path');

const kind = 'unit-test-results';
const version = 1;
const lifetimeMs = 24 * 60 * 60 * 1000;
// Tolerated clock difference between the signing and the reading runner.
const skewMs = 5 * 60 * 1000;
const maxBytes = 64 * 1024 * 1024;
const maxFileBytes = 24 * 1024 * 1024;
// The only files a result may put back. Codecov reads these.
const coverageFiles = ['clover.xml', 'coverage-final.json', 'lcov.info'];

const isDigest = (value) => /^[0-9a-f]{64}$/.test(value);
const isWorkspace = (value) =>
  /^(?:apps|packages)\/[a-z0-9][\w.-]*$/.test(value);

function checkResults(results) {
  for (const [dir, { task, part, digest, files }] of Object.entries(results)) {
    if (!isWorkspace(dir) || task !== 'test' || part !== '1/1')
      throw new Error('Invalid unit test task');
    if (!isDigest(digest)) throw new Error('Invalid unit test digest');
    if (files === undefined) continue;
    const names = Object.keys(files);
    if (!names.length) throw new Error('Missing coverage');
    for (const name of names)
      if (
        !coverageFiles.includes(name) ||
        typeof files[name] !== 'string' ||
        Buffer.byteLength(files[name]) > maxFileBytes
      )
        throw new Error('Invalid coverage file');
  }
}

function seal({ run, commit, good, reason, results, key, now = Date.now() }) {
  checkResults(results);
  const body = JSON.stringify({
    kind,
    version,
    run: String(run),
    commit,
    issued: now,
    expires: now + lifetimeMs,
    good,
    reason,
    results,
  });
  const signature = sign(null, Buffer.from(body), key).toString('base64');
  const sealed = JSON.stringify({ body, signature });
  if (Buffer.byteLength(sealed) > maxBytes)
    throw new Error('Results too large');
  return sealed;
}

function open(sealed, publicKey, now = Date.now()) {
  if (Buffer.byteLength(sealed) > maxBytes)
    throw new Error('Results too large');
  const { body, signature } = JSON.parse(sealed.toString('utf8'));
  if (
    !publicKey ||
    typeof body !== 'string' ||
    typeof signature !== 'string' ||
    !verify(
      null,
      Buffer.from(body),
      publicKey,
      Buffer.from(signature, 'base64')
    )
  )
    throw new Error('Invalid signature');
  const content = JSON.parse(body);
  if (content.kind !== kind || content.version !== version)
    throw new Error('Not unit test results');
  const { issued, expires, commit, run } = content;
  if (
    !/^[0-9a-f]{40}$/.test(commit) ||
    !/^\d+$/.test(run) ||
    !Number.isSafeInteger(issued) ||
    expires !== issued + lifetimeMs ||
    issued > now + skewMs ||
    expires <= now
  )
    throw new Error('Expired or invalid results');
  checkResults(content.results);
  return content;
}

// Of several opened files, the result of the newest run counts for a workspace,
// also if an older one has another digest. Each keeps its own run and commit.
function newestPerWorkspace(contents) {
  const newest = new Map();
  for (const { run, commit, results } of [...contents].sort(
    (a, b) => Number(b.run) - Number(a.run)
  ))
    for (const [dir, result] of Object.entries(results))
      if (!newest.has(dir)) newest.set(dir, { ...result, run, commit });
  return newest;
}

// Refuses results that the signing job could not sign. The body is text inside
// text, which escapes its quotes twice.
function checkOffer(results) {
  checkResults(results);
  if (Object.values(results).some(({ files }) => !files))
    throw new Error('Missing coverage');
  const sealed = JSON.stringify(JSON.stringify(results));
  if (Buffer.byteLength(sealed) > maxBytes - 64 * 1024)
    throw new Error('Results too large');
}

const coveragePath = (root, dir, name) =>
  path.join(root, dir, 'coverage', name);

module.exports = {
  seal,
  open,
  newestPerWorkspace,
  checkOffer,
  coverageFiles,
  coveragePath,
  lifetimeMs,
  maxBytes,
  maxFileBytes,
};
