import { acceptance, closeOffer, persisted } from './acceptance.mjs';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  assertNoPrompt,
  assertOff,
  connectionOff,
  connectionOn,
  letNetworkBack,
  networkReturned,
  newKeychain,
  PATHS,
  removeKeychain,
  run,
} from '../../../desktop-canary/signed-use/mac.mjs';
import { assertFile } from '../../../desktop-stable/transport.mjs';
import {
  assertStopped,
  forms,
  openNew,
  TARGET,
} from '../../../desktop-stable/made-up.mjs';
import { finishRecovery } from '../../../desktop-stable/proof.mjs';
import { openDragged } from '../../../desktop-stable/by-hand.mjs';
import { approvedInputs, image } from './approval.mjs';
import { inspect } from './inspect.mjs';
import { dragFrom } from './install.mjs';

approvedInputs();
assert.equal(process.arch, 'x64');
assert.equal(process.env.RUNNER_ARCH, 'X64');
assert.equal(TARGET.app, '/Applications/Tuturuuu.app');
const temp = process.env.RUNNER_TEMP;
const file = join(temp, image);
await assertFile(file, process.env.IMAGE_SHA256);
run('xcrun', 'stapler', 'validate', file);
run(
  'spctl',
  '--assess',
  '--type',
  'open',
  '--context',
  'context:primary-signature',
  file
);
assertFresh(TARGET);
const title = 'Intel offline form ' + process.env.GITHUB_RUN_ID;
try {
  newKeychain();
  await dragFrom(temp);
  run('spctl', '--assess', '--type', 'execute', TARGET.app);
  assert.match(process.env.SIGNED_ENGINE, /^[a-f0-9]{64}$/u);
  await inspect(TARGET.app, true, process.env.SIGNED_ENGINE);
  const first = await openDragged();
  await first.firstPage();
  const saved = await acceptance(first);
  closeOffer(first);
  await first.quit();
  await assertStopped('The first session did not end');
  const reopened = await openNew();
  closeOffer(reopened);
  await reopened.home();
  await persisted(reopened, saved);
  assertNoPrompt();
  closeOffer(reopened);
  await reopened.quit();
  await assertStopped('The chat session did not end');
  const recovery = await connectionOff();
  try {
    const second = await openNew();
    closeOffer(second);
    await second.home();
    closeOffer(second);
    await forms(second);
    assert(second.hands('press', '^New form$'));
    assert(second.hands('click', '^Form title$'));
    assert(second.hands('front'));
    run(PATHS.hands, 'type', title);
    assert(second.shows('^' + title + '$'));
    await sleep(3000);
    assert(second.shows('^Saved on this Mac$'));
    closeOffer(second);
    await second.quit();
    await assertStopped('Offline session is still running');
    const third = await openNew();
    closeOffer(third);
    await third.home();
    closeOffer(third);
    await forms(third);
    assert(third.shows('^' + title + '$'), 'The offline form was lost');
    assertNoPrompt();
    await assertOff();
    closeOffer(third);
    await third.quit();
    await assertStopped('The app did not close');
  } finally {
    letNetworkBack();
    assert(await finishRecovery(recovery));
    assert(await networkReturned());
  }
  await assertFile(file, process.env.IMAGE_SHA256);
  rmSync(TARGET.app, { recursive: true });
  assert(!existsSync(TARGET.app));
  console.log(
    'Signed Intel DMG accepted, installed, saved offline, reopened and removed',
    process.env.IMAGE_SHA256
  );
  console.log('Sign-in and unavailable Keychain UX were not tested');
} finally {
  if (existsSync(PATHS.services)) await connectionOn();
  removeKeychain();
}
