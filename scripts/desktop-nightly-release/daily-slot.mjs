import assert from 'node:assert/strict';
import { versionOf } from './contract.mjs';

export const DAILY_ATTEMPTS = 3;
export const CHECKS_PER_DAY = 5;
export const REQUESTS_PER_CHECK = 60;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SHA = /^[a-f0-9]{40}$/u;
const BUILD = /^\d{8}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;

export const vietnamDay = (time) =>
  new Date(time + 7 * HOUR).toISOString().slice(2, 10).replaceAll('-', '');

export function budgetedRead(read) {
  let used = 0;
  return {
    read(path) {
      if (used === REQUESTS_PER_CHECK)
        throw new Error('Nightly request budget exhausted');
      used++;
      return read(path);
    },
    get used() {
      return used;
    },
  };
}

const skip = (reason) => ({ action: 'skip', reason });
const byBuild = (a, b) => Number(b.build) - Number(a.build);

/**
 * Inputs are snapshots from protected main, the publication journal and the
 * admission ledger. The caller must reserve with the ledger revision before it
 * starts work. An incomplete ledger, including an unknown signing result,
 * cannot authorize another signature.
 */
export function additionalSigningAllowed(decision, request, now) {
  return (
    decision?.action === 'second-signing' &&
    decision.reviewed === true &&
    Number.isSafeInteger(decision.reviewPR) &&
    decision.reviewPR > 0 &&
    decision.source === request.source &&
    decision.build === request.build &&
    decision.day === vietnamDay(now) &&
    Number.isSafeInteger(decision.until) &&
    now < decision.until
  );
}

export function dailySlot({
  now,
  enabled,
  ledger,
  candidates,
  lastOffered,
  additionalSigning,
}) {
  assert.ok(Number.isSafeInteger(now) && now > 0, 'Invalid check time');
  if (enabled !== true) return skip('stopped');
  assert.equal(ledger?.complete, true, 'Incomplete Nightly ledger');
  assert.ok(ledger.revision, 'Nightly ledger has no revision');
  assert.equal(
    ledger.offersComplete,
    true,
    'Incomplete Nightly publication history'
  );
  const day = vietnamDay(now);
  const attempts = [...ledger.attempts].sort(byBuild);
  const published = new Set(ledger.offers.map(({ source }) => source));
  const blocked = new Set(ledger.withdrawn);
  const today = attempts.filter(({ build }) => build.startsWith(day));
  const used = new Set();
  for (const attempt of attempts) {
    assert.match(attempt.build, BUILD);
    assert.match(attempt.source, SHA);
    assert.ok(!used.has(attempt.build), 'Duplicate Nightly reservation');
    assert.ok(
      [
        'reserved',
        'signing',
        'failed-before-sign',
        'signed',
        'retired-after-sign',
      ].includes(attempt.status),
      'Unknown signing state'
    );
    used.add(attempt.build);
  }
  const latest = attempts[0];
  const isReplaceable = (attempt) =>
    blocked.has(attempt.build) || attempt.artifact?.expires <= now;
  if (latest && ['reserved', 'signing'].includes(latest.status))
    return skip('signing-result-unknown');
  if (
    latest?.status === 'signed' &&
    !published.has(latest.source) &&
    !blocked.has(latest.build) &&
    Number(latest.build) > Number(lastOffered?.build ?? 0)
  ) {
    const { artifact } = latest;
    assert.match(artifact.zipSha256, DIGEST);
    assert.match(artifact.cipherSha256, DIGEST);
    assert.match(artifact.dmgSha256, DIGEST);
    assert.match(String(artifact.id), /^[1-9]\d*$/u);
    assert.ok(
      Number.isSafeInteger(artifact.created) &&
        Number.isSafeInteger(artifact.expires) &&
        artifact.created <= now &&
        artifact.expires > artifact.created &&
        artifact.expires <= artifact.created + DAY,
      'Invalid signed artifact lifetime'
    );
    if (now < artifact.expires) {
      if (artifact.available !== true) return skip('artifact-unavailable');
      return { action: 'resume', attempt: latest, revision: ledger.revision };
    }
  }
  const expired =
    latest?.status === 'signed' &&
    latest.artifact.expires <= now &&
    !published.has(latest.source);
  if (
    today.some(
      (attempt) =>
        attempt.status === 'signed' &&
        (published.has(attempt.source)
          ? !blocked.has(attempt.build)
          : !isReplaceable(attempt))
    )
  )
    return skip('day-already-signed');
  if (today.length >= DAILY_ATTEMPTS) return skip('attempt-limit');
  if (lastOffered)
    assert.ok(lastOffered.source && lastOffered.build, 'Unknown last offer');
  const minimum = Number(lastOffered?.build ?? 0);
  const signed = attempts.filter(({ status }) =>
    ['signed', 'retired-after-sign'].includes(status)
  );
  const newestSigned = signed[0];
  const excluded = new Set(
    signed
      .filter(
        ({ build, status }) =>
          blocked.has(build) || status === 'retired-after-sign'
      )
      .map(({ source }) => source)
  );
  for (const candidate of candidates)
    assert.ok(
      Number.isSafeInteger(candidate.position) && candidate.position >= 0,
      'Unknown main position'
    );
  const ordered = [...candidates].sort((a, b) => a.position - b.position);
  assert.equal(
    new Set(ordered.map(({ position }) => position)).size,
    ordered.length,
    'Duplicate main position'
  );
  const candidate = ordered.find(
    ({ source, checkedSource, committed, green, advances, ancestors }) => {
      assert.match(source, SHA);
      return (
        Number.isSafeInteger(committed) &&
        committed <= now &&
        committed >= now - 7 * DAY &&
        green === true &&
        checkedSource === source &&
        !excluded.has(source) &&
        (published.has(source) ||
          source === lastOffered?.source ||
          (advances === true &&
            !excluded.has(source) &&
            (!newestSigned ||
              (source === newestSigned.source && isReplaceable(newestSigned)) ||
              (source !== newestSigned.source &&
                ancestors?.includes(newestSigned.source)))))
      );
    }
  );
  if (!candidate)
    return skip(
      expired
        ? 'signed-artifact-expired'
        : newestSigned && blocked.has(newestSigned.build)
          ? 'withdrawn-source-needs-successor'
          : 'no-green-source'
    );
  if (
    published.has(candidate.source) ||
    candidate.source === lastOffered?.source
  )
    return skip('unchanged');
  const high = Math.max(
    minimum,
    Number(latest?.build ?? 0),
    ...ledger.withdrawn.map(Number)
  );
  const next = Math.max(Number(day + '01'), high + 1);
  const build = String(next);
  if (!build.startsWith(day) || next > Number(day + '99'))
    return skip('numbers-exhausted');
  const signedToday = today.filter(
    ({ status }) => status === 'signed' || status === 'retired-after-sign'
  ).length;
  if (
    signedToday > 1 ||
    (signedToday === 1 &&
      !additionalSigningAllowed(
        additionalSigning,
        { source: candidate.source, build },
        now
      ))
  )
    return skip('second-signing-decision-required');
  return {
    action: 'build',
    source: candidate.source,
    build,
    version: versionOf({ build }),
    revision: ledger.revision,
    expiredBuild: expired ? latest.build : null,
  };
}
