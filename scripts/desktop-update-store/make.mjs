// Puts a finished build into a store and offers it. Usage, on the Mac
// that signed the app, with the built signer.swift as SIGNER:
//   node make.mjs APP STORE RULE.json SIGNER KEY COMMIT MINIMUM_BUILD
// RULE.json is the same one that the app carries. KEY is the number of the key.
// A person runs this, and again.mjs then only repeats what it has offered. To
// take an offer back, run it for the app that came before.
import { readFile } from 'node:fs/promises';
import { factsOf, makeOffer, signWith } from './offer.mjs';
import { alone, makeRoom, offerNow, publish, verifyStore } from './pack.mjs';

const [app, store, ruleFile, signer, key, source, minimumBuild] =
  process.argv.slice(2);
if (!minimumBuild) throw new Error('Usage: see the head of this file');
await alone(store);
const rule = JSON.parse(await readFile(ruleFile, 'utf8'));
const facts = await factsOf(app, rule);
const { list, added } = await publish(app, store);
await verifyStore(store, list);
// It was read while it was packed, so it must still be the same app.
if (JSON.stringify(await factsOf(app, rule)) !== JSON.stringify(facts))
  throw new Error('The app changed meanwhile');
if (facts.app !== rule.app) throw new Error('This is another app');
const { removed, bytes } = await makeRoom(store);
const issued = Date.now();
const record = {
  schema: 1,
  channel: rule.channel,
  app: facts.app,
  target: `darwin-${rule.arch}`,
  ...{ source, build: facts.build, minimumBuild },
  ...{ issued, expires: issued + rule.longestMs },
  ...{ cdHash: facts.cdHash, seal: facts.seal, list },
};
await offerNow(
  store,
  await makeOffer(record, signWith(signer, key, app), rule, issued)
);
console.log(
  `Build ${facts.build} offered: ${added.pieces} new pieces, ${added.bytes} bytes. ${removed} old pieces removed, ${bytes} bytes in all`
);
