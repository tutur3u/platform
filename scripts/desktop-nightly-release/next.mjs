// Usage: next.mjs
// Prints the commit and the number of the next daily Nightly, or why there is
// none now. It only saves a start that the signer would refuse: the signer
// trusts nothing of this and proves everything itself.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  canaryOffers,
  githubReader,
  wasLiveFor,
} from '../desktop-line/canary.mjs';
import { ACTOR, WORKFLOW } from './contract.mjs';
import { vietnamDay } from './daily-slot.mjs';
import { offersIn, readOffers } from './offers.mjs';
import { assertStanding, IN_CANARY, TRIES_A_DAY } from './standing.mjs';

const TITLE = /^nightly-sign (\d{8}) ([a-f0-9]{40})$/u;
const wait = (reason) => ({ wait: reason });

export async function nextNightly({ rule, stop, offers, read, now }) {
  if (stop !== false) return wait('stopped');
  try {
    assertStanding(rule, now);
  } catch {
    return wait('the rule is off or has ended');
  }
  if (!offers) return wait('unknown which Nightlies were offered');
  const before = offers.releases.find(({ withdrawn }) => !withdrawn);
  if (!before) return wait('the next one goes by hand');
  const { workflow_runs: listed } = await read(
    `actions/workflows/${WORKFLOW}/runs?branch=main&event=workflow_dispatch&per_page=100`
  );
  if (listed.some(({ status }) => status !== 'completed'))
    return wait('a run is not finished');
  const runs = listed
    .filter(({ actor }) => actor?.login === ACTOR)
    .flatMap(({ display_title: title, conclusion }) => {
      const [, number, source] = TITLE.exec(title) ?? [];
      return number ? [{ number: Number(number), source, conclusion }] : [];
    });
  const day = vietnamDay(now);
  const today = runs.filter(({ number }) => String(number).startsWith(day));
  if (today.some(({ conclusion }) => conclusion === 'success'))
    return wait('signed today');
  if (today.length >= TRIES_A_DAY) return wait('too many tries today');
  const bad = new Set([
    ...offers.releases.filter((it) => it.withdrawn).map((it) => it.source),
    ...runs
      .filter(({ number }) => offers.blocked.includes(number))
      .map(({ source }) => source),
  ]);
  let source;
  for await (const offer of canaryOffers(read)) {
    if (bad.has(offer.commit) || !wasLiveFor(offer, IN_CANARY, now)) continue;
    source = offer.commit;
    break;
  }
  if (!source) return wait('no Canary was out for long enough');
  if (source === before.source) return wait('nothing is new');
  const { status } = await read(`compare/${before.source}...${source}`);
  if (status !== 'ahead') return wait('Canary is older than Nightly');
  const used = [
    ...runs.map(({ number }) => number),
    ...offers.releases.map(({ build }) => build),
    ...offers.blocked,
  ];
  const build = String(Math.max(Number(`${day}00`), ...used) + 1);
  if (!build.startsWith(day)) return wait('no number is left today');
  return { source, build };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const file = (name) => readFileSync(join(import.meta.dirname, name), 'utf8');
  const token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' });
  const text = await readOffers();
  const next = await nextNightly({
    rule: file('standing.json'),
    stop: JSON.parse(file('stop.json')).stop,
    offers: text === null ? null : offersIn(text),
    read: githubReader(token.trim()),
    now: Date.now(),
  });
  console.log(JSON.stringify(next));
}
