// Compares the tools of a run with those that were read. The approved checksums are
// part of each gateway, so a merge alone can't change them.
import { digestOfText, MAIN, need, readText } from './requests.mjs';

/** GitHub answers this many questions of one Worker at the same time. */
const AT_ONCE = 5;

/** A file of one commit, which is public and never changes. */
const readAtCommit = (commit, path) =>
  readText(MAIN.replace('/main/', `/${commit}/`) + path);

/**
 * `part` is `files` for the run that signs, and `offering` for the one that checks
 * and offers. `assertRule` can look at more of that commit. GitHub's token names the
 * commit, not the caller. A commit never changes, so a yes is asked for only once.
 */
export function toolsCheck(
  approved,
  { part = 'files', assertRule = async () => {}, readAt = readAtCommit } = {}
) {
  const fine = new Set();
  return async ({ tools: commit }) => {
    const files = Object.entries(approved?.[part] ?? {});
    need(files.length > 0, 403, 'not-approved');
    if (fine.has(commit)) return;
    await assertRule((path) => readAt(commit, path));
    for (let from = 0; from < files.length; from += AT_ONCE)
      await Promise.all(
        files.slice(from, from + AT_ONCE).map(async ([path, sum]) => {
          const text = await readAt(commit, path);
          need((await digestOfText(text)) === sum, 409, 'other-tools');
        })
      );
    fine.add(commit);
  };
}
