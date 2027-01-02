// Puts a finished build into a store and offers it. The key is read from
// standard input. Usage, on the Mac that signed the app:
//   KEY | node make.mjs APP STORE RULE.json COMMIT MINIMUM_BUILD
// RULE.json is the same one that the app carries.
import { readFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';
import { factsOf, signOffer } from './offer.mjs';
import { clean, offerNow, publish, verifyStore } from './pack.mjs';

const [app, store, ruleFile, source, minimumBuild] = process.argv.slice(2);
if (!minimumBuild) throw new Error('Usage: see the head of this file');
const rule = JSON.parse(await readFile(ruleFile, 'utf8'));
const key = await text(process.stdin);
const facts = await factsOf(app, rule.arch);
const { list, added } = await publish(app, store);
await verifyStore(store, list);
// It was read while it was packed, so it must still be the same app.
if (JSON.stringify(await factsOf(app, rule.arch)) !== JSON.stringify(facts))
  throw new Error('The app changed meanwhile');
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
await offerNow(store, signOffer(record, key, rule, issued));
const removed = await clean(store);
console.log(
  `Build ${facts.build} offered: ${added.pieces} new pieces, ${added.bytes} bytes. ${removed} old pieces removed`
);
