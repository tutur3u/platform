// What the source of this release needs before anything is packed. The app opens
// only an engine that its own signature records. Before the signing, this can ask
// which engine the source demands. `engine-identity.mjs` checks the record and
// the engine itself once both are signed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PUBLIC } from './contract.mjs';
import { PUBLIC_ENGINE } from './engine-identity.mjs';
import { missingSafeguards } from './safeguards.mjs';

const APP = 'apps/desktop/app';
/** How `lumen-start.ts` hands what the signer recorded to that rule. */
const STARTS = [
  /signedIdentity: \(\) => signedIdentity\(engine, run\)/u,
  /'TuturuuuEngineCDHash'/u,
  /return authorizeBuild\(\s*BUNDLE_ID,\s*BUILT\[0\]\?\.number,/u,
];

/**
 * The app starts only an engine that it finds signed under the right name, and
 * asks macOS with its own rule. Stable keeps the name that the saved keys of
 * people belong to, so the rule of this source has to demand exactly that name.
 * What the signer records for that start is checked after the signing.
 */
export async function demandedEngine(folder) {
  const rule = join(folder, APP, 'src/main/engine/verified-launch.ts');
  const { processCheck } = await import(pathToFileURL(rule).href);
  const asked = [];
  await processCheck(PUBLIC.id, 'a'.repeat(40), async (tool, args) => {
    asked.push(args.join(' '));
    return tool.endsWith('ps') ? '1 Sat Jan  2 10:00:00 2027\n' : '';
  })(2, 1);
  // A rule without our certificate would take a program of anybody.
  const ours = `certificate leaf[subject.OU] = "${PUBLIC_ENGINE.team}"`;
  return asked
    .filter((text) => text.includes('anchor apple generic and '))
    .filter((text) => text.includes(ours))
    .flatMap((text) =>
      [...text.matchAll(/identifier "([^"]+)"/gu)].map(([, name]) => name)
    );
}

/** What people can do in this version, as a sentence would deny it. */
const WORKS =
  /export|add(?:ing)? files|create [^,.]*backup|skill|model|xuất|thêm tệp|tạo [^,.]*bản sao lưu|kỹ năng|mô hình/iu;
const DENIES = /can[’']?t|cannot|isn[’']t|chưa|không thể/iu;

/** The sentences that say that something is missing although it is there. */
export const falseDenials = (text) =>
  text
    .split(/(?<=\.)\s+/u)
    .filter((sentence) => DENIES.test(sentence) && WORKS.test(sentence));

/** People with data of 1.0 read this once, before the app opens that data. */
export function isNoticeTrue(strings) {
  const notices = [
    ...strings.matchAll(/olderDetail:\s*'((?:[^'\\]|\\.)*)'/gu),
  ].map(([, text]) => text.replaceAll('\\n', ' '));
  return (
    notices.length === 2 &&
    notices.every((text) => falseDenials(text).length === 0)
  );
}

export async function assertReady(folder) {
  const missing = missingSafeguards(folder);
  const start = readFileSync(
    join(folder, APP, 'src/main/lumen-start.ts'),
    'utf8'
  );
  if (!STARTS.every((pattern) => pattern.test(start)))
    missing.push('the start that takes only the recorded engine');
  const strings = join(folder, APP, 'src/main/strings.ts');
  if (!isNoticeTrue(readFileSync(strings, 'utf8')))
    missing.push('a first notice that denies nothing that works');
  if (missing.length)
    throw new Error(
      `The source is not ready for people: ${missing.join('; ')}`
    );
  let names = [];
  try {
    names = await demandedEngine(folder);
  } catch {
    // It refuses this app at all.
  }
  if (names.join() !== PUBLIC_ENGINE.identifier)
    throw new Error('The app would not start the engine of Stable');
}
