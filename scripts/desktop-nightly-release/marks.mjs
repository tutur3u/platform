// Whether an independent reader said yes to a change. This is the only file that
// knows where such a mark is kept.
import assert from 'node:assert/strict';

const COMMIT = /^[a-f0-9]{40}$/u;
const NAME = /^\S(?:.{0,98}\S)?$/u;

/**
 * Returns `{ commit, read, security, by, at }` for one commit of main. Nothing
 * that the author of a change can set may count as a mark. Until such a place
 * exists, there is no mark, and no build is signed without an approval file.
 */
export function readMark(commit) {
  throw new Error(`No reader's mark can be read for ${commit}`);
}

/** Every change needs the yes of a reader, and some need the one for security. */
export async function requireMarks(changes, read = readMark, now = Date.now()) {
  assert.ok(changes.length > 0, 'Nothing has changed');
  for (const { commit, needsSecurity } of changes) {
    assert.match(commit ?? '', COMMIT);
    assert.equal(typeof needsSecurity, 'boolean');
    const mark = await read(commit);
    assert.equal(mark?.commit, commit, 'A mark for something else');
    assert.equal(mark.read, true, `No reader said yes to ${commit}`);
    assert.match(mark.by ?? '', NAME, 'A mark without a reader');
    assert.ok(Date.parse(mark.at) <= now, 'A mark without a time');
    if (needsSecurity)
      assert.equal(mark.security, true, `No security yes for ${commit}`);
  }
}
