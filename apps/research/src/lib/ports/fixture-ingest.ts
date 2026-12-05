import { documentKind } from '@tuturuuu/research-core';
import type {
  IngestBatchStatus,
  IngestFile,
  IngestFileStatus,
  SampleSize,
} from './types';

/** Simulated upload speed for the fixture's live progress. */
const BYTES_PER_MS = 5_000;
const MIN_FILE_MS = 400;
const MAX_FILE_MS = 4_000;

export interface FixtureBatch {
  batchId: string;
  source: 'upload' | 'sample';
  startedAt: number;
  files: { id: string; name: string; size: number; type: string; ms: number }[];
}

export function fileDuration(size: number): number {
  const bytes = Number.isFinite(size) && size > 0 ? size : 0;
  return Math.min(
    MAX_FILE_MS,
    Math.max(MIN_FILE_MS, Math.round(bytes / BYTES_PER_MS))
  );
}

export function fixtureBatch(
  batchId: string,
  source: FixtureBatch['source'],
  startedAt: number,
  files: readonly IngestFile[]
): FixtureBatch {
  return {
    batchId,
    source,
    startedAt,
    files: files.map((file, index) => ({
      id: `${batchId}-${index}`,
      name: file.name.slice(0, 255),
      size: Math.max(0, Math.floor(file.size)),
      type: file.type,
      ms: fileDuration(file.size),
    })),
  };
}

/** Files upload one after another; progress follows the clock. */
export function batchStatus(
  batch: FixtureBatch,
  now: number
): IngestBatchStatus {
  let elapsed = Math.max(0, now - batch.startedAt);
  const files: IngestFileStatus[] = batch.files.map((file) => {
    const kind = documentKind(file.name, file.type);
    const spent = Math.min(elapsed, file.ms);
    elapsed -= spent;
    const percent = Math.floor((spent / file.ms) * 100);
    return {
      id: file.id,
      name: file.name,
      size: file.size,
      kind,
      flagged: kind === 'unknown',
      state: percent >= 100 ? 'added' : percent > 0 ? 'uploading' : 'queued',
      percent: Math.min(100, percent),
    };
  });
  const done = files.filter((file) => file.state === 'added').length;
  return {
    batchId: batch.batchId,
    source: batch.source,
    files,
    done,
    total: files.length,
    complete: done === files.length,
  };
}

const SAMPLE_SCALE: Record<SampleSize, number> = {
  small: 1,
  medium: 5,
  large: 25,
};

const MB = 1024 * 1024;

/**
 * The compliance and finance scenario as packed files: scans, a mailbox,
 * ledgers, voice memos and handwriting, plus one export in a format Lumen
 * cannot read yet, which is kept and flagged.
 */
export function samplePackFiles(size: SampleSize): IngestFile[] {
  const scale = SAMPLE_SCALE[size];
  return [
    {
      name: 'registry_scans.zip',
      size: 24 * MB * scale,
      type: 'application/zip',
    },
    {
      name: 'kyc_mailbox.mbox',
      size: 12 * MB * scale,
      type: 'application/mbox',
    },
    { name: 'transfer_ledgers.xlsx', size: 3 * MB * scale, type: '' },
    { name: 'voice_memos.zip', size: 30 * MB * scale, type: 'application/zip' },
    {
      name: 'handwritten_notes.zip',
      size: 8 * MB * scale,
      type: 'application/zip',
    },
    { name: 'legacy_core_export.dat', size: 2 * MB * scale, type: '' },
  ];
}
