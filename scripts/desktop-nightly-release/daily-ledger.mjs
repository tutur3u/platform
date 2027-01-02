import assert from 'node:assert/strict';
import {
  additionalSigningAllowed,
  CHECKS_PER_DAY,
  dailySlot,
  vietnamDay,
} from './daily-slot.mjs';

export const CHECK_MINUTES_UTC = [71, 251, 431, 611, 791];

const digest = /^[a-f0-9]{64}$/u;

// Reserve a check before its first GitHub API request. A duplicate or failed
// CAS leaves the request budget untouched.
export async function reserveCheck(store, { id, scheduledAt }, now) {
  assert.match(id, /^[1-9]\d*$/u);
  assert.ok(
    Number.isSafeInteger(scheduledAt) && scheduledAt > 0 && scheduledAt <= now
  );
  const day = vietnamDay(now);
  if (
    scheduledAt % 60_000 !== 0 ||
    !CHECK_MINUTES_UTC.includes(Math.floor(scheduledAt / 60_000) % 1440)
  )
    return false;
  const minute = Math.floor(now / 60_000);
  const midnightMinute = minute - (minute % 1440);
  const due = CHECK_MINUTES_UTC.filter(
    (offset) => midnightMinute + offset <= minute
  ).at(-1);
  if (
    vietnamDay(scheduledAt) !== day ||
    due === undefined ||
    (midnightMinute + due) * 60_000 !== scheduledAt
  ) {
    await recordCheckOutcome(store, {
      id,
      at: scheduledAt,
      kind: 'missed',
      reason: 'slot-ended',
    });
    return false;
  }
  const ledger = await store.read();
  assert.equal(ledger.complete, true, 'Incomplete Nightly ledger');
  const checks = (ledger.checks ?? []).filter((check) => check.day === day);
  if (
    checks.length >= CHECKS_PER_DAY ||
    checks.some((check) => check.id === id || check.scheduledAt === scheduledAt)
  )
    return false;
  return store.replace(ledger.revision, {
    ...ledger,
    checks: [...checks, { id, scheduledAt, day }],
  });
}

export async function reserveNightly({ read, replace, evidence }, now) {
  const ledger = await read();
  const decision = dailySlot({ ...evidence, ledger, now });
  if (decision.action !== 'build') return decision;
  const attempt = {
    source: decision.source,
    build: decision.build,
    status: 'reserved',
    day: vietnamDay(now),
  };
  const saved = await replace(ledger.revision, {
    ...ledger,
    attempts: [attempt, ...ledger.attempts],
  });
  return saved ? decision : { action: 'skip', reason: 'reservation-conflict' };
}

/** A reservation crosses the signing fence before the first signature is made. */
export async function recordSigning(
  { read, replace, readAdditionalSigning },
  request,
  next,
  now = Date.now()
) {
  const ledger = await read();
  assert.equal(ledger.complete, true, 'Incomplete Nightly ledger');
  const current = ledger.attempts.find(({ build }) => build === request.build);
  assert.ok(
    current && current.source === request.source,
    'Unknown reservation'
  );
  const allowed = {
    reserved: ['signing', 'failed-before-sign'],
    signing: ['signed'],
  };
  assert.ok(
    allowed[current.status]?.includes(next.status),
    'Invalid signing transition'
  );
  if (next.status === 'signing') {
    assert.ok(
      !ledger.attempts.some(
        (attempt) =>
          attempt !== current &&
          ['reserved', 'signing'].includes(attempt.status)
      ),
      'Another signing reservation is open'
    );
    const signedToday = ledger.attempts.filter(
      (attempt) =>
        attempt.day === current.day &&
        ['signed', 'retired-after-sign'].includes(attempt.status)
    ).length;
    assert.equal(current.day, vietnamDay(now), 'Nightly signing day ended');
    if (signedToday) {
      assert.equal(signedToday, 1, 'Daily signing limit exceeded');
      assert.ok(
        additionalSigningAllowed(
          await readAdditionalSigning?.(request),
          request,
          now
        ),
        'Separate second-signing decision required'
      );
    }
    assert.match(String(next.run), /^[1-9]\d*$/u);
    const published = new Set(ledger.offers.map(({ source }) => source));
    const withdrawn = new Set(ledger.withdrawn);
    assert.ok(
      !ledger.attempts.some(
        (attempt) =>
          attempt.status === 'signed' &&
          ((attempt.source === current.source &&
            (withdrawn.has(attempt.build) ||
              !(attempt.artifact?.expires <= now))) ||
            (attempt.day === current.day &&
              !withdrawn.has(attempt.build) &&
              (published.has(attempt.source) ||
                !(attempt.artifact?.expires <= now))))
      ),
      'Day or source already signed'
    );
  }
  if (next.status === 'signed') {
    assert.ok(
      Number.isSafeInteger(next.artifact?.created) &&
        Number.isSafeInteger(next.artifact.expires) &&
        next.artifact.created <= now &&
        next.artifact.expires > next.artifact.created &&
        next.artifact.expires - next.artifact.created <= 86_400_000,
      'Invalid signed artifact lifetime'
    );
    for (const field of ['zipSha256', 'cipherSha256', 'dmgSha256'])
      assert.match(next.artifact[field], digest);
    assert.match(String(next.artifact.id), /^[1-9]\d*$/u);
    assert.equal(
      String(next.artifact.run),
      current.run,
      'Artifact is from another signing run'
    );
  }
  const updated = {
    ...current,
    status: next.status,
    ...(next.status === 'signed' && { artifact: next.artifact }),
    ...(next.status === 'signing' && { run: String(next.run) }),
  };
  assert.equal(
    await replace(ledger.revision, {
      ...ledger,
      attempts: ledger.attempts.map((attempt) =>
        attempt === current ? updated : attempt
      ),
    }),
    true,
    'Signing reservation changed'
  );
  return updated;
}

