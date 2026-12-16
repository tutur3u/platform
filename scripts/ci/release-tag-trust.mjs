#!/usr/bin/env node
// Decides whether an app build job may seal a production artifact.
//
// A branch run is trusted by the workflow's own branch rule (BRANCH_TRUSTED).
// <app> is the release scope the publisher dispatches (infrastructure-cloudflare.yaml
// builds the admin scope). A run on refs/tags/release/<app>/<sha12> is trusted
// only when every check
// holds: it was a workflow_dispatch, the tag names exactly this app and a
// 12-hex prefix of GITHUB_SHA, the tag on origin peels to GITHUB_SHA, and
// GITHUB_SHA is an ancestor of origin/main. A release-tag run that fails any
// check exits non-zero instead of falling back to a fixture artifact, so a
// mistargeted dispatch is visible. The publishers verify main reachability
// again on their own (verify-main-reachability); this check only decides the
// artifact profile and name.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseReleaseTagRef } from './independent-release-ci.mjs';

const SHA = /^[a-f0-9]{40}$/u;
const APP = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const RELEASE_TAG_PREFIX = 'refs/tags/release/';
const MAIN = 'refs/remotes/origin/main';

export const gitRunner =
  (cwd = process.cwd(), exec = execFileSync) =>
  (args) =>
    exec('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120_000,
    }).trim();

function attempt(run, args) {
  try {
    return { ok: true, out: run(args) };
  } catch {
    return { ok: false, out: '' };
  }
}

/**
 * @returns {{ trusted: boolean, reason: string }}
 * @throws when the ref is a release tag that fails any check
 */
export function releaseTagTrust({ app, ref, sha, event, git }) {
  if (!APP.test(String(app ?? ''))) throw new Error(`invalid app: ${app}`);
  // GitHub's startsWith() ignores case, so a workflow gate admits
  // refs/tags/Release/<app>/...; every case variant must reach the exact
  // parser below and be refused there.
  if (
    !String(ref ?? '')
      .toLowerCase()
      .startsWith(RELEASE_TAG_PREFIX)
  ) {
    return { trusted: false, reason: 'not a release tag' };
  }
  if (event !== 'workflow_dispatch') {
    throw new Error(
      `release tag ${ref} is trusted only on workflow_dispatch, not ${event}`
    );
  }
  const tag = parseReleaseTagRef(ref);
  if (!tag) throw new Error(`malformed release tag: ${ref}`);
  if (tag.scope !== app) {
    throw new Error(`release tag ${ref} names ${tag.scope}, not ${app}`);
  }
  if (!SHA.test(String(sha ?? '')))
    throw new Error(`invalid GITHUB_SHA: ${sha}`);
  if (!sha.startsWith(tag.sha12)) {
    throw new Error(`release tag prefix ${tag.sha12} does not match ${sha}`);
  }

  const fetchedTag = attempt(git, [
    'fetch',
    '--no-tags',
    '--filter=tree:0',
    'origin',
    `+${ref}:${ref}`,
  ]);
  if (!fetchedTag.ok) throw new Error(`cannot fetch ${ref} from origin`);
  const peeled = attempt(git, ['rev-parse', '--verify', `${ref}^{commit}`]);
  if (!peeled.ok || peeled.out !== sha) {
    throw new Error(
      `release tag ${ref} peels to ${peeled.out || 'nothing'}, not ${sha}`
    );
  }

  const fetchedMain = attempt(git, [
    'fetch',
    '--no-tags',
    '--filter=tree:0',
    'origin',
    `+refs/heads/main:${MAIN}`,
  ]);
  const main = attempt(git, ['rev-parse', '--verify', `${MAIN}^{commit}`]);
  if (!fetchedMain.ok || !main.ok || !SHA.test(main.out)) {
    throw new Error('cannot read origin/main; refusing the release tag');
  }
  if (!attempt(git, ['merge-base', '--is-ancestor', sha, MAIN]).ok) {
    throw new Error(`${sha} is not an ancestor of origin/main (${main.out})`);
  }
  return { trusted: true, reason: `${tag.tagName} verified on origin/main` };
}

export function decideTrust(env, app, git) {
  const branchTrusted = env.BRANCH_TRUSTED === 'true';
  const tag = releaseTagTrust({
    app,
    ref: env.GITHUB_REF,
    sha: env.GITHUB_SHA,
    event: env.GITHUB_EVENT_NAME,
    git,
  });
  return {
    trusted: branchTrusted || tag.trusted,
    reason: branchTrusted ? 'branch rule' : tag.reason,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const { trusted, reason } = decideTrust(
      process.env,
      process.argv[2],
      gitRunner()
    );
    // Later steps read TRUSTED; the job defines only BRANCH_TRUSTED, so this
    // environment file is the single source of TRUSTED for the job.
    if (process.env.GITHUB_ENV) {
      appendFileSync(process.env.GITHUB_ENV, `TRUSTED=${trusted}\n`);
    }
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `trusted=${trusted}\n`);
    }
    console.log(`trusted=${trusted} (${reason})`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
