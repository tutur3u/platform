// What one check found, bound to the release it was about. A receipt is only
// written after everything passed, and it allows nothing. The release policy
// reads the same names, so a promotion can rest on it.
import { writeFile } from 'node:fs/promises';

export function receipt(check, expected, found, env, now = new Date()) {
  const { zipSha256, imageSha256, ...release } = expected;
  return {
    schema: 1,
    check,
    ...release,
    artifactSha256: zipSha256,
    imageSha256,
    ...found,
    run: {
      id: env.GITHUB_RUN_ID,
      attempt: env.GITHUB_RUN_ATTEMPT,
      sha: env.GITHUB_SHA,
    },
    checkedAt: now.toISOString(),
  };
}

export async function writeReceipt(path, value) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(path, text, { flag: 'wx' });
  console.log(text);
}
