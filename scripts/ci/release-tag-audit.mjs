import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { parseReleaseTagRef } from './independent-release-ci.mjs';

export const REPOSITORY = 'tutur3u/platform';
export const EXPECTED_DEPLOY_KEY_ID = 174847103;
export const EXPECTED_WRITER_TITLE_SHA256 =
  '4e1c2974faae91f6e109f8258586516b29a49ac1124b8e7546d5757122a0227f';
export const EXPECTED_DEPLOY_KEY_FINGERPRINT =
  'SHA256:EgxDApMgLyEFgqtSc8A8i+29sD67nFJMo1cW1+L757A';
export const IMMUTABLE_RULESET_ID = 29675810;
export const MAIN_UPDATE_RULESET_ID = 29296247;
export const MAIN_QUEUE_RULESET_ID = 30668872;
export const MAIN_PULL_REQUEST_RULESET_ID = 30642562;
export const CREATION_RULESET_ID = 29675811;

const SHA = /^[a-f0-9]{40}$/u;
const MAX_TAG_PEEL = 3;

/**
 * Computes the OpenSSH SHA-256 fingerprint (`SHA256:<unpadded-base64>`) from a
 * public key string (`<type> <base64-blob> [comment]`).
 */
export function sshKeyFingerprint(publicKey) {
  assert.equal(typeof publicKey, 'string', 'Deploy key text must be a string');
  const parts = publicKey.trim().split(/\s+/u);
  assert.ok(parts.length >= 2, 'Malformed SSH public key');
  const blob = Buffer.from(parts[1], 'base64');
  assert.ok(blob.length > 0, 'Empty SSH public key blob');
  const digest = createHash('sha256')
    .update(blob)
    .digest('base64')
    .replace(/=+$/u, '');
  return `SHA256:${digest}`;
}

async function githubApiJson(path, { fetcher, token }) {
  assert.ok(token, 'GH_TOKEN or GITHUB_TOKEN is required for admin audit');
  const response = await fetcher(
    `https://api.github.com/repos/${REPOSITORY}/${path}`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'tuturuuu-release-tag-audit',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    }
  );
  if (!response.ok) {
    throw new Error(`GitHub API ${path} returned ${response.status}`);
  }
  return response.json();
}

export function auditDeployKeys(
  keys,
  {
    expectedId = EXPECTED_DEPLOY_KEY_ID,
    expectedTitleHash = EXPECTED_WRITER_TITLE_SHA256,
    expectedFingerprint = EXPECTED_DEPLOY_KEY_FINGERPRINT,
  } = {}
) {
  const findings = [];
  if (!Array.isArray(keys)) {
    return [{ code: 'DEPLOY_KEYS_MALFORMED', detail: 'Expected array' }];
  }
  if (keys.length !== 1) {
    findings.push({
      code: 'DEPLOY_KEY_COUNT_DRIFT',
      detail: `Expected exactly 1 deploy key, found ${keys.length}`,
      keyIds: keys.map((k) => k?.id),
    });
  }
  for (const key of keys) {
    let fingerprint = 'INVALID';
    try {
      fingerprint = sshKeyFingerprint(key?.key);
    } catch (error) {
      findings.push({
        code: 'DEPLOY_KEY_MALFORMED',
        keyId: key?.id,
        detail: error.message,
      });
      continue;
    }
    if (
      key?.id !== expectedId ||
      key.enabled !== true ||
      key.read_only !== false ||
      fingerprint !== expectedFingerprint
    ) {
      findings.push({
        code: 'UNEXPECTED_DEPLOY_KEY',
        keyId: key?.id,
        fingerprint,
        expectedId,
        expectedFingerprint,
      });
    } else if (
      typeof key.title !== 'string' ||
      createHash('sha256').update(key.title).digest('hex') !== expectedTitleHash
    ) {
      findings.push({
        code: 'DEPLOY_KEY_TITLE_DRIFT',
        keyId: key?.id,
        expectedTitleHash,
      });
    }
  }
  return findings;
}

