import pins from './wave1-native-history-baseline-pins.json' with { type: 'json' };
import { compareUrl } from './github-compare-summary.mjs';
import { isWave1PublisherBranch } from './wave1-independent-publication.mjs';
import { dispatchWorkflow } from './wave1-native-history-app.mjs';
import { receiptVersionKey } from './wave1-native-publication-receipt.mjs';
import { servingVersionId } from './wave1-production-supersede.mjs';
import { secretReleaseFor } from './wave1-secret-baseline.mjs';

const shaPattern = /^[a-f0-9]{40}$/u;
const fingerprintPattern = /^[a-f0-9]{64}$/u;
const ownerPattern = /^[a-z\d][a-z\d-]{0,38}$/u;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u;
const productionRepository = 'tutur3u/platform';
const manualApps = new Set(['calendar', 'drive', 'finance']);

export const ownerBaselineOutcome = 'owner-publication-baseline';

export function needsOwnerBaseline(env, app) {
  return env.GITHUB_REPOSITORY === productionRepository && manualApps.has(app);
}

export class PublicationHistoryBaselineError extends Error {
  constructor(kind) {
    super('Owner publication baseline ' + kind + '; publication refused');
    this.name = 'PublicationHistoryBaselineError';
    this.kind = kind;
  }
}

function requireBaseline(condition, kind) {
  if (!condition) throw new PublicationHistoryBaselineError(kind);
}

const isSha = (value) => typeof value === 'string' && shaPattern.test(value);
const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

function timestamp(value) {
  if (typeof value !== 'string' || !timestampPattern.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) &&
    new Date(ms).toISOString().replace('.000Z', 'Z') === value
    ? ms
    : NaN;
}

function validMarker(marker) {
  return (
    marker?.schema === 1 &&
    Object.keys(marker).length === 12 &&
    positiveInteger(marker.cutoffRun) &&
    positiveInteger(marker.cutoffAttempt) &&
    isSha(marker.cutoffSha) &&
    isSha(marker.servingSha) &&
    typeof marker.versionFingerprint === 'string' &&
    fingerprintPattern.test(marker.versionFingerprint) &&
    typeof marker.owner === 'string' &&
    ownerPattern.test(marker.owner) &&
    typeof marker.audit === 'string' &&
    /^[A-Z][A-Z0-9-]{1,23}-[1-9]\d{0,11}$/u.test(marker.audit) &&
    timestamp(marker.observedAt) <= Date.now()
  );
}

export function assertCoveredRun(run, baseline) {
  requireBaseline(
    run.status === 'completed' &&
      timestamp(run.updated_at) < timestamp(baseline.observedAt),
    'late-or-unverifiable-run'
  );
  if (run.id === baseline.cutoffRun)
    requireBaseline(
      run.head_sha === baseline.cutoffSha &&
        run.run_attempt === baseline.cutoffAttempt &&
        isWave1PublisherBranch(run.head_branch),
      'cutoff-identity-mismatch'
    );
}

/**
 * Only a tag object pinned in the protected source tree can authorize a cutoff.
 * Workflow artifacts and GitHub's tagger string cannot confer that authority.
 */
