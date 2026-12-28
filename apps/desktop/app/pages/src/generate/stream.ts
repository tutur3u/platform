import type { RecordData } from '../domain/fields';
import { LumenError } from '../errors';
import { generationErrorCode } from './ai-logging';
import type { UsageCharge } from '../usage/types';
import type { StreamRecords } from './types';

type Line =
  | { type: 'started'; total: number }
  | { type: 'record'; index: number; data: RecordData }
  | { type: 'skipped'; index: number }
  | { type: 'done'; received: number; skipped: number; usage?: UsageCharge }
  | { type: 'error'; code: string };

export interface StreamProgress {
  received: number;
  skipped: number;
  usage?: UsageCharge;
}

export function previewResponse(
  count: number,
  signal: AbortSignal | undefined,
  validate: (item: unknown) => RecordData,
  run: (records: StreamRecords, progress: StreamProgress, signal: AbortSignal) => Promise<void>
) {
  const transport = new AbortController();
  const requestSignal = signal ? AbortSignal.any([transport.signal, signal]) : transport.signal;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (line: Line) => {
        if (!requestSignal.aborted) controller.enqueue(encoder.encode(JSON.stringify(line) + '\n'));
      };
      const progress: StreamProgress = { received: 0, skipped: 0 };
      const pending: number[] = [];
      const flush = () => {
        for (const index of pending) write({ type: 'skipped', index });
        pending.length = 0;
      };
      const records: StreamRecords = {
        add(item) {
          const index = progress.received + progress.skipped;
          if (requestSignal.aborted || index >= count) return false;
          let data: RecordData;
          try {
            data = validate(item);
          } catch (error) {
            if (!(error instanceof LumenError)) throw error;
            progress.skipped += 1;
            if (progress.received) write({ type: 'skipped', index });
            else pending.push(index);
            return false;
          }
          flush();
          progress.received += 1;
          write({ type: 'record', index, data });
          return true;
        },
        reset() {
          if (progress.received) return;
          pending.length = 0;
          progress.skipped = 0;
        },
      };
      try {
        write({ type: 'started', total: count });
        await run(records, progress, requestSignal);
        flush();
        write({ type: 'done', ...progress });
      } catch (error) {
        flush();
        write({ type: 'error', code: generationErrorCode(error) });
      } finally {
        if (!transport.signal.aborted) controller.close();
      }
    },
    cancel(reason) {
      transport.abort(reason);
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } });
}