export function auditRulesets(rulesets) {
  const findings = [];
  if (!Array.isArray(rulesets)) {
    return [{ code: 'RULESETS_MALFORMED', detail: 'Expected array' }];
  }
  const byId = new Map(rulesets.map((r) => [r?.id, r]));

  const verdicts = {
    type: 'required_status_checks',
    parameters: {
      do_not_enforce_on_create: true,
      strict_required_status_checks_policy: false,
      required_status_checks: ['Test', 'Types'].map((label) => ({
        context: 'Queue verdict: ' + label,
        integration_id: 15368,
      })),
    },
  };
  // Only the landing key may pass the queue and pull request rules. The
  // verdicts and the ref integrity rule bind every writer, the key included.
  const landingKey = [
    { actor_id: null, actor_type: 'DeployKey', bypass_mode: 'always' },
  ];
  const protections = [
    [30776337, [verdicts], []],
    [29296243, [{ type: 'deletion' }, { type: 'non_fast_forward' }], []],
    [
      MAIN_QUEUE_RULESET_ID,
      [
        {
          type: 'merge_queue',
          parameters: {
            check_response_timeout_minutes: 120,
            grouping_strategy: 'ALLGREEN',
            max_entries_to_build: 3,
            max_entries_to_merge: 1,
            merge_method: 'SQUASH',
            min_entries_to_merge: 1,
            min_entries_to_merge_wait_minutes: 2,
          },
        },
        verdicts,
      ],
      landingKey,
    ],
    [
      MAIN_PULL_REQUEST_RULESET_ID,
      [
        {
          type: 'pull_request',
          parameters: {
            allowed_merge_methods: ['squash'],
            dismiss_stale_reviews_on_push: false,
            dismissal_restriction: { allowed_actors: [], enabled: false },
            require_code_owner_review: false,
            require_extra_approval_for_unattributed_changes: true,
            require_last_push_approval: false,
            required_approving_review_count: 0,
            required_review_thread_resolution: false,
            required_reviewers: [],
          },
        },
      ],
      landingKey,
    ],
  ];
  for (const [id, rules, bypass] of protections) {
    const rule = byId.get(id);
    if (
      rule?.target !== 'branch' ||
      rule.enforcement !== 'active' ||
      !isDeepStrictEqual(rule.conditions, {
        ref_name: { include: ['refs/heads/main'], exclude: [] },
      }) ||
      !isDeepStrictEqual(rule.bypass_actors, bypass) ||
      !isDeepStrictEqual(rule.rules, rules)
    )
      findings.push({ code: 'MAIN_PROTECTION_DRIFT', rulesetId: id });
  }

  const immutable = byId.get(IMMUTABLE_RULESET_ID);
  if (!immutable) {
    findings.push({
      code: 'IMMUTABLE_RULESET_MISSING',
      rulesetId: IMMUTABLE_RULESET_ID,
    });
  } else {
    if (immutable.enforcement !== 'active') {
      findings.push({
        code: 'IMMUTABLE_RULESET_INACTIVE',
        rulesetId: IMMUTABLE_RULESET_ID,
        enforcement: immutable.enforcement,
      });
    }
    const bypass = Array.isArray(immutable.bypass_actors)
      ? immutable.bypass_actors
      : null;
    if (!bypass || bypass.length !== 0) {
      findings.push({
        code: 'IMMUTABLE_RULESET_BYPASS_DRIFT',
        rulesetId: IMMUTABLE_RULESET_ID,
        bypassActors: bypass,
      });
    }
    const includes = immutable.conditions?.ref_name?.include;
    if (
      !Array.isArray(includes) ||
      !includes.includes('refs/tags/release/**')
    ) {
      findings.push({
        code: 'IMMUTABLE_RULESET_SCOPE_DRIFT',
        rulesetId: IMMUTABLE_RULESET_ID,
        include: includes,
      });
    }
    const ruleTypes = new Set(
      (Array.isArray(immutable.rules) ? immutable.rules : []).map(
        (r) => r?.type
      )
    );
    for (const required of ['update', 'deletion', 'non_fast_forward']) {
      if (!ruleTypes.has(required)) {
        findings.push({
          code: 'IMMUTABLE_RULESET_RULE_MISSING',
          rulesetId: IMMUTABLE_RULESET_ID,
          missingRule: required,
        });
      }
    }
  }

  const creation = byId.get(CREATION_RULESET_ID);
  if (!creation) {
    findings.push({
      code: 'CREATION_RULESET_MISSING',
      rulesetId: CREATION_RULESET_ID,
    });
  } else {
    if (creation.enforcement !== 'active') {
      findings.push({
        code: 'CREATION_RULESET_INACTIVE',
        rulesetId: CREATION_RULESET_ID,
        enforcement: creation.enforcement,
      });
    }
    const actors = creation.bypass_actors;
    if (
      creation.target !== 'tag' ||
      !Array.isArray(actors) ||
      actors.length !== 2 ||
      !actors.some(
        (a) =>
          a?.actor_type === 'RepositoryRole' &&
          a.actor_id === 5 &&
          a.bypass_mode === 'always'
      ) ||
      !actors.some(
        (a) =>
          a?.actor_type === 'DeployKey' &&
          a.actor_id === null &&
          a.bypass_mode === 'always'
      )
    ) {
      findings.push({
        code: 'CREATION_RULESET_UNEXPECTED_BYPASS',
        rulesetId: CREATION_RULESET_ID,
      });
    }
    if (
      !Array.isArray(actors) ||
      !actors.some((a) => a?.actor_type === 'DeployKey')
    ) {
      findings.push({
        code: 'CREATION_RULESET_DEPLOY_KEY_BYPASS_MISSING',
        rulesetId: CREATION_RULESET_ID,
      });
    }
    const includes = creation.conditions?.ref_name?.include;
    const excludes = creation.conditions?.ref_name?.exclude;
    if (
      !Array.isArray(includes) ||
      includes.length !== 1 ||
      !Array.isArray(excludes) ||
      excludes.length !== 0 ||
      !includes.includes('refs/tags/release/**')
    ) {
      findings.push({
        code: 'CREATION_RULESET_SCOPE_DRIFT',
        rulesetId: CREATION_RULESET_ID,
        include: includes,
      });
    }
    const ruleTypes = new Set(
      (Array.isArray(creation.rules) ? creation.rules : []).map((r) => r?.type)
    );
    if (creation.rules?.length !== 1 || !ruleTypes.has('creation')) {
      findings.push({
        code: 'CREATION_RULESET_RULE_MISSING',
        rulesetId: CREATION_RULESET_ID,
        missingRule: 'creation',
      });
    }
  }

  // An active update rule would also let admins merge around the queue.
  const update = byId.get(MAIN_UPDATE_RULESET_ID);
  if (update && update.enforcement !== 'disabled') {
    findings.push({
      code: 'MAIN_UPDATE_RULESET_DRIFT',
      rulesetId: MAIN_UPDATE_RULESET_ID,
    });
  }

  for (const ruleset of rulesets) {
    if (
      [
        CREATION_RULESET_ID,
        MAIN_QUEUE_RULESET_ID,
        MAIN_PULL_REQUEST_RULESET_ID,
      ].includes(ruleset?.id)
    )
      continue;
    const actors = Array.isArray(ruleset?.bypass_actors)
      ? ruleset.bypass_actors
      : [];
    if (actors.some((a) => a?.actor_type === 'DeployKey')) {
      findings.push({
        code: 'UNEXPECTED_DEPLOY_KEY_BYPASS',
        rulesetId: ruleset?.id,
        name: ruleset?.name,
        target: ruleset?.target,
      });
    }
  }
  return findings;
}

