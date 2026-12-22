import { expect, test } from 'bun:test';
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


test('extracts a normal workbook before presenting rows for review', async () => {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Research');
  sheet.addRows([['Phase', 'Due'], ['Verify', 'Today']]);
  const file = await workbook.xlsx.writeBuffer();
  const { text } = await extractDocument(Buffer.from(file), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  expect(text).toContain('Phase');
  expect(text).toContain('Verify');
});
