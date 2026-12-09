import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VINEXT_FAMILIES } from './web-vinext-hosted-provider.mjs';
import { publishFamilies } from './web-vinext-hosted-publish.mjs';

export const SHA = 'a'.repeat(40);
const BEFORE = 'c'.repeat(40);
const DIGEST = 'b'.repeat(64);
export const UPLOAD_FAILED =
  'Version upload failed; inspect provider state before retry';

export const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Yields until `condition` holds; fails after a bounded number of turns. */
export async function until(condition, turns = 200) {
  for (let turn = 0; turn < turns; turn += 1) {
    if (condition()) return;
    await tick();
  }
  throw new Error('Condition did not hold');
}

/** Counts concurrent calls and the peak while each call is pending. */
export function inFlight() {
  const counter = { now: 0, peak: 0 };
  counter.enter = () => {
    counter.now += 1;
    counter.peak = Math.max(counter.peak, counter.now);
  };
  counter.leave = () => {
    counter.now -= 1;
  };
  return counter;
}

/** Uploads that settle only when the test resolves or rejects them. */
export function heldUploads() {
  const launched = [];
  const held = new Map();
  const counter = inFlight();
  return {
    launched,
    counter,
    upload(target) {
      launched.push(target.family);
      counter.enter();
      return new Promise((resolve, reject) => {
        held.set(target.family, {
          resolve() {
            counter.leave();
            resolve({ id: `candidate-${target.family}` });
          },
          reject(error) {
            counter.leave();
            reject(error);
          },
        });
      });
    },
    resolve: (family) => held.get(family).resolve(),
    reject: (family, error) => held.get(family).reject(error),
  };
}

export function uploadError(uploadFailure) {
  return Object.assign(new Error(UPLOAD_FAILED), { uploadFailure });
}

/**
 * Six non-no-op families against a recording provider. Each provider call
 * notes the family's receipt status at the moment of the call.
 */
export function familiesFixture(
  t,
  { families = VINEXT_FAMILIES, upload, snapshotCounter, stageCounter } = {}
) {
  const root = mkdtempSync(join(tmpdir(), 'vinext-upload-concurrency-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'work');
  mkdirSync(directory, { mode: 0o700 });
  const receiptPath = join(root, 'receipt.json');
  const plan = {
    sha: SHA,
    runId: '46406266303',
    mainPushObservedAt: '2026-11-30T10:00:00Z',
    targets: families.map((family) => ({
      family,
      digest: DIGEST,
      seal: { sha: SHA },
    })),
  };
  const calls = [];
  const deployments = new Map();
  const receipt = () => JSON.parse(readFileSync(receiptPath, 'utf8'));
  function note(kind, family) {
    calls.push({ kind, family, status: receipt().families[family]?.status });
  }
  const provider = {
    async snapshot(target) {
      note('snapshot', target.family);
      snapshotCounter?.enter();
      await tick();
      snapshotCounter?.leave();
      const deployment = {
        id: `baseline-${target.family}`,
        versions: [
          { version_id: `preimage-${target.family}`, percentage: 100 },
        ],
      };
      deployments.set(target.family, deployment);
      return {
        deployment,
        version: {
          id: `preimage-${target.family}`,
          annotations: {
            'workers/tag': '',
            'workers/message': `vinext ${target.family} ${BEFORE}`,
          },
        },
        sha: BEFORE,
      };
    },
    async active(family) {
      return deployments.get(family);
    },
    async upload(target, before, folder) {
      note('upload', target.family);
      if (upload) return upload(target, before, folder);
      await tick();
      return { id: `candidate-${target.family}` };
    },
    async assign(target, _expected, shares, marker, hooks = {}) {
      const phase = marker.split(' ')[2];
      note(phase, target.family);
      const staging = phase === 'stage';
      if (staging) stageCounter?.enter();
      hooks.onSending?.();
      await tick();
      if (staging) stageCounter?.leave();
      const deployment = {
        id: `${phase}-${target.family}`,
        versions: Object.entries(shares).map(([version_id, percentage]) => ({
          version_id,
          percentage,
        })),
      };
      deployments.set(target.family, deployment);
      hooks.onAccepted?.(deployment.id);
      return deployment;
    },
    parity: async () => {},
    verifyActive: async () => {},
    smoke: async () => {},
  };
  return {
    families,
    calls,
    receipt,
    execute: () =>
      publishFamilies(plan, {
        provider,
        directory,
        receiptPath,
        checkPin: () => {},
        runIdentity: '123',
      }),
  };
}