async function resolveTagCommit(refEntry, { fetcher, token }) {
  let obj = refEntry?.object;
  for (let hop = 0; hop < MAX_TAG_PEEL; hop++) {
    if (
      obj?.type === 'commit' &&
      typeof obj.sha === 'string' &&
      SHA.test(obj.sha)
    ) {
      return obj.sha;
    }
    if (
      obj?.type !== 'tag' ||
      typeof obj.sha !== 'string' ||
      !SHA.test(obj.sha)
    ) {
      return null;
    }
    const peeled = await githubApiJson(`git/tags/${obj.sha}`, {
      fetcher,
      token,
    });
    obj = peeled?.object;
  }
  return null;
}

export async function auditReleaseTags({
  fetcher = fetch,
  token,
  mainSha,
  tagRefs,
  knownClaims,
}) {
  const findings = [];
  const resolvedMainSha =
    mainSha ??
    (await githubApiJson('git/ref/heads/main', { fetcher, token }))?.object
      ?.sha;
  assert.match(resolvedMainSha ?? '', SHA, 'Cannot resolve refs/heads/main');

  const refs =
    tagRefs ??
    (await githubApiJson('git/matching-refs/tags/release/', {
      fetcher,
      token,
    }));
  if (!Array.isArray(refs)) {
    return [{ code: 'RELEASE_TAGS_MALFORMED', detail: 'Expected array' }];
  }

  for (const entry of refs) {
    const ref = entry?.ref;
    if (typeof ref !== 'string' || !ref.startsWith('refs/tags/release/'))
      continue;
    const parsed = parseReleaseTagRef(ref);
    if (!parsed) {
      findings.push({ code: 'MALFORMED_RELEASE_TAG', ref });
      continue;
    }
    const sha = await resolveTagCommit(entry, { fetcher, token });
    if (!sha) {
      findings.push({ code: 'UNRESOLVABLE_RELEASE_TAG', ref });
      continue;
    }
    if (!sha.startsWith(parsed.sha12)) {
      findings.push({
        code: 'TAG_SHA_PREFIX_MISMATCH',
        ref,
        sha,
        expectedPrefix: parsed.sha12,
      });
      continue;
    }
    if (sha !== resolvedMainSha) {
      const cmp = await githubApiJson(
        `compare/${sha}...${resolvedMainSha}?per_page=1&page=2`,
        { fetcher, token }
      );
      if (
        cmp?.status !== 'ahead' ||
        cmp?.behind_by !== 0 ||
        cmp?.base_commit?.sha !== sha ||
        cmp?.merge_base_commit?.sha !== sha
      ) {
        findings.push({
          code: 'ROGUE_OFF_MAIN_RELEASE_TAG',
          ref,
          sha,
          mainSha: resolvedMainSha,
          status: cmp?.status,
          behindBy: cmp?.behind_by,
        });
        continue;
      }
    }
    if (knownClaims && !knownClaims.has(`${parsed.scope}\0${sha}`)) {
      findings.push({
        code: 'UNCLAIMED_RELEASE_TAG',
        ref,
        scope: parsed.scope,
        sha,
      });
    }
  }
  return findings;
}

