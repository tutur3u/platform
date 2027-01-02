import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ANSWER_FINDING, verifyFindings } from '../desktop-idle/visibility.mjs';
import { receiptFrom } from './receipt.mjs';
import { assertRechecksPassed, decide } from './recheck.mjs';

// The signing results come from the complete job list. Both matrix results
// belong to this run, whose individual jobs the finish gate also reads.
export function repeatReceipt(env, { value, results }) {
  assertRechecksPassed(env.JOB_RESULTS);
  // Only the finish gate has checked every trial of this run.
  const answer = JSON.parse(env.ANSWER_FINDINGS);
  answer.push(ANSWER_FINDING);
  const { upgrade, idle } = JSON.parse(env.JOB_RESULTS);
  const { signing, earlier } = value;
  const { release, successor } = signing.files;
  return {
    ...receiptFrom(
      {
        ...env,
        GITHUB_RUN_ID: signing.run,
        RELEASE_EXPECTED_SHA: signing.tools_sha,
        RELEASE_APPROVAL_ID: signing.approval_id,
        RELEASE_CLAIM_ID: signing.claim_id,
        RELEASE_TAR_SHA256: release.tar,
        RELEASE_SEALED_SHA256: release.sealed,
        SUCCESSOR_TAR_SHA256: successor.tar,
        SUCCESSOR_SEALED_SHA256: successor.sealed,
        JOB_RESULTS: JSON.stringify({ ...results, upgrade, idle }),
      },
      { repeat: true }
    ),
    signing_artifacts: { release: release.id, successor: successor.id },
    checked_again: {
      run: env.GITHUB_RUN_ID,
      dispatch_sha: env.GITHUB_SHA,
      tools_sha: value.tools_sha,
      claim_id: value.claim_id,
      approval_id: env.RELEASE_APPROVAL_ID,
      earlier,
    },
    idle_findings: verifyFindings({
      draft: JSON.parse(env.DRAFT_FINDINGS),
      answer,
      clean: JSON.parse(env.CLEAN_FINDINGS),
      deleted: JSON.parse(env.DELETED_FINDINGS),
    }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const facts = await decide('finish', process.env);
  const receipt = repeatReceipt(process.env, facts);
  writeFileSync(
    'stable-receipt.json',
    JSON.stringify(receipt, null, 2) + '\n',
    { flag: 'wx' }
  );
}
