import type { WorkerEvent } from './workers-api';

function record(value: unknown): WorkerEvent | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as WorkerEvent)
    : undefined;
}

function cell(value: unknown) {
  if (value == null) return '';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const line = text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ');
  return line.length > 240 ? `${line.slice(0, 239)}…` : line;
}

export function formatWorkerEvent(event: WorkerEvent) {
  const timestamp = event.timestamp ?? event.eventTimestamp;
  const date = typeof timestamp === 'number' ? new Date(timestamp) : undefined;
  const metadata = record(event.$metadata);
  const workers = record(event.$workers);
  const message =
    metadata?.message ??
    record(event.source)?.message ??
    event.source ??
    event.logs ??
    event.exceptions ??
    event.event;
  return (
    [
      date && Number.isFinite(date.getTime()) ? date.toISOString() : '',
      metadata?.level,
      workers?.outcome ?? event.outcome,
      metadata?.statusCode,
      message,
    ]
      .map(cell)
      .filter(Boolean)
      .join('  ') || 'Worker event'
  );
}
