import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Workbook } from 'exceljs';
import { openApp } from '../src/app';
import { AuditStore } from '../src/audit/store';
import { extractDocument } from '../src/data/text-extract';
import { fetchPublicDocument } from '../src/data/url-source';
import type { RetentionPreview, RetentionRow } from '../src/insights/retention-types';
import type { RawDetail, RawInput, Review } from '../src/data/raw-types';
import type { Insights } from '../src/insights/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

test('raw originals survive dedupe, review, reprocessing, version restore and snapshot export', async () => {
  const temporary = temporaryHome();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const call = <T>(path: string, method = 'GET', body?: unknown) =>
    dispatch(app.routes, new Request(`http://lumen.test${path}`, {
      method, headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })) as Promise<T>;
  try {
    const batch = { source: 'text', collectionId: 'default-notes', value: 'Research notes\n\nThe original material.', prepare: true };
    const first = await call<{ input: RawInput }>('/api/data/raw', 'POST', batch);
    const again = await call<{ input: RawInput; duplicate: boolean }>('/api/data/raw', 'POST', batch);
    expect(again).toMatchObject({ input: { id: first.input.id }, duplicate: true });
    const raw = await call<RawDetail>(`/api/data/raw/${first.input.id}`);
    expect(raw.text).toBe(batch.value);
    expect(raw.reviews).toHaveLength(1);
    expect(app.store.listRecords('default-notes').total).toBe(0);
    const record = await call<{ id: string }>(`/api/data/reviews/${raw.reviews[0]!.id}/accept`, 'POST', {});
    await expect(call(`/api/data/reviews/${raw.reviews[0]!.id}/accept`, 'POST', {})).rejects.toMatchObject({ code: 'data_review_conflict' });
    const draft = await call<Review>(`/api/data/raw/${first.input.id}/process`, 'POST', { lensId: 'research' });
    expect(draft).toMatchObject({ recordId: record.id, lens: { id: 'research' } });
    app.store.updateRecord(record.id, { title: 'Edited' });
    await expect(call(`/api/data/reviews/${draft.id}/accept`, 'POST', {})).rejects.toMatchObject({ code: 'data_review_conflict' });
    const report = await call<Insights>('/api/insights');
    expect(report.health).toMatchObject({ raw: 1, records: 1 });
    const snapshot = await call<{ originals: RawDetail[] }>('/api/collections/default-notes/snapshot', 'POST', { at: Date.now() });
    expect(snapshot.originals[0]?.text).toBe(batch.value);
    const archive = await call<Response>('/api/data/research-export');
    const files = await new Bun.Archive(await archive.arrayBuffer()).files();
    expect(await files.get(`raw/${first.input.hash}`)?.text()).toBe(batch.value);
    expect(JSON.parse(await files.get('processed.json')!.text()).collections[0]?.records).toMatchObject([{ title: 'Edited' }]);
    expect(JSON.parse(await files.get('raw-inputs.json')!.text()).inputs[0].originalPath).toBe(`raw/${first.input.hash}`);

    const audit = new AuditStore(app.db, temporary.home);
    expect(audit.verify().valid).toBe(true);
    expect(audit.prune(Date.now() + 5)).toBeGreaterThan(0);
    expect(audit.checkpoint()?.signature).toBeTruthy();
    expect(audit.verify().valid).toBe(true);
    audit.append({ actor: 'user', action: 'test', outcome: 'accepted' });
    expect(audit.verify().valid).toBe(true);
    app.db.run("UPDATE audit_events SET outcome = 'changed'");
    expect(audit.verify().valid).toBe(false);
  } finally {
    app.close();
    temporary.cleanup();
  }
});

test('URL ingestion rejects private origins before a socket is opened', async () => {
  await expect(fetchPublicDocument('http://127.0.0.1/')).rejects.toMatchObject({ code: 'data_url_private' });
  await expect(fetchPublicDocument('file:///example.txt')).rejects.toMatchObject({ code: 'data_url_invalid' });
});