async function githubApiPaginated(basePath, { fetcher, token, maxPages = 10 }) {
  const all = [];
  for (let page = 1; page <= maxPages; page++) {
    const sep = basePath.includes('?') ? '&' : '?';
    const items = await githubApiJson(
      `${basePath}${sep}per_page=100&page=${page}`,
      {
        fetcher,
        token,
      }
    );
    assert.ok(Array.isArray(items), `Expected paginated array for ${basePath}`);
    all.push(...items);
    if (items.length < 100) return all;
  }
  throw new Error(
    `Pagination limit (${maxPages} pages) exceeded for ${basePath}`
  );
}

export async function runReleaseTagAudit({
  fetcher = fetch,
  token,
  knownClaims,
} = {}) {
  const keys = await githubApiPaginated('keys', { fetcher, token });
  const rulesetSummaries = await githubApiPaginated('rulesets', {
    fetcher,
    token,
  });
  const rulesets = await Promise.all(
    (Array.isArray(rulesetSummaries) ? rulesetSummaries : []).map((summary) =>
      githubApiJson(`rulesets/${summary.id}`, { fetcher, token })
    )
  );
  const findings = [
    ...auditDeployKeys(keys),
    ...auditRulesets(rulesets),
    ...(await auditReleaseTags({ fetcher, token, knownClaims })),
  ];
  return {
    ok: findings.length === 0,
    checkedAt: new Date().toISOString(),
    deployKeyCount: Array.isArray(keys) ? keys.length : -1,
    rulesetsChecked: rulesets.length,
    findings,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  runReleaseTagAudit({ token })
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      if (!report.ok) process.exitCode = 1;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
