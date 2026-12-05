import type { DocumentKind, SourceSpan } from '@tuturuuu/research-core';
import type { BoundedRecognizer } from './recognizer';

/** Bump when reader output changes, so prepared artifacts get new immutable keys. */
export const readerVersion = 'lumen-read-v1';

export type DetectedFormat =
  | 'pdf'
  | 'image'
  | 'audio'
  | 'eml'
  | 'mbox'
  | 'msg'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'odf'
  | 'doc'
  | 'xls'
  | 'ppt'
  | 'csv'
  | 'text'
  | 'zip'
  | 'tar'
  | 'gzip'
  | '7z'
  | 'rar'
  | 'unknown';

export interface DetectedType {
  format: DetectedFormat;
  kind: DocumentKind;
  mediaType: string;
  /** Which signal decided the format. */
  evidence: 'magic' | 'container' | 'content' | 'extension' | 'none';
}

export type PageSource =
  | 'text-layer'
  | 'ocr'
  | 'transcript'
  | 'table'
  | 'email'
  | 'slide'
  | 'text';

export interface NormalizedPage {
  /** One-based. */
  page: number;
  text: string;
  source: PageSource;
  status: 'read' | 'model-pending' | 'model-failed' | 'empty';
}

export interface SourceSegment {
  span: SourceSpan;
  text: string;
  kind: 'line' | 'paragraph' | 'row' | 'header' | 'ocr-line' | 'transcript';
  meta?: Readonly<Record<string, string | number>>;
}

export interface ChildFile {
  name: string;
  bytes: Uint8Array;
  mediaType?: string;
  /** Set when the member name was rewritten because it was unsafe. */
  unsafeName?: string;
}

export interface ReaderOutput {
  pages: NormalizedPage[];
  segments: SourceSegment[];
  children: ChildFile[];
  warnings: string[];
  truncated: boolean;
}

export interface IngestLimits {
  maxFileBytes: number;
  maxRunBytes: number;
  maxRunFiles: number;
  maxDepth: number;
  maxArchiveEntries: number;
  maxEntryBytes: number;
  maxExpansionRatio: number;
  maxPagesPerDocument: number;
  maxTextUnitsPerDocument: number;
  maxModelPagesPerDocument: number;
  maxModelCallsPerRun: number;
  modelAttempts: number;
  maxImageBytes: number;
  maxAudioBytes: number;
  maxMessages: number;
}

export const defaultIngestLimits: IngestLimits = {
  maxFileBytes: 64 * 1024 * 1024,
  maxRunBytes: 512 * 1024 * 1024,
  maxRunFiles: 10_000,
  maxDepth: 4,
  maxArchiveEntries: 2_000,
  maxEntryBytes: 64 * 1024 * 1024,
  maxExpansionRatio: 200,
  maxPagesPerDocument: 500,
  maxTextUnitsPerDocument: 4_000_000,
  maxModelPagesPerDocument: 24,
  maxModelCallsPerRun: 500,
  modelAttempts: 2,
  maxImageBytes: 20 * 1024 * 1024,
  maxAudioBytes: 25 * 1024 * 1024,
  maxMessages: 1_000,
};

export interface ReaderContext {
  fileId: string;
  name: string;
  detected: DetectedType;
  limits: IngestLimits;
  recognizer?: BoundedRecognizer;
}

export type Reader = (
  bytes: Uint8Array,
  context: ReaderContext
) => Promise<ReaderOutput>;

export class IngestLimitError extends Error {
  constructor(
    readonly limit: keyof IngestLimits | 'zip64' | 'encrypted',
    message?: string
  ) {
    super(message ?? `Ingest limit reached: ${limit}`);
    this.name = 'IngestLimitError';
  }
}

/** Builds pages and segments together so every segment span indexes its page text exactly. */
export class PageBuilder {
  readonly pages: NormalizedPage[] = [];
  readonly segments: SourceSegment[] = [];
  private current: {
    lines: string[];
    length: number;
    source: PageSource;
    status: NormalizedPage['status'];
  } | null = null;
  private units = 0;
  truncated = false;

  constructor(
    private readonly fileId: string,
    private readonly limits: Pick<
      IngestLimits,
      'maxPagesPerDocument' | 'maxTextUnitsPerDocument'
    >
  ) {}

  /** Starts a new page; returns false once the per-document page cap is reached. */
  startPage(
    source: PageSource,
    status: NormalizedPage['status'] = 'read'
  ): boolean {
    this.flush();
    if (this.pages.length >= this.limits.maxPagesPerDocument) {
      this.truncated = true;
      return false;
    }
    this.current = { lines: [], length: 0, source, status };
    return true;
  }

  get pageNumber(): number {
    return this.pages.length + 1;
  }

  setStatus(status: NormalizedPage['status']): void {
    if (this.current) this.current.status = status;
  }

  add(
    text: string,
    kind: SourceSegment['kind'],
    extra: Pick<SourceSegment, 'meta'> & {
      bbox?: SourceSegment['span']['bbox'];
    } = {}
  ): boolean {
    if (!this.current) this.startPage('text');
    const current = this.current;
    if (!current) return false;
    if (this.units + text.length > this.limits.maxTextUnitsPerDocument) {
      this.truncated = true;
      return false;
    }
    const start =
      current.length === 0 && current.lines.length === 0
        ? 0
        : current.length + 1;
    current.lines.push(text);
    current.length = start + text.length;
    this.units += text.length;
    if (text.length > 0) {
      this.segments.push({
        span: {
          fileId: this.fileId,
          page: this.pageNumber,
          start,
          end: start + text.length,
          ...(extra.bbox ? { bbox: extra.bbox } : {}),
        },
        text,
        kind,
        ...(extra.meta ? { meta: extra.meta } : {}),
      });
    }
    return true;
  }

  private flush(): void {
    if (!this.current) return;
    const text = this.current.lines.join('\n');
    this.pages.push({
      page: this.pages.length + 1,
      text,
      source: this.current.source,
      status:
        this.current.status === 'read' && text.trim() === ''
          ? 'empty'
          : this.current.status,
    });
    this.current = null;
  }

  finish(children: ChildFile[] = [], warnings: string[] = []): ReaderOutput {
    this.flush();
    return {
      pages: this.pages,
      segments: this.segments,
      children,
      warnings,
      truncated: this.truncated,
    };
  }
}