/** Only an independently reviewed, terminal run can clear an uncertain signer. */
export async function reconcileSigning(store, request, readProof, now) {
  const ledger = await store.read();
  const attempt = ledger.attempts.find(({ build }) => build === request.build);
  assert.equal(ledger.complete, true, 'Incomplete Nightly ledger');
  assert.equal(attempt?.status, 'signing', 'No uncertain signer');
  assert.equal(attempt.source, request.source);
  const proof = await readProof(attempt);
  assert.ok(
    proof?.reviewed === true &&
      /^[a-zA-Z0-9_-]+$/u.test(proof.reviewer ?? '') &&
      /^[a-zA-Z0-9_-]+$/u.test(proof.author ?? '') &&
      proof.reviewer.toLowerCase() !== proof.author.toLowerCase() &&
      proof.repository === 'tutur3u/platform' &&
      proof.workflow === 'desktop-preview-release.yaml' &&
      proof.branch === 'main' &&
      proof.attempt === 1 &&
      String(proof.run) === attempt.run &&
      proof.source === request.source &&
      proof.build === request.build &&
      proof.status === 'completed',
    'Unconfirmed signing result'
  );
  if (proof.artifact) {
    assert.equal(
      String(proof.artifact.run),
      String(proof.run),
      'Artifact is from another run'
    );
    return recordSigning(
      store,
      request,
      { status: 'signed', artifact: proof.artifact },
      now
    );
  }
  assert.equal(
    typeof proof.certificateInvoked,
    'boolean',
    'Unknown certificate use'
  );
  assert.equal(proof.artifactsComplete, true, 'Artifact list is incomplete');
  assert.equal(proof.artifactCount, 0, 'The signing run produced an artifact');
  const updated = {
    ...attempt,
    status: proof.certificateInvoked
      ? 'retired-after-sign'
      : 'failed-before-sign',
    reconciledBy: proof.reviewer,
  };
  assert.equal(
    await store.replace(ledger.revision, {
      ...ledger,
      attempts: ledger.attempts.map((item) =>
        item === attempt ? updated : item
      ),
    }),
    true,
    'Signing reservation changed'
  );
  return updated;
}

export async function recordCheckOutcome(store, outcome) {
  assert.ok(
    ['refused', 'missed'].includes(outcome.kind),
    'Unknown Nightly check outcome'
  );
  assert.match(outcome.id, /^[1-9]\d*$/u);
  assert.match(outcome.reason, /^[a-z][a-z0-9-]{0,63}$/u);
  assert.ok(Number.isSafeInteger(outcome.at) && outcome.at > 0);
  const ledger = await store.read();
  assert.equal(ledger.complete, true, 'Incomplete Nightly ledger');
  const { outcomes = [] } = ledger;
  const existing = outcomes.find(({ id }) => id === outcome.id);
  if (existing) {
    assert.deepEqual(existing, outcome, 'Nightly check outcome differs');
    return true;
  }
  return store.replace(ledger.revision, {
    ...ledger,
    outcomes: [outcome, ...outcomes],
  });
}
