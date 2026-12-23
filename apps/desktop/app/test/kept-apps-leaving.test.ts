import assert from 'node:assert/strict';
import test from 'node:test';
import { anna, at, ben, launch, setUp } from './fake-pages.ts';

test('an address that leads to an open app leaves one page of it', async () => {
  const { apps, front, pages } = setUp();
  const home = front();
  apps.navigate(home, launch('/tasks/personal'));
  const tasks = pages[1];
  assert.ok(tasks);
  tasks.moveTo(at('/personal'));
  apps.arrived(tasks, true);
  await tasks.draw();
  assert.equal(front(), tasks);
  assert.equal(home.closed, true);
  assert.equal(apps.size, 1);
});

test('going back shows the app used before, while the sign-in holds', async () => {
  const { apps, front, click } = setUp();
  const home = front();
  assert.equal(apps.back(), false);
  await click(launch('/drive/personal'));
  assert.equal(apps.back(), true);
  assert.equal(front(), home);
  apps.identityUnknown();
  assert.equal(apps.back(), false);
});

test('a page in the background can be dropped, the front one cannot', async () => {
  const { apps, front, pages } = setUp();
  const home = front();
  apps.navigate(home, launch('/drive/personal'));
  const drive = pages[1];
  assert.ok(drive && apps.isWanted(drive));
  apps.drop(home);
  assert.equal(home.closed, false);
  apps.drop(drive);
  assert.equal(drive.closed, true);
  assert.equal(apps.isWanted(drive), false);
  await drive.draw();
  assert.equal(front(), home);
});

test('a page is known to stay open only for a switch that keeps it', () => {
  const { apps, front } = setUp(at('/drive/personal'));
  const drive = front();
  assert.equal(apps.staysOpen(drive, launch('/finance/personal')), true);
  assert.equal(apps.staysOpen(drive, at('/drive/personal/x')), false);
  assert.equal(apps.staysOpen(drive, launch('/finance/w2')), false);
  assert.equal(apps.staysOpen(drive, at('/login')), false);
  assert.equal(apps.staysOpen(drive, ''), false);
  drive.moveTo(at('/meet/personal'));
  assert.equal(apps.staysOpen(drive, launch('/finance/personal')), false);
  drive.moveTo(at('/drive/personal'));
  apps.identityUnknown();
  assert.equal(apps.staysOpen(drive, launch('/finance/personal')), false);
});

test('staying on a page while the window closes keeps other unsaved pages', async () => {
  const { apps, front, click } = setUp();
  const home = front();
  await click(launch('/drive/personal'));
  const drive = front();
  await click(launch('/finance/personal'));
  drive.unsaved = true;
  apps.closed(front());
  apps.stayOn(home);
  assert.equal(front(), home);
  assert.equal(drive.closed, false);
  apps.identitySettled(null, anna);
  assert.equal(drive.closed, true);
  assert.equal(home.reloads, 1);
});

test('Meet closes when another app is clicked before it has drawn', async () => {
  for (const [asked, landed] of [
    [launch('/meet/personal'), at('/meet/personal')],
    // Asked for by another address, or still on the way there.
    [launch('/apps'), at('/meet/personal')],
    [launch('/meet/personal'), at('/verify-token')],
  ] as const) {
    const { apps, front, pages } = setUp();
    const home = front();
    apps.navigate(home, asked);
    const meet = pages[1];
    assert.ok(meet);
    meet.moveTo(landed);
    apps.arrived(meet, true);
    assert.equal(meet.closed, false);
    apps.navigate(home, launch('/drive/personal'));
    assert.equal(meet.closed, true, asked);
    await pages[2]?.draw();
    assert.equal(front(), pages[2]);
  }
});

test('a page out of sight closes when it turns into Meet', async () => {
  const { apps, front, click, pages, runTimers } = setUp();
  const home = front();
  await click(launch('/drive/personal'));
  home.moveTo(at('/meet/personal'));
  apps.arrived(home, false);
  assert.equal(home.closed, true);
  apps.hover(front(), launch('/calendar/personal'));
  runTimers();
  const ahead = pages[2];
  assert.ok(ahead);
  ahead.moveTo(at('/meet/personal'));
  apps.arrived(ahead, true);
  assert.equal(ahead.closed, true);
});

test('entering a meeting room keeps the other apps', async () => {
  const { apps, front, click } = setUp(at('/wiki/w1/page'));
  const wiki = front();
  wiki.unsaved = true;
  await click(launch('/meet/personal/meetings'));
  const meet = front();
  assert.notEqual(meet, wiki);
  meet.moveTo(at('/meet/r/abc-defg-hij'));
  apps.arrived(meet, false);
  assert.equal(apps.mustClose(wiki), false);
  assert.equal(wiki.closed, false);
  assert.equal(front(), meet);
});

