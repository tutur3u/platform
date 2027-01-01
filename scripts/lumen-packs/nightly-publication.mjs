import { promotionProof } from '../desktop-nightly-release/delivery-proof.mjs';
import { PUBLICATION_KEY, decodePublication } from './publication-state.mjs';
import { read, storeFixed } from './upload.mjs';

const APP = 'com.tuturuuu.desktop.nightly';
const object = {
  key: PUBLICATION_KEY,
  path: 'publication.json',
  type: 'application/json',
};

async function snapshot(call) {
  const live = await read(call, object.key);
  return {
    condition: live ? { 'if-match': live.etag } : { 'if-none-match': '*' },
    legacy: !live,
    state: live
      ? decodePublication(String(live.bytes), APP)
      : {
          schema: 1,
          latest: null,
          feed: null,
          history: { schema: 1, app: APP, releases: [] },
        },
  };
}

async function write(call, condition, state) {
  const bytes = Buffer.from(JSON.stringify(state));
  decodePublication(String(bytes), APP);
  const response = await call(
    'PUT',
    object.key,
    {
      ...condition,
      'content-type': object.type,
    },
    bytes
  );
  if (response.status !== 200)
    throw new Error(`Uploading ${object.path} failed with ${response.status}`);
  const published = response.headers.get('X-Nightly-Published');
  if (published) {
    if (!state.latest || !state.feed)
      throw new Error('Unexpected publication time');
    state.latest.published = published;
    state.feed.releases[0].updateTo.pub_date = published;
    state.history.releases[0].published = published;
  }
  const expected = JSON.stringify(state);
  decodePublication(expected, APP);
  if (String((await read(call, object.key))?.bytes) !== expected)
    throw new Error('Publication read-back differs from the committed state');
}

async function archiveReceipt(call, state) {
  if (!state.latest || !state.receipt) return;
  const { version, build, published, commit, files } = state.latest;
  const path = `publication-receipts/${version}.json`;
  await storeFixed(call, {
    key: path,
    path,
    type: 'application/json',
    bytes: Buffer.from(
      JSON.stringify({
        schema: 1,
        version,
        build,
        source: commit,
        files,
        published,
        evidence: state.receipt,
      })
    ),
  });
}

// A failed response may still mean the write committed. Reread before another
// attempt and let the conditional write settle concurrent offers or withdrawals.
export async function offerNightly(
  plan,
  call,
  { authorize, candidate, proofs, now = () => new Date() }
) {
  const { state, condition, legacy } = await snapshot(call);
  if (
    legacy &&
    ((await read(call, 'current/latest.json')) ||
      (await read(call, 'current/releases.json')))
  )
    throw new Error(
      'Reconcile the legacy Nightly pointers before the first offer'
    );
  const latest = JSON.parse(String(plan.latest));
  const feed = JSON.parse(String(plan.feed));
  const receipt = promotionProof(candidate, proofs);
  if (
    receipt.version !== plan.version ||
    receipt.version !== latest.version ||
    Number(receipt.build) !== latest.build ||
    receipt.source !== latest.commit ||
    receipt.zipSha256 !== latest.files?.zip?.sha256 ||
    receipt.dmgSha256 !== latest.files?.image?.sha256 ||
    feed.currentRelease !== receipt.version ||
    feed.releases?.[0]?.updateTo?.sha256 !== receipt.zipSha256
  )
    throw new Error('Nightly evidence differs from the offer');
  const previous = state.history.releases.find(
    ({ build }) => build === latest.build
  );
  if (state.blocked?.includes(latest.version) || previous?.withdrawn)
    throw new Error('Nightly was withdrawn');
  if (state.history.releases.some(({ build }) => build > latest.build))
    throw new Error('Nightly was overtaken');
  if (previous) {
    if (
      previous.version !== latest.version ||
      state.latest?.commit !== latest.commit ||
      JSON.stringify(state.latest.files) !== JSON.stringify(latest.files) ||
      JSON.stringify(state.receipt) !== JSON.stringify(receipt)
    )
      throw new Error('Published Nightly differs from the approved files');
    await archiveReceipt(call, state);
    return previous;
  }
  for (const { key, path, bytes } of plan.items)
    if (!(await read(call, key))?.bytes.equals(bytes))
      throw new Error(`${path} must be published first`);
  await archiveReceipt(call, state);
  if (state.pendingReceipt) await archiveReceipt(call, state.pendingReceipt);
  const decision = await authorize({ plan, receipt });
  if (
    decision?.authorized !== true ||
    decision.action !== 'publish' ||
    decision.source !== receipt.source ||
    decision.build !== receipt.build ||
    decision.zipSha256 !== receipt.zipSha256 ||
    decision.dmgSha256 !== receipt.dmgSha256 ||
    decision.cipherSha256 !== receipt.cipherSha256
  )
    throw new Error('Missing exact Nightly publication decision');
  const published = now().toISOString();
  latest.published = published;
  feed.releases[0].updateTo.pub_date = published;
  const entry = {
    version: latest.version,
    build: latest.build,
    source: latest.commit,
    zip: latest.files.zip,
    published,
  };
  const next = {
    ...state,
    latest,
    feed,
    receipt,
    history: {
      ...state.history,
      releases: [entry, ...state.history.releases].slice(0, 50),
    },
  };
  delete next.pendingReceipt;
  await write(call, condition, next);
  await archiveReceipt(call, next);
  return entry;
}

export async function withdrawNightly(version, call) {
  const { state, condition } = await snapshot(call);
  const entry = state.history.releases.find((item) => item.version === version);
  if (!entry) {
    if ((state.blocked ?? []).includes(version)) return true;
    if (!/^1\.1\.\d{8}$/u.test(version))
      throw new Error('Invalid Nightly version');
    if (
      !state.latest &&
      state.history.releases.length === 0 &&
      ((await read(call, 'current/latest.json')) ||
        (await read(call, 'current/releases.json')))
    )
      throw new Error(
        'Reconcile the legacy Nightly pointers before withdrawing'
      );
    state.blocked = [...(state.blocked ?? []), version];
    await write(call, condition, state);
    return true;
  }
  if (entry.withdrawn) return true;
  entry.withdrawn = true;
  if (state.latest?.version === version) {
    state.pendingReceipt = { latest: state.latest, receipt: state.receipt };
    state.latest = null;
    state.feed = null;
    delete state.receipt;
  }
  await write(call, condition, state);
  return true;
}
