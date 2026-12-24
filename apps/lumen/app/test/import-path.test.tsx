import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { importOutcome } from '../src/mind/import-outcome';
import { type ImportReport, importReport } from '../src/mind/import-report';
import { importRuns } from '../src/mind/import-runs';
import { dispatch } from '../src/server/router';
import { goneThrough, importPath, momentOf, tookOf } from '../src/ui/lib/import-path';
import { readingWork } from '../src/work/sources';
import { memoryKeychain, temporaryHome } from './helpers';

const data = temporaryHome();
const files = temporaryHome();
const root = realpathSync(files.home);
let app: ReturnType<typeof openApp>;
let id = '';
const put = (path: string, text: string) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); };
const look = () => importReport(app.store, app.mind.sources, id);
const steps = (report: ImportReport, moment = momentOf(report, true, false), again = 0) => importPath({ report, moment, again, jobs: readingWork(app.mind).jobs(),
  ...(moment === 'over' && { outcome: importOutcome(app.store, app.mind.sources, app.mind.review, id) }) });
const brief = (list: ReturnType<typeof steps>) => list.map(({ id: step, sign, n }) => `${step} ${sign} ${n ?? '-'}`);

beforeAll(async () => {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  put('Mill/a.md', 'The mill grinds at dawn.');
  put('Mill/b.md', 'The miller sleeps at noon.');
  put('Mill/c.mp4', 'x');
  put('Mill/d.md', 'Flour leaves by boat.');
  await dispatch(app.routes, new Request('http://localhost/api/mind/sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: [join(root, 'Mill')] }) }));
  id = app.mind.sources.list().find(({ name }) => name === 'Mill')!.id;
});
afterAll(() => { app.close(); data.cleanup(); files.cleanup(); });

test('every step has its number and state from the moment the folder is added until it is read', async () => {
  expect(momentOf(look(), true, false)).toBe('soon');
  expect(brief(steps(look()))).toEqual(['in waiting -', 'read waiting -', 'found waiting -', 'linked waiting -', 'ask waiting -']);

  const seen: string[][] = [];
  await app.mind.sources.scan(new AbortController().signal, () => {
    const report = look();
    expect(momentOf(report, true, false)).toBe('reading');
    seen.push(brief(steps(report)));
    // The circle in the sidebar says the same.
    const [job] = readingWork(app.mind).jobs();
    expect([job!.done, job!.total]).toEqual([goneThrough(report.files), goneThrough(report.files) + report.files.waiting!]);
  });
  expect(seen).toEqual([
    ['in done 4', 'read working 0', 'found working 0', 'linked waiting -', 'ask waiting -'],
    ['in done 4', 'read working 1', 'found working 1', 'linked waiting -', 'ask waiting -'],
    ['in done 4', 'read working 2', 'found working 2', 'linked waiting -', 'ask waiting -'],
    // The picture was passed over: it is not read and made no record.
    ['in done 4', 'read working 2', 'found working 2', 'linked waiting -', 'ask waiting -'],
  ]);

  const report = look();
  expect(momentOf(report, true, true)).toBe('linking');
  expect(brief(steps(report, 'linking'))).toEqual(['in done 4', 'read done 3', 'found done 3', 'linked working -', 'ask waiting -']);
  expect(momentOf(report, true, false)).toBe('over');
  expect(brief(steps(report))).toEqual(['in done 4', 'read done 3', 'found done 3', 'linked idle 0', 'ask done 3']);
  expect(steps(report)[1]!.open).toBe(1);
  // Suggestions wait for a look. That is no fault, so the sign is no alarm.
  const outcome = importOutcome(app.store, app.mind.sources, app.mind.review, id);
  const suggested = (now: ImportReport) => importPath({ report: now, moment: 'over', again: 0, jobs: [], outcome: { ...outcome, open: { ...outcome.open, connect: 25 } } })[3]!;
  expect(suggested(report)).toMatchObject({ id: 'linked', sign: 'idle', n: 0, open: 25 });
  expect(suggested({ ...report, connected: { links: 4, records: 3 } })).toMatchObject({ sign: 'done', n: 4, open: 25 });
  // A file that can be read once a person does something asks for that person.
  expect(steps(report, 'over', 1)[1]!.sign).toBe('attention');
});

test('stopped on the way, it says so and keeps its numbers', async () => {
  put('Mill/e.md', 'The wheel was mended.');
  put('Mill/f.md', 'The wheel turns again.');
  await app.mind.sources.scan(new AbortController().signal, (_, done) => { if (done === 0) app.mind.sources.pause(id, true); });
  const report = look();
  expect(report.files.waiting).toBeGreaterThan(0);
  expect(momentOf(report, true, false)).toBe('stopped');
  expect(brief(steps(report))).toEqual(['in done 6', `read paused ${report.files.done}`, `found paused ${report.records}`, 'linked waiting -', 'ask waiting -']);
  app.mind.sources.pause(id, false);
  // Paused as a whole is the same for a person who looks at the page.
  expect(momentOf(look(), false, false)).toBe('stopped');
  await app.mind.sources.scan(new AbortController().signal, () => {});
  expect(momentOf(look(), true, false)).toBe('over');
});

test('the time is said only for a first reading that went through in one go', () => {
  expect(tookOf(1_000, { runs: [{ at: 16_000 }], more: false })).toBe(15_000);
  expect(tookOf(1_000, { runs: [{ at: 1_100 }], more: false })).toBe(1_000);
  expect(tookOf(1_000, undefined)).toBeNull();
  // It was stopped and went on, or something new was read later.
  expect(tookOf(1_000, importRuns(app.store, app.mind.sources, id))).toBeNull();
});