test('staying on another page lets a call in front go', async () => {
  for (const unsaved of [false, true]) {
    const { apps, front, click, runTimers } = setUp(at('/wiki/w1/page'));
    const wiki = front();
    wiki.unsaved = true;
    await click(launch('/meet/personal/meetings'));
    const meet = front();
    meet.moveTo(at('/meet/r/abc-defg-hij'));
    apps.arrived(meet, false);
    meet.unsaved = unsaved;
    // A new session during the call asks about the page behind it.
    apps.identityUnknown();
    apps.identitySettled({ ...anna, session: '1/aal2' }, anna);
    assert.equal(apps.mustClose(wiki), true);
    apps.stayOn(wiki);
    assert.equal(front(), wiki);
    // With unsaved text it is asked, and closes even without an answer.
    assert.equal(meet.closed, !unsaved);
    assert.equal(apps.mustClose(meet), unsaved);
    runTimers();
    assert.equal(meet.closed, true);
    assert.equal(wiki.closed, false);
  }
});

test('the same click again does not load Meet twice', async () => {
  const { apps, front, pages } = setUp();
  apps.navigate(front(), launch('/meet/personal'));
  assert.ok(apps.navigate(front(), launch('/meet/personal')));
  assert.equal(pages.length, 2);
  await pages[1]?.draw();
  assert.equal(front(), pages[1]);
});

test('leaving Meet from the menu asks first, but never waits for long', async () => {
  const { apps, front, click, pages, runTimers } = setUp();
  await click(launch('/meet/personal'));
  const meet = front();
  meet.unsaved = true;
  apps.open(launch('/personal'));
  assert.equal(front(), pages[0]);
  assert.equal(meet.closed, false);
  assert.equal(apps.mustClose(meet), true);
  runTimers();
  assert.equal(meet.closed, true);

  await click(launch('/meet/personal'));
  const second = front();
  second.unsaved = true;
  apps.open(launch('/personal'));
  apps.stayOn(second);
  runTimers();
  assert.equal(second.closed, false);
  assert.equal(front(), second);
});

test('another workspace asks before an unsaved page closes', async () => {
  for (const leaveTo of [at('/drive/w2'), at('/add-account'), at('/login')]) {
    const { apps, front, click } = setUp(at('/wiki/w1/page'));
    const wiki = front();
    wiki.unsaved = true;
    await click(launch('/drive/w1'));
    const drive = front();
    assert.equal(apps.mustClose(wiki), false);
    // The front page's own question comes first, so nothing closes yet.
    assert.equal(apps.navigate(drive, leaveTo), false);
    assert.equal(apps.mustClose(wiki), false);
    drive.moveTo(leaveTo);
    apps.arrived(drive, true);
    assert.equal(wiki.closed, false, leaveTo);
    assert.equal(apps.mustClose(wiki), true, leaveTo);
    // Not an ordinary kept page until that is answered.
    assert.equal(apps.back(), false);
    assert.equal(apps.navigate(drive, launch('/wiki/w1')), false);
    assert.equal(front(), drive);
    // Staying makes it the page in front, with its text.
    apps.stayOn(wiki);
    assert.equal(front(), wiki);
    assert.equal(apps.mustClose(wiki), false);
    assert.equal(wiki.loads.length, 1);
  }
});

test('a new session of the same person asks, another person does not', async () => {
  for (const [next, closed] of [
    [{ ...anna, session: '1/aal2' }, false],
    [ben, true],
    [null, true],
    [undefined, true],
  ] as const) {
    const { apps, front, click } = setUp();
    const home = front();
    home.unsaved = true;
    await click(launch('/drive/personal'));
    apps.identityUnknown();
    apps.identitySettled(next, anna);
    assert.equal(home.closed, closed);
    if (!closed) assert.equal(apps.mustClose(home), true);
  }
});

test("another person's page is never kept, even if its reload is cut short", async () => {
  const { apps, front, pages } = setUp();
  const home = front();
  apps.identityUnknown();
  apps.identitySettled(ben, anna);
  assert.equal(home.reloads, 1);
  // The old document may still change its own address.
  apps.arrived(home, false);
  apps.identityUnknown();
  apps.identitySettled({ ...ben }, ben);
  assert.equal(apps.staysOpen(home, launch('/drive/personal')), false);
  assert.equal(apps.navigate(home, launch('/drive/personal')), false);
  assert.equal(pages.length, 1);
  apps.arrived(home, true);
  assert.equal(apps.navigate(home, launch('/drive/personal')), true);
});

test('an awaited page is not shown while the sign-in is changing', async () => {
  const { apps, front, pages } = setUp();
  const home = front();
  apps.navigate(home, launch('/drive/personal'));
  const drive = pages[1];
  assert.ok(drive);
  apps.identityUnknown();
  await drive.draw();
  assert.equal(front(), home);
  apps.identitySettled({ ...anna }, anna);
  assert.equal(front(), drive);
  assert.equal(drive.loads.length, 1);
});

test('a page that arrives while the sign-in is changing loads again', async () => {
  const { apps, front, pages } = setUp();
  apps.navigate(front(), launch('/drive/personal'));
  const drive = pages[1];
  assert.ok(drive);
  apps.identityUnknown();
  apps.arrived(drive, true);
  apps.identitySettled({ ...anna }, anna);
  assert.equal(drive.loads.length, 2);
  await drive.draw();
  assert.equal(front(), drive);
});