test('keeping everything preserves category preferences and invalidates existing prune plans', async () => {
  const temporary = temporaryHome();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  const call = <T>(path: string, method: string, body: unknown) =>
    dispatch(app.routes, new Request(`http://lumen.test/api/retention${path}`, {
      method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })) as Promise<T>;
  try {
    const plan = await call<RetentionPreview>('/preview', 'POST', { category: 'usage', keep: 30 });
    const forever = await call<RetentionRow[]>('/forever', 'POST', { enabled: true });
    expect(forever.every((row) => row.keep === 'forever' && row.master)).toBe(true);
    await expect(call(`/${plan.token}/confirm`, 'POST', { confirm: true })).rejects.toMatchObject({ code: 'retention_changed' });
    const restored = await call<RetentionRow[]>('/forever', 'POST', { enabled: false });
    expect(restored.find((row) => row.category === 'logs')).toMatchObject({ keep: 90, master: false });
    const old = Date.now() - 40 * 86_400_000;
    app.db.query(`INSERT INTO ai_usage (ts, operation, provider, model, input_tokens, output_tokens, total_tokens, cost_nanos, dataset_id)
      VALUES (?, 'generate', 'openai', 'test', 2, 3, 5, 1000, 'default-notes')`).run(old);
    const preview = await call<RetentionPreview>('/preview', 'POST', { category: 'usage', keep: 30 });
    expect(preview.remove).toBe(1);
    const result = await call<{ removed: number }>(`/${preview.token}/confirm`, 'POST', { confirm: true });
    expect(result.removed).toBe(1);
    await call('/compact', 'POST', {});
    expect(app.db.query('SELECT count(*) AS n FROM ai_usage').get()).toMatchObject({ n: 0 });
    expect(app.db.query('SELECT requests, total_tokens FROM usage_daily').get()).toMatchObject({ requests: 1, total_tokens: 5 });
  } finally {
    app.close();
    temporary.cleanup();
  }
});