export async function readOwnerBaseline({
  env,
  app,
  worker,
  sha,
  read,
  readCompare,
  observeRead,
  // The committed pins name production tags; another repository has none.
  baselinePins = env.GITHUB_REPOSITORY === productionRepository ? pins : {},
  requireOwnerBaseline = false,
}) {
  const repository = env.GITHUB_REPOSITORY;
  const base = 'https://api.github.com/repos/' + repository;
  const name = 'wave1-baseline/' + app;
  const refUrl = base + '/git/ref/tags/' + name;
  const pin = await observeRead(
    refUrl,
    () => {
      requireBaseline(
        baselinePins &&
          typeof baselinePins === 'object' &&
          !Array.isArray(baselinePins),
        'invalid-pin'
      );
      const approved = Object.hasOwn(baselinePins, app)
        ? baselinePins[app]
        : undefined;
      requireBaseline(
        approved !== undefined || !requireOwnerBaseline,
        'missing'
      );
      requireBaseline(approved === undefined || isSha(approved), 'invalid-pin');
      return approved;
    },
    'code-owner-reviewed Git tag object pin'
  );
  if (pin === undefined) return undefined;

  const checkRef = () =>
    observeRead(
      refUrl,
      async () => {
        const ref = await read(refUrl);
        requireBaseline(
          ref?.ref === 'refs/tags/' + name &&
            ref.object?.type === 'tag' &&
            ref.object.sha === pin,
          'untrusted-tag'
        );
      },
      'protected per-app tag points to the reviewed object'
    );
  await checkRef();

  const tagUrl = base + '/git/tags/' + pin;
  const marker = await observeRead(
    tagUrl,
    async () => {
      const tag = await read(tagUrl);
      let record;
      try {
        record = JSON.parse(tag?.message);
      } catch {
        throw new PublicationHistoryBaselineError('invalid-marker');
      }
      requireBaseline(
        tag?.sha === pin &&
          tag.tag === name &&
          tag.object?.type === 'commit' &&
          validMarker(record) &&
          tag.object.sha === record.servingSha &&
          tag.tagger?.name === record.owner &&
          timestamp(tag.tagger.date) >= timestamp(record.observedAt),
        'invalid-marker'
      );
      requireBaseline(
        record.repository === repository &&
          record.app === app &&
          record.worker === worker &&
          record.cutoffRun < Number(env.GITHUB_RUN_ID),
        'identity-mismatch'
      );
      return record;
    },
    'reviewed app, Worker, serving SHA and earlier cutoff identity'
  );

  // GitHub includes file patches only on page 1. The ancestry proof uses
  // summary fields: comparing the release source against the serving SHA binds
  // the source as the base and the serving SHA as the merge base.
  const compare = compareUrl(repository, sha, marker.servingSha);
  await observeRead(
    compare,
    async () => {
      const relation = await readCompare(compare);
      requireBaseline(
        ['behind', 'identical'].includes(relation?.status) &&
          relation.base_commit?.sha === sha &&
          relation.merge_base_commit?.sha === marker.servingSha,
        'non-ancestor'
      );
    },
    'reviewed serving SHA is an ancestor of the exact release source'
  );

  const cutoffUrl = base + '/actions/runs/' + marker.cutoffRun;
  await observeRead(
    cutoffUrl,
    async () => {
      const run = await read(cutoffUrl);
      requireBaseline(
        run?.id === marker.cutoffRun &&
          [
            '.github/workflows/' + dispatchWorkflow,
            '.github/workflows/vercel-production.yaml',
          ].includes(run.path),
        'cutoff-identity-mismatch'
      );
      assertCoveredRun(run, marker);
    },
    'exact completed cutoff run and attempt',
    {
      run: marker.cutoffRun,
      attempt: marker.cutoffAttempt,
    }
  );
  return { ...marker, checkRef };
}

export function baselineServingProof(
  baseline,
  rollback,
  servingSourceSha,
  secretRelease
) {
  const versionId = servingVersionId(rollback);
  const ok = (id, sourceSha) =>
    (!sourceSha || sourceSha === baseline.servingSha) &&
    markerVersionFingerprint(baseline, id) === baseline.versionFingerprint;
  // Today's proof first, unchanged; a secret-write serving version may also
  // match a marker fingerprinted as its walked release.
  const release = secretReleaseFor(secretRelease, rollback);
  requireBaseline(
    versionId &&
      (ok(versionId, servingSourceSha) ||
        (release && ok(release.releaseId, release.sha))),
    'serving-version-mismatch'
  );
  return { kind: ownerBaselineOutcome, versionId, sha: baseline.servingSha };
}

export function markerVersionFingerprint(marker, versionId) {
  return receiptVersionKey(
    {
      schema: 2,
      app: marker.app,
      worker: marker.worker,
      sha: marker.servingSha,
      runId: String(marker.cutoffRun),
      runAttempt: String(marker.cutoffAttempt),
    },
    versionId
  );
}

export function markerAuditKey(run) {
  return [run.id, run.run_attempt, run.status, run.updated_at];
}
