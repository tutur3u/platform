// Signs the current offer of a store once more, so that it goes on for another
// day. It never chooses a build: only the one that a person has offered with
// make.mjs is repeated, and nothing but the times changes. Usage:
//   node again.mjs APP STORE RULE.json SIGNER KEY
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { factsOf, makeOffer, offerAgain, signWith } from './offer.mjs';
import { alone, offerNow, verifyStore } from './pack.mjs';

const [app, store, ruleFile, signer, key] = process.argv.slice(2);
if (!key) throw new Error('Usage: see the head of this file');
await alone(store);
const rule = JSON.parse(await readFile(ruleFile, 'utf8'));
const now = Date.now();
const record = offerAgain(
  await readFile(join(store, 'offer')),
  await factsOf(app, rule),
  rule,
  now
);
await verifyStore(store, record.list);
await offerNow(
  store,
  await makeOffer(record, signWith(signer, key, app), rule, now)
);
console.log(`Build ${record.build} offered again`);