describe('clearing old media', () => {
  const setup = () => {
    const temporary = temporaryHome();
    const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
    const call = <T>(path: string, method: string, body: unknown) =>
      dispatch(app.routes, new Request(`http://lumen.test${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })) as Promise<T>;
    return {
      app,
      stored: (input: RawInput) => existsSync(join(temporary.home, 'raw', input.hash)),
      add: async (name: string) => (await call<{ input: RawInput }>('/api/data/raw', 'POST',
        { collectionId: 'default-notes', source: 'file', name, value: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from(name)]).toString('base64') })).input,
      write: (body: string) => app.store.createRecords('default-notes', [{ title: 'Plan', body }])[0]!.id,
      age: () => {
        const old = Date.now() - 40 * 86_400_000;
        app.db.query('UPDATE raw_inputs SET ts = ?').run(old);
        app.db.query('UPDATE raw_blobs SET created_at = ?').run(old);
      },
      preview: () => call<RetentionPreview>('/api/retention/preview', 'POST', { category: 'media', keep: 30 }),
      confirm: (plan: RetentionPreview) => call(`/api/retention/${plan.token}/confirm`, 'POST', { confirm: true }),
      left: () => (app.db.query('SELECT id FROM raw_inputs').all() as { id: string }[]).map((row) => row.id).sort(),
      close: () => { app.close(); temporary.cleanup(); },
    };
  };
  const shows = (input: RawInput) => `Before\n\n\`\`\`file\nname: ${input.title}\nid: ${input.id}\n\`\`\``;

  test('keeps a picture that an entry shows in its text, and its file, and removes one nothing shows', async () => {
    const { stored, add, write, age, preview, confirm, left, close } = setup();
    try {
      const [shown, loose] = [await add('shown.png'), await add('loose.png')];
      expect([shown.kind, loose.kind]).toEqual(['media', 'media']);
      write(shows(shown));
      age();
      const plan = await preview();
      expect(plan.remove).toBe(1);
      await confirm(plan);
      expect(left()).toEqual([shown.id]);
      expect([stored(shown), stored(loose)]).toEqual([true, false]);
    } finally { close(); }
  });

  test('keeps a picture that only an earlier version or a deleted record shows, so both can be brought back', async () => {
    const { app, add, write, age, preview, confirm, left, close } = setup();
    try {
      const [earlier, deleted] = [await add('earlier.png'), await add('deleted.png')];
      app.store.updateRecord(write(shows(earlier)), { title: 'Plan', body: 'Without it' });
      app.store.deleteRecord(write(shows(deleted)));
      age();
      const plan = await preview();
      expect(plan.remove).toBe(0);
      await confirm(plan);
      expect(left()).toEqual([earlier.id, deleted.id].sort());
    } finally { close(); }
  });

  test('finds an id wherever it stands in a text with a file, and an id of another form too', async () => {
    const { app, add, write, age, preview, confirm, left, close } = setup();
    try {
      const names = ['first', 'glued', 'after', 'other', 'capital', 'plain', 'loose'];
      const [first, glued, after, other, capital, plain, loose] = await Promise.all(names.map((name) => add(`${name}.png`))) as [RawInput, RawInput, RawInput, RawInput, RawInput, RawInput, RawInput];
      app.db.query('DELETE FROM raw_extracts').run();
      app.db.query("UPDATE raw_inputs SET id = 'old_form-7' WHERE id = ?").run(other.id);
      // An id that starts inside the end of another one: both stand in the text.
      const inside = `${first.id.slice(-8)}-1111-4111-8111-111111111111`;
      app.db.query('UPDATE raw_inputs SET id = ? WHERE id = ?').run(inside, after.id);
      write(`file ${first.id}${inside.slice(8)} abc${glued.id}def old_form-7 ${capital.id.toUpperCase()}`);
      write(`No such word here, only ${plain.id}`);
      age();
      const plan = await preview();
      expect(plan.remove).toBe(3);
      await confirm(plan);
      expect(left()).toEqual([first.id, glued.id, inside, 'old_form-7'].sort());
      expect([capital, plain, loose].some((input) => left().includes(input.id))).toBe(false);
    } finally { close(); }
  });

  test('keeps an old upload that was just added again, while its text is not saved yet', async () => {
    const { add, stored, age, preview, confirm, left, close } = setup();
    try {
      const [again, loose] = [await add('again.png'), await add('loose.png')];
      age();
      const before = await preview();
      expect(before.remove).toBe(2);
      const reused = await add('again.png');
      expect(reused.id).toBe(again.id);
      expect(reused.ts).toBeLessThan(Date.now() - 39 * 86_400_000);
      await expect(confirm(before)).rejects.toMatchObject({ code: 'retention_changed' });
      const plan = await preview();
      expect(plan.remove).toBe(1);
      await confirm(plan);
      expect(left()).toEqual([again.id]);
      expect([stored(again), stored(loose)]).toEqual([true, false]);
    } finally { close(); }
  });

  test('removes nothing when a picture was put into a text after the preview', async () => {
    const { add, write, age, preview, confirm, left, close } = setup();
    try {
      const picture = await add('late.png');
      age();
      const plan = await preview();
      expect(plan.remove).toBe(1);
      write(shows(picture));
      await expect(confirm(plan)).rejects.toMatchObject({ code: 'retention_changed' });
      expect(left()).toEqual([picture.id]);
    } finally { close(); }
  });
});

test('extracts a normal workbook before presenting rows for review', async () => {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Research');
  sheet.addRows([['Phase', 'Due'], ['Verify', 'Today']]);
  const file = await workbook.xlsx.writeBuffer();
  const { text } = await extractDocument(Buffer.from(file), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  expect(text).toContain('Phase');
  expect(text).toContain('Verify');
});
