import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { importReport } from '../src/mind/import-report';
import { telling } from '../src/mind/telling-topics';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

test('a word that stands in more than half of the texts is no topic, in any language', () => {
  const talk = (about: string) => `yeah, like, i think something about the ${about}. yeah, like, think.`;
  const talks = ['harbour', 'bakery', 'orchard', 'railway', 'museum'].map(talk);
  expect(telling(['like', 'think', 'something', 'yeah', 'harbour'], talks[0]!, talks)).toEqual(['harbour']);
  expect(telling(['like', 'yeah'], talks[1]!, talks)).toEqual([]);
  const viet = ['bến cảng', 'lò bánh', 'vườn cây', 'nhà ga', 'bảo tàng'].map((about) => `kiểu như là ${about} đúng rồi, kiểu như thế, ${about}`);
  expect(telling(['kiểu như', 'đúng rồi', 'bến cảng'], viet[0]!, viet)).toEqual(['bến cảng']);
  // Only a whole word counts: "like" does not stand in "likely".
  expect(telling(['like'], 'like', ['like', 'likely', 'likely', 'likely', 'likely'])).toEqual(['like']);
});

test('two common words that only meet are no phrase, and two that belong together are', () => {
  const others = [1, 2, 3, 4, 5].map((n) => `think ${n} like ${n} nhà ${n} máy`);
  expect(telling(['think like'], 'think like. think so. think. like it. like that.', others)).toEqual([]);
  expect(telling(['nhà máy'], 'nhà máy mới. nhà máy cũ. máy hỏng.', others)).toEqual(['nhà máy']);
});

test('a few texts say nothing about which words are common, so their topics stay', () => {
  expect(telling(['like', 'yeah'], 'like yeah', ['like yeah', 'like yeah', 'like yeah', 'like yeah'])).toEqual(['like', 'yeah']);
});

test('the page of a source shows only telling topics, and the records and the tables keep theirs', async () => {
  const [data, files] = [temporaryHome(), temporaryHome()];
  const app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanup.push(data.cleanup, files.cleanup, app.close);
  const root = join(realpathSync(files.home), 'Talks');
  mkdirSync(root);
  const talk = 'Yeah, like, something. Yeah, like, something. ';
  for (const name of ['a', 'b', 'c']) writeFileSync(join(root, `${name}.txt`), talk.repeat(3));
  writeFileSync(join(root, 'd.txt'), `${talk}The lighthouse is closed. The lighthouse opens in May.`);
  writeFileSync(join(root, 'e.txt'), `${talk}The orchard is wide. The orchard has a gate.`);
  await app.mind.sources.connect([root]);
  const { id } = app.mind.sources.list()[0]!;
  const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
  const shown = () => Object.fromEntries(importReport(app.store, app.mind.sources, id).latest.map(({ path, topics }) => [path, topics]));
  await scan();
  expect(shown()).toEqual({ 'a.txt': '', 'b.txt': '', 'c.txt': '', 'd.txt': 'lighthouse', 'e.txt': 'orchard' });
  const stored = app.db.query("SELECT json_extract(r.data, '$.topics') AS topics FROM mind_files f JOIN records r ON r.id = f.record_id WHERE f.path = 'd.txt'").get() as { topics: string };
  expect(stored.topics).toContain('lighthouse');
  expect(stored.topics.toLowerCase()).toContain('something');
  for (const name of ['x', 'y']) writeFileSync(join(root, `${name}.csv`), 'Harbour fee,Berth\n1,2\n');
  await scan();
  expect(shown()).toMatchObject({ 'x.csv': 'Harbour fee, Berth', 'y.csv': 'Harbour fee, Berth' });
});
