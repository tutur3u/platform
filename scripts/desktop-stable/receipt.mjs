// Usage: receipt.mjs FILE
// Writes what this run made and checked, once every check has passed. It has
// checksums and no app, so everybody may read it. It allows nothing: publishing
// is a decision and a run of its own.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  assertPassed,
  LISTS,
  OLDER,
  PUBLIC,
  requestFrom,
  SUCCESSOR,
} from './contract.mjs';
import { engine } from './engine-pin.mjs';
import { fixesNow } from './fixes.mjs';
import { SEALED } from './transport.mjs';

const SUM = /^[a-f0-9]{64}$/u;
export function receiptFrom(env, { repeat = false } = {}) {
  const request = requestFrom({ ...env, RELEASE_PART: 'release' });
  assertPassed(env.JOB_RESULTS);
  const sums = {
    release_tar: env.RELEASE_TAR_SHA256,
    [SEALED]: env.RELEASE_SEALED_SHA256,
    successor_tar: env.SUCCESSOR_TAR_SHA256,
    successor_sealed: env.SUCCESSOR_SEALED_SHA256,
  };
  for (const [name, sum] of Object.entries(sums))
    if (!SUM.test(sum ?? '')) throw new Error(`${name} has no checksum`);
  if (!/^[1-9]\d*$/u.test(env.GITHUB_RUN_ID ?? ''))
    throw new Error('The run has no number');
  return {
    schema: 1,
    app: PUBLIC.id,
    ...request,
    // The commit in `source` with this patch is exactly this app.
    fixes: fixesNow(),
    migrationCheck: 'skipped-desktop-no-server-database-change',
    run: env.GITHUB_RUN_ID,
    engine: {
      name: engine.name,
      commit: engine.commit,
      sha256_before_signing: engine.sha256,
      data_format: engine.lumenFormat,
    },
    updated_from: Object.values(OLDER).map(({ version, byHand, sha256 }) => ({
      version,
      by: byHand ? 'the disk image, by hand' : 'its own updater',
      sha256,
    })),
    went_back_to: Object.keys(OLDER),
    list_of_updates: `${PUBLIC.releases}${LISTS.release}`,
    // The signing workflow has a deletion job. The repeat leaves both files locked.
    successor: {
      ...SUCCESSOR,
      private: true,
      deletion: repeat
        ? 'GitHub artifact expiry'
        : 'see the job "Delete the private files" of this run',
    },
    sha256: sums,
    published: false,
    needed_before_publishing: [
      repeat
        ? 'a successful repeat with all seven trials and this receipt'
        : 'a green deletion of the private files',
      'licence clearance',
      'word for this version',
    ],
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [file, ...rest] = process.argv.slice(2);
  if (!file || rest.length) throw new Error('One new file is required');
  const receipt = `${JSON.stringify(receiptFrom(process.env), null, 2)}\n`;
  writeFileSync(file, receipt, { flag: 'wx' });
  process.stdout.write(receipt);
}
