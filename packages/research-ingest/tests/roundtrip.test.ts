import { expect, test } from 'vitest';
import { validateSourcePages } from '@tuturuuu/research-core';
import { generateDataset } from '@tuturuuu/research-generator';
import {
  flattenIngested,
  IngestRun,
  summarizeIngest,
  type IngestedFile,
} from '../src';
import {
  artifact,
  normalize,
  oracleRouter,
  recognizer,
  setup,
} from './helpers';

test('every generated file is stored and every fact stays recoverable from reader output', async () => {
  const { files, truth } = await generateDataset({
    size: 30,
    seed: 'roundtrip',
  });
  const env = await setup();
  const router = oracleRouter(truth);
  const run = new IngestRun({
    ...env,
    recognizer: await recognizer(env, router),
  });
  const results: IngestedFile[] = [];
  for (const file of files)
    results.push(
      await run.ingest({
        projectId: 'p',
        name: file.path,
        bytes: file.bytes,
        split: file.split,
      })
    );

  const all = flattenIngested(results);
  const byPath = new Map(all.map((entry) => [entry.path, entry]));
  // Nothing dropped: every generated file and every attachment or member is stored.
  for (const document of truth.documents) {
    const ingested = byPath.get(document.path);
    expect(ingested, document.path).toBeDefined();
    expect(ingested?.documentId, document.path).toBeDefined();
    expect(ingested?.sha256, document.path).toBe(document.sha256);
  }
  const summary = summarizeIngest(results);
  expect(summary.rejected).toBe(0);
  expect(summary.unreadable).toBe(0);
  expect(summary['needs-model']).toBe(0);

  const stored = await env.store.list('documents', 'p', { limit: 100 });
  expect(stored.items.length).toBe(Math.min(100, summary.stored));
  for (const document of stored.items) {
    const source = truth.documents.find(
      (entry) => entry.path === document.name
    );
    if (source && !source.parentPath) expect(document.split).toBe(source.split);
  }

  for (const mention of truth.mentions) {
    const ingested = byPath.get(mention.documentPath);
    expect(ingested?.normalizedBlobKey, mention.documentPath).toBeDefined();
    const normalized = await artifact(
      env,
      ingested?.normalizedBlobKey as string
    );
    const page = normalized.pages.find((entry) => entry.page === mention.page);
    expect(page, `${mention.documentPath} page ${mention.page}`).toBeDefined();
    const text = normalize(page?.text ?? '');
    for (const evidence of mention.evidence) {
      expect(text, `${mention.channel} ${mention.documentPath}`).toContain(
        normalize(evidence)
      );
    }
    // Every segment span indexes its page text exactly.
    for (const segment of normalized.segments.filter(
      (entry) => entry.span.page === mention.page
    )) {
      expect(page?.text.slice(segment.span.start, segment.span.end)).toBe(
        segment.text
      );
      expect(segment.span.fileId).toBe(ingested?.documentId);
    }
  }

  // Unknown members are stored, hashed and flagged, never dropped.
  const unknown = all.filter((entry) => entry.status === 'unknown-type');
  expect(
    unknown.every(
      (entry) =>
        entry.flag === 'unknown-type' &&
        entry.documentId &&
        entry.sha256.length === 64
    )
  ).toBe(true);
  expect(
    truth.documents.filter((document) => document.path.endsWith('.dat')).length
  ).toBe(unknown.length);

  // Prepared pipeline input satisfies research-core's validator for every readable document.
  for (const entry of all.filter((file) => file.preparedBlobKey)) {
    const bytes = await env.blobs.get(
      'p',
      entry.preparedBlobKey as string,
      1024 * 1024
    );
    expect(() =>
      validateSourcePages(
        JSON.parse(new TextDecoder().decode(bytes as Uint8Array))
      )
    ).not.toThrow();
  }

  // One OCR call per scanned image; nothing else reached a model.
  expect(router.calls.filter((call) => call.purpose === 'ocr')).toHaveLength(
    truth.images.length
  );
  expect(run.usage.modelCalls).toBe(truth.images.length);
});

test('without a recognizer, scans are stored and marked as needing a model', async () => {
  const { files } = await generateDataset({ size: 5, seed: 'no-model' });
  const env = await setup();
  const run = new IngestRun(env);
  const results = [];
  for (const file of files)
    results.push(
      await run.ingest({ projectId: 'p', name: file.path, bytes: file.bytes })
    );
  const all = flattenIngested(results);
  const pending = all.filter((entry) => entry.status === 'needs-model');
  expect(pending.length).toBeGreaterThan(0);
  for (const entry of pending) {
    expect(entry.documentId).toBeDefined();
    expect(entry.warnings).toContain('ocr-not-configured');
  }
});
