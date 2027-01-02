// Compares the tools of a signing run with those that were read. The approved
// checksums are part of each gateway, so a merge alone can't change them.
import { digestOfText, MAIN, need, readText } from './requests.mjs';

/** GitHub answers this many questions of one Worker at the same time. */
const AT_ONCE = 5;

/** A file of one commit, which is public and never changes. */
const readAtCommit = (commit, path) =>
  readText(MAIN.replace('/main/', `/${commit}/`) + path);

/**
 * `files` has the checksum of the workflow and of the scripts it runs. `assertRule`
 * can look at more of that commit. GitHub's token names the commit, not the caller.
 */
export const toolsCheck =
  (approved, { assertRule = async () => {}, readAt = readAtCommit } = {}) =>
  async ({ tools: commit }) => {
    const files = Object.entries(approved?.files ?? {});
    need(files.length > 0, 403, 'not-approved');
    await assertRule((path) => readAt(commit, path));
    for (let from = 0; from < files.length; from += AT_ONCE)
      await Promise.all(
        files.slice(from, from + AT_ONCE).map(async ([path, sum]) => {
          const text = await readAt(commit, path);
          need((await digestOfText(text)) === sum, 409, 'other-tools');
        })
      );
  };
