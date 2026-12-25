import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { MAIL_NOTES } from '../src/data/mail-notes';
import { fileTopics, foundIn } from '../src/mind/file-topics';
import { topics } from '../src/mind/terms';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const nobody = new Set<string>();

test('a table is about its columns and sheets, not about what stands in the cells', () => {
  const csv = `order_id,Delivery date,Oven type,Column 4\n${'SO-1,2026-01-01,Mixer,Mixer\n'.repeat(30)}`;
  expect(fileTopics(csv, 'Sales/orders.csv', nobody)).toEqual(['order id', 'Delivery date', 'Oven type']);
  expect(fileTopics('Stock\nProduct\tPieces\nLamp\t4\nLamp\t5\nSheet2\nCity\tDriver\nHuế\tLamp', 'stock.xlsx', nobody)).toEqual(['Stock', 'Product', 'Pieces', 'City', 'Driver']);
  expect(fileTopics('1,2\n3,4', 'numbers.csv', nobody)).toEqual([]);
  // Lumen's own line about what was left out hides no sheet, and is no topic.
  expect(fileTopics('Not read: the columns after the first 100 in "Costs"\n\nCosts\nHarbour\tCrew\nEast\t4\nStock\nLamps\tRopes\n1\t2', 'costs.xlsx', nobody)).toEqual(['Costs', 'Stock', 'Harbour', 'Crew', 'Lamps']);
});

test('an email is about what it says, not about its addresses, its people or its signature', () => {
  const mail = 'From: Mira Oak <mira@example.com>\nTo: Kitchen <kitchen@example.com>\nSubject: The cold room\n\nThe cold room is warm. Mira, please look at the cold room.\nmira@example.com\nMira\n-- \nNorthwind office\nNorthwind office';
  const found = fileTopics(mail, 'mail/1.eml', nobody).join(' ').toLowerCase();
  expect(found).toContain('cold room');
  expect(found).not.toMatch(/mira|example|northwind/);
  // And not about the words that Lumen adds to it.
  const added = `From: (not given)\nNote: ${Object.values(MAIL_NOTES).join(' ')}\nSubject: Harvest\nAttachments: plan.pdf (not read), list.pdf (not read)\n\nThe harvest. [Picture: Harvest] [Picture: Harvest]`;
  expect(fileTopics(added, 'mail/2.eml', nobody)).toEqual(['Harvest']);
});

test('a person in the contacts is no topic, and a word that only holds the name is', () => {
  const text = 'Rowan plans the harvest. Rowan checks the harvest. The rowanberry harvest: rowanberry jam.';
  expect(fileTopics(text, 'plan.txt', nobody)).toContain('Rowan');
  expect(fileTopics(text, 'plan.txt', new Set(['rowan']))).not.toContain('Rowan');
  expect(fileTopics(text, 'plan.txt', new Set(['rowan'])).join(' ')).toContain('rowanberry');
});

test('topics found in the earlier way are still known as found, and typed ones are not', () => {
  const csv = `city,product\n${'Huế,Mixer\n'.repeat(5)}`;
  expect(foundIn(topics(csv).join(', '), csv, 'a.csv', nobody)).toBe(true);
  expect(foundIn('city, product', csv, 'a.csv', nobody)).toBe(true);
  expect(foundIn('my own', csv, 'a.csv', nobody)).toBe(false);
});

test('a file read before keeps its topics until its text changes', async () => {
  const [{ home, cleanup: remove }, spare] = [temporaryHome(), temporaryHome()];
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanup.push(remove, spare.cleanup, app.close);
  app.store.createRecords('default-contacts', [{ name: 'Rowan Hill' }]);
  const root = join(realpathSync(spare.home), 'Folder'), path = join(root, 'plan.txt');
  mkdirSync(root);
  const write = (text: string, at: number) => { writeFileSync(path, text); utimesSync(path, at, at); };
  const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
  const text = 'Rowan plans the harvest. Rowan checks the harvest.';
  write(text, 1_700_000_000);
  await app.mind.sources.connect([root]); await scan();
  const { id } = app.db.query('SELECT record_id AS id FROM mind_files').get() as { id: string };
  const now = () => app.store.getRecord(id);
  expect(now().data.topics).toBe('harvest');
  // As the version before wrote it.
  const before = topics(text).join(', ');
  expect(before).toContain('Rowan');
  app.db.query("UPDATE records SET data = json_set(data, '$.topics', ?) WHERE id = ?").run(before, id);
  write(text, 1_700_000_100); await scan();
  expect(now().data.topics).toBe(before);
  write(`${text} Rowan sells the harvest.`, 1_700_000_200); await scan();
  expect(now().data.topics).toBe('harvest');
});
