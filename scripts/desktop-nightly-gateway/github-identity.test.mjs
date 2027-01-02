import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { identityFor, OWNER_ID, REPOSITORY_ID } from './github-identity.mjs';
import { PLACES, WORKFLOWS } from './worker.mjs';

const githubIdentity = identityFor({
  audience: PLACES.nightly.audience,
  environment: 'desktop-nightly-publish',
  workflows: WORKFLOWS,
});
const workflowOf = (name) => {
  const reference = `tutur3u/platform/.github/workflows/${name}.yaml@refs/heads/main`;
  return { workflow_ref: reference, job_workflow_ref: reference };
};

const now = Date.parse('2027-01-02T01:00:00.000Z');
const sha = 'a'.repeat(40);
const withdrawal = workflowOf('desktop-nightly-withdraw');
const signing = workflowOf('desktop-preview-release');

test('GitHub claims are accepted only after verifying a real signature', async () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = {
    ...pair.publicKey.export({ format: 'jwk' }),
    kid: 'test-key',
    alg: 'RS256',
    use: 'sig',
  };
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: key.kid });
  const claims = {
    iss: 'https://token.actions.githubusercontent.com',
    aud: 'tuturuuu-desktop-nightly-publish',
    repository: 'tutur3u/platform',
    repository_id: REPOSITORY_ID,
    repository_owner_id: OWNER_ID,
    actor_id: '81307469',
    ref: 'refs/heads/main',
    ref_type: 'branch',
    environment: 'desktop-nightly-publish',
    sub: 'repo:tutur3u/platform:environment:desktop-nightly-publish',
    ...workflowOf('desktop-nightly-promotion'),
    runner_environment: 'github-hosted',
    jti: 'test-id',
    workflow_sha: sha,
    sha,
    run_id: '20',
    run_attempt: '1',
    event_name: 'workflow_dispatch',
    iat: now / 1000 - 5,
    nbf: now / 1000 - 5,
    exp: now / 1000 + 60,
  };
  function bearer(overrides = {}, corrupt = false, algorithm = 'RS256') {
    const algorithmHeader =
      algorithm === 'RS256' ? header : encode({ alg: algorithm, kid: key.kid });
    const content = algorithmHeader + '.' + encode({ ...claims, ...overrides });
    const signature = sign('sha256', Buffer.from(content), pair.privateKey);
    if (corrupt) signature[0] ^= 1;
    return 'Bearer ' + content + '.' + signature.toString('base64url');
  }
  let downloads = 0;
  const verifier = {
    now: () => now,
    fetch: async (url) => {
      downloads++;
      assert.equal(
        url,
        'https://token.actions.githubusercontent.com/.well-known/jwks'
      );
      return Response.json({ keys: [key] });
    },
  };
  await assert.rejects(
    githubIdentity(bearer({ repository: 'other' }), verifier)
  );
  assert.equal(downloads, 0);
  const { claims: _, ...known } = await githubIdentity(bearer(), verifier);
  assert.deepEqual(known, {
    action: 'publish',
    event: 'workflow_dispatch',
    actor: '81307469',
    run: '20',
    tools: sha,
  });
  const plain = bearer({ job_workflow_ref: undefined });
  assert.equal((await githubIdentity(plain, verifier)).run, '20');
  const actionOf = async (claims) =>
    (await githubIdentity(bearer(claims), verifier)).action;
  assert.equal(await actionOf(signing), 'record');
  assert.equal(await actionOf(withdrawal), 'withdraw');
  // The daily run starts a withdrawal with a token of GitHub.
  const byGitHub = { actor_id: '41898282' };
  assert.equal(await actionOf({ ...withdrawal, ...byGitHub }), 'withdraw');
  // So does the schedule with a signing run, which looks at that itself.
  assert.equal(await actionOf({ ...signing, ...byGitHub }), 'record');
  assert.equal(downloads, 1);
  for (const claims of [
    { run_attempt: '2' },
    { event_name: 'pull_request' },
    { environment: 'other' },
    { workflow_ref: 'other' },
    { aud: 'other' },
    { iss: 'other' },
    { repository: 'other' },
    { ref: 'refs/heads/other' },
    { sub: 'other' },
    { runner_environment: 'self-hosted' },
    { job_workflow_ref: 'other' },
    { exp: now / 1000 },
    { jti: '' },
    { workflow_sha: 'b'.repeat(40) },
    { iat: now / 1000 - 601 },
    { iat: now / 1000 + 60 },
    { repository_id: '10' },
    { repository_owner_id: '10' },
    { aud: PLACES.test.audience },
    { actor_id: '10' },
    { event_name: 'schedule' },
    byGitHub,
    { ...signing, actor_id: '10' },
    { ...signing, event_name: 'schedule' },
    { ...withdrawal, actor_id: '10' },
    { ...withdrawal, event_name: 'schedule' },
    workflowOf('desktop-stable-offer'),
    // A shared workflow has no say, whatever calls it.
    { workflow_ref: withdrawal.workflow_ref },
  ])
    await assert.rejects(
      githubIdentity(bearer(claims), verifier),
      /Untrusted publication/u
    );
  await assert.rejects(
    githubIdentity(bearer({}, false, 'HS256'), verifier),
    /Invalid identity header/u
  );
  await assert.rejects(
    githubIdentity(bearer({}, true), verifier),
    /Invalid identity signature/u
  );
});
